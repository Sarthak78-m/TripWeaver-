import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import tarkarliSeedRaw from "./tarkarli.seed.json";
import type {
  Coordinates,
  DestinationDbAdapter,
  DestinationListResult,
  DestinationLookupResult,
  DestinationQuery,
  DestinationRecord,
  DestinationSource,
  DestinationSpot,
  DestinationUpsertInput,
  DestinationUpsertResult,
  DestinationWithSource,
  KitchenType,
} from "./types";

const DEFAULT_JSON_STORE_PATH = path.join(
  process.cwd(),
  "src",
  "data",
  "destinations.json"
);

const VALID_KITCHEN_TYPES = new Set<KitchenType>(["pure-veg", "mixed-kitchen"]);

let dbAdapter: DestinationDbAdapter | null = null;
let jsonWriteQueue: Promise<void> = Promise.resolve();

export class DestinationValidationError extends Error {
  readonly details: string[];

  constructor(message: string, details: string[] = []) {
    super(message);
    this.name = "DestinationValidationError";
    this.details = details;
  }
}

export function setDestinationDbAdapter(
  adapter: DestinationDbAdapter | null
): void {
  dbAdapter = adapter;
}

export function getJsonStorePath(): string {
  const configured = process.env.DESTINATIONS_JSON_PATH?.trim();
  return configured ? path.resolve(configured) : DEFAULT_JSON_STORE_PATH;
}

export function isDbConfigured(): boolean {
  return dbAdapter !== null || Boolean(process.env.DATABASE_URL?.trim());
}

/**
 * Case- and diacritic-folded text normalization for dynamic destination queries.
 */
export function normalizeText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[_\-./]+/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function toSlug(value: string): string {
  return normalizeText(value).replace(/\s+/g, "-");
}

export function normalizeKitchenType(value: unknown): KitchenType | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = toSlug(value);
  if (VALID_KITCHEN_TYPES.has(normalized as KitchenType)) {
    return normalized as KitchenType;
  }
  return undefined;
}

export function normalizeStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const slug = toSlug(item);
    if (slug && !seen.has(slug)) {
      seen.add(slug);
      out.push(slug);
    }
  }
  return out;
}

function normalizeAliases(value: unknown, primarySlug: string): string[] {
  if (!Array.isArray(value)) return [];
  const primaryKey = normalizeText(primarySlug);
  const seen = new Set<string>([primaryKey]);
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const cleaned = item.trim();
    const key = normalizeText(cleaned);
    if (cleaned && key && !seen.has(key)) {
      seen.add(key);
      out.push(cleaned);
    }
  }
  return out;
}

function isValidCoordinates(value: unknown): value is Coordinates {
  if (!value || typeof value !== "object") return false;
  const { lat, lng } = value as Record<string, unknown>;
  return (
    typeof lat === "number" &&
    Number.isFinite(lat) &&
    lat >= -90 &&
    lat <= 90 &&
    typeof lng === "number" &&
    Number.isFinite(lng) &&
    lng >= -180 &&
    lng <= 180
  );
}

function normalizeSpotList(value: unknown): DestinationSpot[] {
  if (!Array.isArray(value)) return [];
  const spots: DestinationSpot[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const raw = item as Record<string, unknown>;
    if (typeof raw.name !== "string" || !raw.name.trim()) continue;
    if (typeof raw.category !== "string" || !raw.category.trim()) continue;

    const spot: DestinationSpot = {
      name: raw.name.trim(),
      category: toSlug(raw.category) || raw.category.trim().toLowerCase(),
    };

    if (typeof raw.description === "string" && raw.description.trim()) {
      spot.description = raw.description.trim();
    }
    if (isValidCoordinates(raw.coordinates)) {
      spot.coordinates = { lat: raw.coordinates.lat, lng: raw.coordinates.lng };
    }
    if (
      typeof raw.durationHours === "number" &&
      Number.isFinite(raw.durationHours) &&
      raw.durationHours > 0
    ) {
      spot.durationHours = raw.durationHours;
    }
    const kitchenType = normalizeKitchenType(raw.kitchenType);
    if (kitchenType) {
      spot.kitchenType = kitchenType;
    }
    const dietaryTags = normalizeStringList(raw.dietaryTags);
    if (dietaryTags.length > 0) {
      spot.dietaryTags = dietaryTags;
    }
    spots.push(spot);
  }
  return spots;
}

function cloneRecord(record: DestinationRecord): DestinationRecord {
  return {
    ...record,
    aliases: [...record.aliases],
    coordinates: { ...record.coordinates },
    dietaryTags: [...record.dietaryTags],
    amenities: [...record.amenities],
    highlights: record.highlights.map((s) => ({
      ...s,
      ...(s.coordinates ? { coordinates: { ...s.coordinates } } : {}),
      ...(s.dietaryTags ? { dietaryTags: [...s.dietaryTags] } : {}),
    })),
    dining: record.dining.map((s) => ({
      ...s,
      ...(s.coordinates ? { coordinates: { ...s.coordinates } } : {}),
      ...(s.dietaryTags ? { dietaryTags: [...s.dietaryTags] } : {}),
    })),
  };
}

function withSource(
  record: DestinationRecord,
  source: DestinationSource
): DestinationWithSource {
  return { ...cloneRecord(record), source };
}

function isDestinationRecord(value: unknown): value is DestinationRecord {
  if (!value || typeof value !== "object") return false;
  const r = value as Record<string, unknown>;
  return (
    typeof r.slug === "string" &&
    r.slug.trim().length > 0 &&
    typeof r.name === "string" &&
    r.name.trim().length > 0 &&
    isValidCoordinates(r.coordinates) &&
    normalizeKitchenType(r.kitchenType) !== undefined &&
    Array.isArray(r.dietaryTags)
  );
}

function sanitizeStoredRecord(raw: unknown): DestinationRecord | null {
  if (!isDestinationRecord(raw)) return null;
  const slug = toSlug(raw.slug);
  const kitchenType = normalizeKitchenType(raw.kitchenType);
  if (!slug || !kitchenType) return null;

  return {
    slug,
    name: raw.name.trim(),
    aliases: normalizeAliases(raw.aliases, slug),
    region: typeof raw.region === "string" ? raw.region.trim() : "",
    state: typeof raw.state === "string" ? raw.state.trim() : "",
    country: typeof raw.country === "string" ? raw.country.trim() : "",
    summary: typeof raw.summary === "string" ? raw.summary.trim() : "",
    coordinates: { lat: raw.coordinates.lat, lng: raw.coordinates.lng },
    kitchenType,
    dietaryTags: normalizeStringList(raw.dietaryTags),
    amenities: normalizeStringList(raw.amenities),
    highlights: normalizeSpotList(raw.highlights),
    dining: normalizeSpotList(raw.dining),
    ...(typeof raw.bestTimeToVisit === "string" && raw.bestTimeToVisit.trim()
      ? { bestTimeToVisit: raw.bestTimeToVisit.trim() }
      : {}),
    ...(typeof raw.currency === "string" && raw.currency.trim()
      ? { currency: raw.currency.trim().toUpperCase() }
      : {}),
    ...(typeof raw.avgDailyCostPerPerson === "number" &&
    Number.isFinite(raw.avgDailyCostPerPerson) &&
    raw.avgDailyCostPerPerson >= 0
      ? { avgDailyCostPerPerson: raw.avgDailyCostPerPerson }
      : {}),
    updatedAt:
      typeof raw.updatedAt === "string" && raw.updatedAt.trim()
        ? raw.updatedAt.trim()
        : new Date(0).toISOString(),
  };
}

export function getTarkarliSeed(): DestinationRecord {
  const parsed = sanitizeStoredRecord(tarkarliSeedRaw);
  if (!parsed) {
    throw new Error("Invalid Tarkarli seed definition in tarkarli.seed.json");
  }
  return cloneRecord(parsed);
}

export function validateUpsertInput(input: unknown): DestinationRecord {
  const errors: string[] = [];
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new DestinationValidationError("Request body must be a JSON object.");
  }

  const raw = input as Partial<DestinationUpsertInput> & Record<string, unknown>;
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (!name) {
    errors.push("name is required and must be a non-empty string.");
  }

  const slugCandidate =
    typeof raw.slug === "string" && raw.slug.trim() ? raw.slug : name;
  const slug = toSlug(slugCandidate);
  if (!slug) {
    errors.push("slug (or name) must produce a valid non-empty slug.");
  }

  const kitchenType = normalizeKitchenType(raw.kitchenType);
  if (!kitchenType) {
    errors.push('kitchenType is required and must be "pure-veg" or "mixed-kitchen".');
  }

  if (!isValidCoordinates(raw.coordinates)) {
    errors.push(
      "coordinates is required with finite lat (-90..90) and lng (-180..180)."
    );
  }

  if (!Array.isArray(raw.dietaryTags)) {
    errors.push("dietaryTags is required and must be an array of strings.");
  }

  if (
    raw.avgDailyCostPerPerson !== undefined &&
    (typeof raw.avgDailyCostPerPerson !== "number" ||
      !Number.isFinite(raw.avgDailyCostPerPerson) ||
      raw.avgDailyCostPerPerson < 0)
  ) {
    errors.push("avgDailyCostPerPerson must be a non-negative finite number.");
  }

  if (errors.length > 0 || !kitchenType || !isValidCoordinates(raw.coordinates)) {
    throw new DestinationValidationError("Invalid destination payload.", errors);
  }

  const dietaryTags = normalizeStringList(raw.dietaryTags);
  if (kitchenType === "pure-veg" && !dietaryTags.includes("pure-veg")) {
    dietaryTags.unshift("pure-veg");
  }

  return {
    slug,
    name,
    aliases: normalizeAliases(raw.aliases, slug),
    region: typeof raw.region === "string" ? raw.region.trim() : "",
    state: typeof raw.state === "string" ? raw.state.trim() : "",
    country: typeof raw.country === "string" ? raw.country.trim() : "India",
    summary: typeof raw.summary === "string" ? raw.summary.trim() : "",
    coordinates: { lat: raw.coordinates.lat, lng: raw.coordinates.lng },
    kitchenType,
    dietaryTags,
    amenities: normalizeStringList(raw.amenities),
    highlights: normalizeSpotList(raw.highlights),
    dining: normalizeSpotList(raw.dining),
    ...(typeof raw.bestTimeToVisit === "string" && raw.bestTimeToVisit.trim()
      ? { bestTimeToVisit: raw.bestTimeToVisit.trim() }
      : {}),
    ...(typeof raw.currency === "string" && raw.currency.trim()
      ? { currency: raw.currency.trim().toUpperCase() }
      : {}),
    ...(typeof raw.avgDailyCostPerPerson === "number"
      ? { avgDailyCostPerPerson: raw.avgDailyCostPerPerson }
      : {}),
    updatedAt: new Date().toISOString(),
  };
}

function matchSlugOrAlias(
  record: DestinationRecord,
  rawQuery: string
): "slug" | "alias" | null {
  const querySlug = toSlug(rawQuery);
  const queryNorm = normalizeText(rawQuery);
  if (!querySlug && !queryNorm) return null;

  if (toSlug(record.slug) === querySlug || normalizeText(record.name) === queryNorm) {
    return "slug";
  }

  for (const alias of record.aliases) {
    if (toSlug(alias) === querySlug || normalizeText(alias) === queryNorm) {
      return "alias";
    }
  }
  return null;
}

function scoreDestinationMatch(
  record: DestinationRecord,
  normalizedQuery: string
): number {
  if (!normalizedQuery) return 1;
  const querySlug = normalizedQuery.replace(/\s+/g, "-");

  if (record.slug === querySlug) return 100;
  const nameNorm = normalizeText(record.name);
  if (nameNorm === normalizedQuery) return 95;

  for (const alias of record.aliases) {
    const aliasNorm = normalizeText(alias);
    if (aliasNorm === normalizedQuery || toSlug(alias) === querySlug) {
      return 90;
    }
  }

  if (record.slug.startsWith(querySlug) || nameNorm.startsWith(normalizedQuery)) {
    return 75;
  }

  for (const alias of record.aliases) {
    if (normalizeText(alias).startsWith(normalizedQuery)) return 70;
  }

  const haystack = [
    record.name,
    record.slug,
    record.region,
    record.state,
    record.country,
    record.summary,
    ...record.aliases,
    ...record.highlights.map((h) => h.name),
    ...record.dining.map((d) => d.name),
  ]
    .map(normalizeText)
    .join(" ");

  if (haystack.includes(normalizedQuery)) return 50;

  const tokens = normalizedQuery.split(" ").filter(Boolean);
  if (tokens.length > 1 && tokens.every((token) => haystack.includes(token))) {
    return 40;
  }

  return 0;
}

function passesFilters(
  record: DestinationRecord,
  kitchenType: KitchenType | undefined,
  dietary: string[]
): boolean {
  if (kitchenType && record.kitchenType !== kitchenType) {
    return false;
  }
  if (dietary.length > 0) {
    const recordTags = new Set(normalizeStringList(record.dietaryTags));
    for (const tag of dietary) {
      if (!recordTags.has(tag)) return false;
    }
  }
  return true;
}

// Tier 1: DB lookup (optional pluggable adapter)
async function getActiveDbAdapter(): Promise<DestinationDbAdapter | null> {
  if (!dbAdapter) return null;
  try {
    if (dbAdapter.isAvailable) {
      const ok = await dbAdapter.isAvailable();
      return ok ? dbAdapter : null;
    }
    return dbAdapter;
  } catch {
    return null;
  }
}

async function readTier1List(
  query?: DestinationQuery
): Promise<DestinationRecord[] | null> {
  const adapter = await getActiveDbAdapter();
  if (!adapter?.list) return null;
  try {
    const rows = await adapter.list(query);
    if (!Array.isArray(rows)) return null;
    const valid: DestinationRecord[] = [];
    for (const row of rows) {
      const sanitized = sanitizeStoredRecord(row);
      if (sanitized) valid.push(sanitized);
    }
    return valid;
  } catch {
    return null;
  }
}

async function readTier1BySlug(
  slug: string
): Promise<{ record: DestinationRecord; matchedBy: "slug" | "alias" } | null> {
  const adapter = await getActiveDbAdapter();
  if (!adapter) return null;
  try {
    if (adapter.getBySlug) {
      const direct = await adapter.getBySlug(slug);
      const sanitized = sanitizeStoredRecord(direct);
      if (sanitized) {
        const matchedBy = matchSlugOrAlias(sanitized, slug) ?? "slug";
        return { record: sanitized, matchedBy };
      }
    }
    if (adapter.list) {
      const rows = await adapter.list({ q: slug });
      if (Array.isArray(rows)) {
        for (const row of rows) {
          const sanitized = sanitizeStoredRecord(row);
          if (!sanitized) continue;
          const match = matchSlugOrAlias(sanitized, slug);
          if (match) return { record: sanitized, matchedBy: match };
        }
      }
    }
    return null;
  } catch {
    return null;
  }
}

// Tier 2: Local JSON persistence store with atomic writes
async function readTier2JsonStore(): Promise<DestinationRecord[] | null> {
  const storePath = getJsonStorePath();
  try {
    const raw = await fs.readFile(storePath, "utf8");
    const parsed: unknown = JSON.parse(raw);
    const list = Array.isArray(parsed)
      ? parsed
      : parsed &&
          typeof parsed === "object" &&
          Array.isArray((parsed as { destinations?: unknown }).destinations)
        ? (parsed as { destinations: unknown[] }).destinations
        : null;
    if (!list) return null;

    const valid: DestinationRecord[] = [];
    for (const item of list) {
      const sanitized = sanitizeStoredRecord(item);
      if (sanitized) valid.push(sanitized);
    }
    return valid;
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
      return [];
    }
    return null;
  }
}

async function writeFileAtomically(
  filePath: string,
  contents: string
): Promise<void> {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
  const tempPath = path.join(
    dir,
    `.${path.basename(filePath)}.${process.pid}.${randomUUID()}.tmp`
  );

  let handle: fs.FileHandle | null = null;
  try {
    handle = await fs.open(tempPath, "w");
    await handle.writeFile(contents, "utf8");
    await handle.sync();
    await handle.close();
    handle = null;
    await fs.rename(tempPath, filePath);
  } catch (err) {
    if (handle) {
      await handle.close().catch(() => {});
    }
    await fs.unlink(tempPath).catch(() => {});
    throw err;
  }
}

function withJsonWriteLock<T>(task: () => Promise<T>): Promise<T> {
  const next = jsonWriteQueue.then(task, task);
  jsonWriteQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

async function upsertTier2JsonStore(
  record: DestinationRecord
): Promise<DestinationUpsertResult> {
  return withJsonWriteLock(async () => {
    const storePath = getJsonStorePath();
    const existing = (await readTier2JsonStore()) ?? [];
    const index = existing.findIndex((item) => item.slug === record.slug);
    const created = index === -1;

    const nextList = created
      ? [...existing, record]
      : existing.map((item, idx) => (idx === index ? record : item));

    const payload = `${JSON.stringify(nextList, null, 2)}\n`;
    await writeFileAtomically(storePath, payload);

    return {
      destination: { ...cloneRecord(record), source: "json" },
      source: "json",
      created,
    };
  });
}

function trackSource(
  sources: Set<DestinationSource>,
  source: DestinationSource
): void {
  sources.add(source);
}

export async function listDestinations(
  query: DestinationQuery = {}
): Promise<DestinationListResult> {
  const rawQ = query.q?.trim() ?? "";
  const normalizedQ = rawQ ? normalizeText(rawQ) : "";
  const kitchenType = query.kitchenType;
  const dietary = normalizeStringList(query.dietary ?? []);
  const includeSeedFallback = query.includeSeedFallback !== false;

  const merged = new Map<string, DestinationWithSource>();
  const tier1 = await readTier1List(query);
  if (tier1) {
    for (const record of tier1) {
      merged.set(record.slug, withSource(record, "db"));
    }
  }

  const tier2 = await readTier2JsonStore();
  if (tier2) {
    for (const record of tier2) {
      if (!merged.has(record.slug)) {
        merged.set(record.slug, withSource(record, "json"));
      }
    }
  }

  const seed = getTarkarliSeed();
  if (!merged.has(seed.slug)) {
    merged.set(seed.slug, withSource(seed, "seed"));
  }

  const scored: Array<{ item: DestinationWithSource; score: number }> = [];
  for (const item of merged.values()) {
    if (!passesFilters(item, kitchenType, dietary)) continue;
    const score = scoreDestinationMatch(item, normalizedQ);
    if (score > 0) {
      scored.push({ item, score });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.item.name.localeCompare(b.item.name);
  });

  const sourcesUsed = new Set<DestinationSource>();
  let items = scored.map((entry) => {
    trackSource(sourcesUsed, entry.item.source);
    return entry.item;
  });

  let fallbackApplied = false;
  if (items.length === 0 && includeSeedFallback && passesFilters(seed, kitchenType, dietary)) {
    const seedItem = withSource(seed, "seed");
    items = [seedItem];
    trackSource(sourcesUsed, "seed");
    fallbackApplied = true;
  }

  return {
    items,
    total: items.length,
    query: {
      ...(rawQ ? { q: rawQ } : {}),
      ...(normalizedQ ? { normalized: normalizedQ } : {}),
      ...(kitchenType ? { kitchenType } : {}),
      ...(dietary.length > 0 ? { dietary } : {}),
    },
    sourcesUsed: Array.from(sourcesUsed),
    fallbackApplied,
  };
}

export async function getDestinationBySlug(
  rawSlug: string,
  options: { fallbackToSeed?: boolean } = {}
): Promise<DestinationLookupResult | null> {
  const fallbackToSeed = options.fallbackToSeed !== false;
  const normalizedSlug = toSlug(rawSlug);

  if (normalizedSlug) {
    // Tier 1: DB lookup
    const dbMatch = await readTier1BySlug(normalizedSlug);
    if (dbMatch) {
      return {
        destination: { ...cloneRecord(dbMatch.record), source: "db" },
        source: "db",
        requestedSlug: rawSlug,
        matchedBy: dbMatch.matchedBy,
        fallbackApplied: false,
      };
    }

    // Tier 2: Local JSON persistence store
    const jsonRows = await readTier2JsonStore();
    if (jsonRows) {
      for (const row of jsonRows) {
        const match = matchSlugOrAlias(row, rawSlug);
        if (match) {
          return {
            destination: { ...cloneRecord(row), source: "json" },
            source: "json",
            requestedSlug: rawSlug,
            matchedBy: match,
            fallbackApplied: false,
          };
        }
      }
    }
  }

  // Tier 3: Deterministic Tarkarli seed fallback
  const seed = getTarkarliSeed();
  const seedMatch = normalizedSlug ? matchSlugOrAlias(seed, rawSlug) : null;
  if (seedMatch) {
    return {
      destination: { ...cloneRecord(seed), source: "seed" },
      source: "seed",
      requestedSlug: rawSlug,
      matchedBy: seedMatch,
      fallbackApplied: false,
    };
  }

  if (!fallbackToSeed) {
    return null;
  }

  return {
    destination: { ...cloneRecord(seed), source: "seed" },
    source: "seed",
    requestedSlug: rawSlug,
    matchedBy: "seed-fallback",
    fallbackApplied: true,
  };
}

export async function upsertDestination(
  input: DestinationUpsertInput | unknown
): Promise<DestinationUpsertResult> {
  const record = validateUpsertInput(input);

  // Tier 1: DB upsert when configured and available
  const adapter = await getActiveDbAdapter();
  if (adapter?.upsert) {
    try {
      const result = await adapter.upsert(cloneRecord(record));
      const sanitized = sanitizeStoredRecord(result.record) ?? record;
      return {
        destination: { ...cloneRecord(sanitized), source: "db" },
        source: "db",
        created: Boolean(result.created),
      };
    } catch {
      // Fall through to Tier 2 atomic JSON write on DB error
    }
  }

  // Tier 2: Atomic local JSON persistence store
  return upsertTier2JsonStore(record);
}
