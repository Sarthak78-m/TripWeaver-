"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  clearClientSession,
  readClientSession,
  type UserSession,
} from "@/lib/auth/session";
import type { PlanGenerateResult, TripPace } from "@/lib/types";

const PLAN_STORAGE_PREFIX = "tripweaver:plan:";
const PLAN_META_KEY = "tripweaver:plan-meta:v1";
const PREFS_STORAGE_KEY = "tripweaver:preferences:v1";
const EXPORTS_STORAGE_KEY = "tripweaver:exports:v1";
const MAX_EXPORT_HISTORY = 25;
const PAST_THRESHOLD_MS = 7 * 24 * 60 * 60 * 1000;

type PlanBucket = "active" | "past" | "draft";
type PlanTab = "all" | PlanBucket;
type ExportFormat = "json" | "print";

interface TravelPreferences {
  defaultGroupSize: number;
  dietary: string[];
  amenities: string[];
  travelStyle: TripPace;
  vehicle: string;
  updatedAt?: string;
}

interface PlanRecord {
  storageKey: string;
  planId: string;
  origin: string;
  destination: string;
  days: number;
  nights: number;
  guests: number;
  pace: TripPace;
  currency: string;
  totalBudget: number;
  overCap: boolean;
  conflictCount: number;
  generatedAt: string;
  status: PlanBucket;
  isDraftRecord: boolean;
  note?: string;
  sanitizedResult?: PlanGenerateResult;
}

interface ExportHistoryItem {
  id: string;
  planId: string;
  label: string;
  format: ExportFormat;
  exportedAt: string;
}

interface StoredPlanMeta {
  status?: PlanBucket;
  note?: string;
}

const DEFAULT_PREFERENCES: TravelPreferences = {
  defaultGroupSize: 4,
  dietary: ["Vegetarian"],
  amenities: ["Wi-Fi", "Breakfast", "Parking"],
  travelStyle: "balanced",
  vehicle: "SUV / Tempo Traveller",
};

const DIETARY_OPTIONS = [
  "Vegetarian",
  "Vegan",
  "Jain",
  "Gluten-free",
  "Halal",
  "No preference",
];

const AMENITY_OPTIONS = [
  "Wi-Fi",
  "Breakfast",
  "Parking",
  "Kitchenette",
  "Family Suites",
  "Pool",
  "Elevator",
  "AC",
];

const TRAVEL_STYLE_OPTIONS: Array<{ value: TripPace; label: string; hint: string }> = [
  { value: "relaxed", label: "Relaxed", hint: "Light pace, extra downtime" },
  { value: "balanced", label: "Balanced", hint: "Mix of sights and rest" },
  { value: "packed", label: "Packed", hint: "High-coverage itinerary" },
];

const VEHICLE_OPTIONS = [
  "Public Transit / Rail",
  "Hatchback / Sedan",
  "SUV / Tempo Traveller",
  "EV / Hybrid",
  "Flight + Local Cab",
  "Rental Bike / Scooter",
];

const PLAN_TABS: Array<{ id: PlanTab; label: string }> = [
  { id: "all", label: "All Plans" },
  { id: "active", label: "Active & Upcoming" },
  { id: "past", label: "Past Trips" },
  { id: "draft", label: "Drafts" },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isTripPace(value: unknown): value is TripPace {
  return value === "relaxed" || value === "balanced" || value === "packed";
}

function isPlanBucket(value: unknown): value is PlanBucket {
  return value === "active" || value === "past" || value === "draft";
}

function stripUnexpectedCredentials(
  result: PlanGenerateResult,
): PlanGenerateResult {
  const safeEcho = { ...result.requestEcho } as Record<string, unknown>;
  delete safeEcho.byokKey;
  delete safeEcho.apiKey;
  delete safeEcho.token;
  delete safeEcho.secret;
  return {
    ...result,
    requestEcho: safeEcho as unknown as PlanGenerateResult["requestEcho"],
  };
}

function formatCurrency(amount: number, currency: string): string {
  if (!Number.isFinite(amount)) return `${currency} —`;
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: currency || "INR",
      maximumFractionDigits: 0,
    }).format(amount);
  } catch {
    return `${currency || "INR"} ${Math.round(amount).toLocaleString("en-IN")}`;
  }
}

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Unknown date";
  return date.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function readPreferencesFromStorage(): {
  prefs: TravelPreferences;
  error?: string;
} {
  try {
    if (typeof window === "undefined" || !window.localStorage) {
      return { prefs: DEFAULT_PREFERENCES };
    }
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return { prefs: DEFAULT_PREFERENCES };
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return { prefs: DEFAULT_PREFERENCES };

    const groupSize =
      typeof parsed.defaultGroupSize === "number" &&
      Number.isFinite(parsed.defaultGroupSize)
        ? Math.min(20, Math.max(1, Math.round(parsed.defaultGroupSize)))
        : DEFAULT_PREFERENCES.defaultGroupSize;

    const dietary = Array.isArray(parsed.dietary)
      ? parsed.dietary.filter((item): item is string => typeof item === "string")
      : DEFAULT_PREFERENCES.dietary;

    const amenities = Array.isArray(parsed.amenities)
      ? parsed.amenities.filter((item): item is string => typeof item === "string")
      : DEFAULT_PREFERENCES.amenities;

    const travelStyle = isTripPace(parsed.travelStyle)
      ? parsed.travelStyle
      : DEFAULT_PREFERENCES.travelStyle;

    const vehicle =
      typeof parsed.vehicle === "string" && parsed.vehicle.trim().length > 0
        ? parsed.vehicle
        : DEFAULT_PREFERENCES.vehicle;

    return {
      prefs: {
        defaultGroupSize: groupSize,
        dietary,
        amenities,
        travelStyle,
        vehicle,
        updatedAt:
          typeof parsed.updatedAt === "string" ? parsed.updatedAt : undefined,
      },
    };
  } catch {
    return {
      prefs: DEFAULT_PREFERENCES,
      error: "Could not read saved preferences.",
    };
  }
}

function readPlanMetaMap(): Record<string, StoredPlanMeta> {
  try {
    if (typeof window === "undefined" || !window.sessionStorage) return {};
    const raw = window.sessionStorage.getItem(PLAN_META_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return {};
    const clean: Record<string, StoredPlanMeta> = {};
    for (const [id, entry] of Object.entries(parsed)) {
      if (!isRecord(entry)) continue;
      clean[id] = {
        status: isPlanBucket(entry.status) ? entry.status : undefined,
        note: typeof entry.note === "string" ? entry.note : undefined,
      };
    }
    return clean;
  } catch {
    return {};
  }
}

function writePlanMetaMap(meta: Record<string, StoredPlanMeta>): void {
  try {
    if (typeof window === "undefined" || !window.sessionStorage) return;
    window.sessionStorage.setItem(PLAN_META_KEY, JSON.stringify(meta));
  } catch {
    // Ignore storage quota/blocked errors in demo mode.
  }
}

function inferBucket(
  planId: string,
  generatedAt: string,
  explicitStatus?: PlanBucket,
  isDraftEntry?: boolean,
): PlanBucket {
  if (explicitStatus) return explicitStatus;
  if (isDraftEntry || planId.startsWith("draft-")) return "draft";
  const ts = new Date(generatedAt).getTime();
  if (!Number.isNaN(ts) && Date.now() - ts > PAST_THRESHOLD_MS) {
    return "past";
  }
  return "active";
}

function readPlansFromSessionStorage(): {
  plans: PlanRecord[];
  corruptKeys: string[];
  error?: string;
} {
  try {
    if (typeof window === "undefined" || !window.sessionStorage) {
      return {
        plans: [],
        corruptKeys: [],
        error: "Browser storage is unavailable in this session.",
      };
    }

    const metaMap = readPlanMetaMap();
    const plans: PlanRecord[] = [];
    const corruptKeys: string[] = [];

    for (let i = 0; i < window.sessionStorage.length; i += 1) {
      const key = window.sessionStorage.key(i);
      if (!key || !key.startsWith(PLAN_STORAGE_PREFIX)) continue;

      const raw = window.sessionStorage.getItem(key);
      if (!raw) continue;

      try {
        const parsed: unknown = JSON.parse(raw);
        if (!isRecord(parsed)) {
          corruptKeys.push(key);
          continue;
        }

        // Case 1: Draft entry created on the Account dashboard.
        if (parsed.isDraft === true && typeof parsed.planId === "string") {
          const planId = parsed.planId;
          const meta = metaMap[planId];
          const generatedAt =
            typeof parsed.updatedAt === "string"
              ? parsed.updatedAt
              : new Date().toISOString();
          plans.push({
            storageKey: key,
            planId,
            origin:
              typeof parsed.origin === "string" && parsed.origin.trim()
                ? parsed.origin.trim()
                : "Unspecified",
            destination:
              typeof parsed.destination === "string" &&
              parsed.destination.trim()
                ? parsed.destination.trim()
                : "Untitled Draft",
            days:
              typeof parsed.days === "number" && Number.isFinite(parsed.days)
                ? parsed.days
                : 3,
            nights:
              typeof parsed.nights === "number" && Number.isFinite(parsed.nights)
                ? parsed.nights
                : 2,
            guests:
              typeof parsed.guests === "number" && Number.isFinite(parsed.guests)
                ? parsed.guests
                : 2,
            pace: isTripPace(parsed.pace) ? parsed.pace : "balanced",
            currency:
              typeof parsed.currency === "string" ? parsed.currency : "INR",
            totalBudget:
              typeof parsed.budgetCap === "number" &&
              Number.isFinite(parsed.budgetCap)
                ? parsed.budgetCap
                : 0,
            overCap: false,
            conflictCount: 0,
            generatedAt,
            status: inferBucket(planId, generatedAt, meta?.status, true),
            isDraftRecord: true,
            note:
              meta?.note ??
              (typeof parsed.note === "string" ? parsed.note : undefined),
          });
          continue;
        }

        // Case 2: Coordinated PlanGenerateResult ({ result, context } or direct).
        const candidate = isRecord(parsed.result) ? parsed.result : parsed;
        if (
          typeof candidate.planId !== "string" ||
          typeof candidate.generatedAt !== "string" ||
          !isRecord(candidate.requestEcho) ||
          !isRecord(candidate.reconciledBudget)
        ) {
          corruptKeys.push(key);
          continue;
        }

        const safeResult = stripUnexpectedCredentials(
          candidate as unknown as PlanGenerateResult,
        );
        const req = safeResult.requestEcho;
        const budget = safeResult.reconciledBudget;
        const meta = metaMap[safeResult.planId];

        plans.push({
          storageKey: key,
          planId: safeResult.planId,
          origin: req.origin || "Origin TBD",
          destination: req.destination || "Destination TBD",
          days: Number.isFinite(req.days) ? req.days : 1,
          nights: Number.isFinite(req.nights) ? req.nights : 0,
          guests: Number.isFinite(req.guests) ? req.guests : 1,
          pace: isTripPace(req.pace) ? req.pace : "balanced",
          currency: typeof budget.currency === "string" ? budget.currency : "INR",
          totalBudget: Number.isFinite(budget.total) ? budget.total : 0,
          overCap: Boolean(budget.overCap),
          conflictCount: Array.isArray(safeResult.conflicts)
            ? safeResult.conflicts.length
            : 0,
          generatedAt: safeResult.generatedAt,
          status: inferBucket(
            safeResult.planId,
            safeResult.generatedAt,
            meta?.status,
            false,
          ),
          isDraftRecord: false,
          note: meta?.note,
          sanitizedResult: safeResult,
        });
      } catch {
        corruptKeys.push(key);
      }
    }

    plans.sort((a, b) => {
      const ta = new Date(a.generatedAt).getTime();
      const tb = new Date(b.generatedAt).getTime();
      return (Number.isNaN(tb) ? 0 : tb) - (Number.isNaN(ta) ? 0 : ta);
    });

    return { plans, corruptKeys };
  } catch {
    return {
      plans: [],
      corruptKeys: [],
      error: "Access to browser storage was blocked.",
    };
  }
}

function readExportHistory(): ExportHistoryItem[] {
  try {
    if (typeof window === "undefined" || !window.localStorage) return [];
    const raw = window.localStorage.getItem(EXPORTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is ExportHistoryItem => {
        if (!isRecord(item)) return false;
        return (
          typeof item.id === "string" &&
          typeof item.planId === "string" &&
          typeof item.label === "string" &&
          (item.format === "json" || item.format === "print") &&
          typeof item.exportedAt === "string"
        );
      })
      .slice(0, MAX_EXPORT_HISTORY);
  } catch {
    return [];
  }
}

function writeExportHistory(items: ExportHistoryItem[]): void {
  try {
    if (typeof window === "undefined" || !window.localStorage) return;
    window.localStorage.setItem(
      EXPORTS_STORAGE_KEY,
      JSON.stringify(items.slice(0, MAX_EXPORT_HISTORY)),
    );
  } catch {
    // Ignore storage quota/blocked errors in demo mode.
  }
}

function toggleStringItem(list: string[], value: string): string[] {
  if (list.includes(value)) {
    return list.filter((item) => item !== value);
  }
  return [...list, value];
}

function statusBadgeClasses(status: PlanBucket): string {
  switch (status) {
    case "active":
      return "bg-accent-soft text-accent-ink border-accent/25";
    case "past":
      return "bg-linen text-ink-secondary border-border-warm";
    case "draft":
      return "bg-surface text-ink-muted border-border-strong";
  }
}

function statusLabel(status: PlanBucket): string {
  switch (status) {
    case "active":
      return "Active";
    case "past":
      return "Past";
    case "draft":
      return "Draft";
  }
}

function UserIcon() {
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="8.5" r="3.5" />
      <path d="M5 19.5c1.6-3.2 4.1-4.8 7-4.8s5.4 1.6 7 4.8" />
    </svg>
  );
}

function EditIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  );
}

function DownloadIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 3v12" />
      <path d="m7 10 5 5 5-5" />
      <path d="M5 21h14" />
    </svg>
  );
}

function PrinterIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M6 9V2h12v7" />
      <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
      <rect x="6" y="14" width="12" height="8" rx="1" />
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 6h18" />
      <path d="M8 6V4h8v2" />
      <path d="M19 6l-1 14H6L5 6" />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </svg>
  );
}

export default function AccountPage() {
  const router = useRouter();
  const [hydrated, setHydrated] = useState(false);
  const [userSession, setUserSession] = useState<UserSession | null>(null);

  // Preferences state
  const [prefs, setPrefs] = useState<TravelPreferences>(DEFAULT_PREFERENCES);
  const [draftPrefs, setDraftPrefs] =
    useState<TravelPreferences>(DEFAULT_PREFERENCES);
  const [editingPrefs, setEditingPrefs] = useState(false);
  const [prefsNotice, setPrefsNotice] = useState<string | null>(null);
  const [prefsError, setPrefsError] = useState<string | null>(null);

  // Plans state
  const [plans, setPlans] = useState<PlanRecord[]>([]);
  const [corruptKeys, setCorruptKeys] = useState<string[]>([]);
  const [plansError, setPlansError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<PlanTab>("all");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [editingPlanId, setEditingPlanId] = useState<string | null>(null);
  const [editingNote, setEditingNote] = useState("");
  const [planNotice, setPlanNotice] = useState<string | null>(null);

  // New Draft form state
  const [showNewDraft, setShowNewDraft] = useState(false);
  const [draftOrigin, setDraftOrigin] = useState("");
  const [draftDestination, setDraftDestination] = useState("");
  const [draftDays, setDraftDays] = useState("4");
  const [draftGuests, setDraftGuests] = useState("4");
  const [draftBudget, setDraftBudget] = useState("45000");
  const [draftNote, setDraftNote] = useState("");
  const [draftFormError, setDraftFormError] = useState<string | null>(null);

  // Export history state
  const [exportsLog, setExportsLog] = useState<ExportHistoryItem[]>([]);

  const reloadStorage = useCallback(() => {
    const loadedPrefs = readPreferencesFromStorage();
    setPrefs(loadedPrefs.prefs);
    setDraftPrefs(loadedPrefs.prefs);
    setDraftGuests(String(loadedPrefs.prefs.defaultGroupSize));
    if (loadedPrefs.error) setPrefsError(loadedPrefs.error);

    const loadedPlans = readPlansFromSessionStorage();
    setPlans(loadedPlans.plans);
    setCorruptKeys(loadedPlans.corruptKeys);
    setPlansError(loadedPlans.error ?? null);

    setExportsLog(readExportHistory());
  }, []);

  useEffect(() => {
    reloadStorage();
    setUserSession(readClientSession());
    setHydrated(true);
  }, [reloadStorage]);

  function handleSignOut() {
    clearClientSession();
    setUserSession(null);
    router.replace("/login");
    router.refresh();
  }

  const tabCounts = useMemo(() => {
    const counts: Record<PlanTab, number> = {
      all: plans.length,
      active: 0,
      past: 0,
      draft: 0,
    };
    for (const plan of plans) {
      counts[plan.status] += 1;
    }
    return counts;
  }, [plans]);

  const filteredPlans = useMemo(() => {
    if (activeTab === "all") return plans;
    return plans.filter((plan) => plan.status === activeTab);
  }, [activeTab, plans]);

  const planIdSet = useMemo(
    () => new Set(plans.map((plan) => plan.planId)),
    [plans],
  );

  function flashNotice(setter: (msg: string | null) => void, msg: string) {
    setter(msg);
    window.setTimeout(() => {
      setter(null);
    }, 3200);
  }

  function handleSavePreferences(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const clampedGroup = Math.min(
      20,
      Math.max(1, Math.round(Number(draftPrefs.defaultGroupSize) || 1)),
    );
    const nextPrefs: TravelPreferences = {
      ...draftPrefs,
      defaultGroupSize: clampedGroup,
      dietary:
        draftPrefs.dietary.length > 0 ? draftPrefs.dietary : ["No preference"],
      updatedAt: new Date().toISOString(),
    };

    try {
      if (typeof window !== "undefined" && window.localStorage) {
        window.localStorage.setItem(
          PREFS_STORAGE_KEY,
          JSON.stringify(nextPrefs),
        );
      }
      setPrefs(nextPrefs);
      setDraftPrefs(nextPrefs);
      setEditingPrefs(false);
      setPrefsError(null);
      flashNotice(setPrefsNotice, "Preferences saved.");
    } catch {
      setPrefsError("Could not save preferences.");
    }
  }

  function handleResetPreferences() {
    const reset: TravelPreferences = {
      ...DEFAULT_PREFERENCES,
      updatedAt: new Date().toISOString(),
    };
    setDraftPrefs(reset);
    setPrefs(reset);
    try {
      if (typeof window !== "undefined" && window.localStorage) {
        window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(reset));
      }
      setPrefsError(null);
      flashNotice(setPrefsNotice, "Preferences reset to defaults.");
    } catch {
      setPrefsError("Could not reset preferences.");
    }
  }

  function handleCreateDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const origin = draftOrigin.trim();
    const destination = draftDestination.trim();
    if (!origin || !destination) {
      setDraftFormError("Enter both an origin and a destination for the draft.");
      return;
    }

    const days = Math.min(30, Math.max(1, Math.round(Number(draftDays) || 3)));
    const guests = Math.min(
      20,
      Math.max(1, Math.round(Number(draftGuests) || prefs.defaultGroupSize)),
    );
    const budgetCap = Math.max(0, Math.round(Number(draftBudget) || 0));
    const planId = `draft-${Date.now().toString(36)}`;
    const updatedAt = new Date().toISOString();

    try {
      if (typeof window === "undefined" || !window.sessionStorage) {
        setDraftFormError("Browser storage is unavailable in this session.");
        return;
      }

      window.sessionStorage.setItem(
        `${PLAN_STORAGE_PREFIX}${planId}`,
        JSON.stringify({
          isDraft: true,
          planId,
          origin,
          destination,
          days,
          nights: Math.max(0, days - 1),
          guests,
          pace: prefs.travelStyle,
          currency: "INR",
          budgetCap,
          note: draftNote.trim() || undefined,
          updatedAt,
        }),
      );

      setDraftOrigin("");
      setDraftDestination("");
      setDraftNote("");
      setDraftFormError(null);
      setShowNewDraft(false);
      setActiveTab("draft");
      reloadStorage();
      flashNotice(setPlanNotice, `Draft saved for ${origin} → ${destination}.`);
    } catch {
      setDraftFormError("Could not save draft in this browser session.");
    }
  }

  function handleUpdatePlanStatus(plan: PlanRecord, status: PlanBucket) {
    const meta = readPlanMetaMap();
    meta[plan.planId] = {
      ...meta[plan.planId],
      status,
    };
    writePlanMetaMap(meta);
    setPlans((current) =>
      current.map((item) =>
        item.planId === plan.planId ? { ...item, status } : item,
      ),
    );
    flashNotice(
      setPlanNotice,
      `Moved "${plan.destination}" to ${statusLabel(status)}.`,
    );
  }

  function handleSavePlanNote(plan: PlanRecord) {
    const trimmed = editingNote.trim();
    const meta = readPlanMetaMap();
    meta[plan.planId] = {
      ...meta[plan.planId],
      note: trimmed || undefined,
    };
    writePlanMetaMap(meta);
    setPlans((current) =>
      current.map((item) =>
        item.planId === plan.planId
          ? { ...item, note: trimmed || undefined }
          : item,
      ),
    );
    setEditingPlanId(null);
    setEditingNote("");
    flashNotice(setPlanNotice, `Updated note for "${plan.destination}".`);
  }

  function handleDeletePlan(plan: PlanRecord) {
    try {
      if (typeof window !== "undefined" && window.sessionStorage) {
        window.sessionStorage.removeItem(plan.storageKey);
      }
      const meta = readPlanMetaMap();
      delete meta[plan.planId];
      writePlanMetaMap(meta);
      setPlans((current) =>
        current.filter((item) => item.planId !== plan.planId),
      );
      setConfirmDeleteId(null);
      flashNotice(setPlanNotice, `Deleted "${plan.destination}".`);
    } catch {
      setPlansError("Could not delete plan from this browser session.");
    }
  }

  function handleClearCorruptEntries() {
    try {
      if (typeof window !== "undefined" && window.sessionStorage) {
        for (const key of corruptKeys) {
          window.sessionStorage.removeItem(key);
        }
      }
      setCorruptKeys([]);
      flashNotice(setPlanNotice, "Cleared unreadable saved entries.");
    } catch {
      setPlansError("Could not clear unreadable saved entries.");
    }
  }

  function recordExport(plan: PlanRecord, format: ExportFormat) {
    const entry: ExportHistoryItem = {
      id: `exp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      planId: plan.planId,
      label: `${plan.origin} → ${plan.destination}`,
      format,
      exportedAt: new Date().toISOString(),
    };
    setExportsLog((current) => {
      const next = [entry, ...current].slice(0, MAX_EXPORT_HISTORY);
      writeExportHistory(next);
      return next;
    });
  }

  function handleExportJson(plan: PlanRecord) {
    const payload = plan.sanitizedResult
      ? stripUnexpectedCredentials(plan.sanitizedResult)
      : {
          planId: plan.planId,
          status: plan.status,
          origin: plan.origin,
          destination: plan.destination,
          days: plan.days,
          nights: plan.nights,
          guests: plan.guests,
          pace: plan.pace,
          currency: plan.currency,
          estimatedBudget: plan.totalBudget,
          note: plan.note ?? null,
          exportedAt: new Date().toISOString(),
        };

    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `tripweaver-${plan.planId}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);

    recordExport(plan, "json");
    flashNotice(setPlanNotice, `Exported ${plan.destination} as JSON.`);
  }

  function handlePrintPlan(plan: PlanRecord) {
    recordExport(plan, "print");
    flashNotice(setPlanNotice, `Logged print export for ${plan.destination}.`);
    if (typeof window !== "undefined") {
      window.print();
    }
  }

  function handleRemoveExportItem(id: string) {
    setExportsLog((current) => {
      const next = current.filter((item) => item.id !== id);
      writeExportHistory(next);
      return next;
    });
  }

  function handleClearExportHistory() {
    setExportsLog([]);
    writeExportHistory([]);
  }

  return (
    <main className="min-h-[calc(100vh-11rem)] bg-ivory px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
      <div className="mx-auto max-w-7xl">
        {/* Page Header */}
        <div className="flex flex-col gap-4 border-b border-border-warm pb-6 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <span className="inline-flex items-center rounded-full border border-border-warm bg-accent-soft px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-accent-ink">
              Account Workspace
            </span>
            <h1 className="mt-3 font-serif text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
              Account &amp; Saved Trips
            </h1>
            <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-ink-secondary">
              Manage your default travel preferences and review your saved trips.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            {userSession ? (
              <button
                type="button"
                onClick={handleSignOut}
                className="inline-flex cursor-pointer items-center justify-center rounded-xl border border-border-strong bg-surface px-4 py-2 text-sm font-medium text-ink transition-colors hover:bg-linen"
              >
                Sign Out
              </button>
            ) : (
              <Link
                href="/login"
                className="inline-flex items-center justify-center rounded-xl border border-border-strong bg-surface px-4 py-2 text-sm font-medium text-ink transition-colors hover:bg-linen"
              >
                Sign In
              </Link>
            )}
            <Link
              href="/"
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-espresso px-4 py-2 text-sm font-semibold text-ivory shadow-sm transition-colors hover:bg-espresso-hover"
            >
              <PlusIcon />
              <span>Plan a Trip</span>
            </Link>
          </div>
        </div>

        {/* Two-Column Dashboard Layout */}
        <div className="mt-7 grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
          {/* LEFT SIDEBAR: Profile + Persistent Travel Preferences */}
          <aside className="space-y-6 lg:col-span-4">
            {/* User Profile Card */}
            <section className="tw-surface-card rounded-2xl p-6">
              <div className="flex items-start gap-4">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-border-warm bg-linen text-espresso">
                  <UserIcon />
                </div>
                <div className="min-w-0 flex-1">
                  <h2 className="font-serif text-xl font-semibold text-ink">
                    {userSession?.method === "guest"
                      ? "Guest Traveler"
                      : userSession
                        ? "TripWeaver Traveler"
                        : "Demo Traveler"}
                  </h2>
                  <p className="mt-0.5 truncate text-sm text-ink-secondary">
                    {userSession?.method === "guest"
                      ? "Guest session"
                      : (userSession?.email ?? "traveler.demo@tripweaver.local")}
                  </p>
                  <p className="mt-1 text-[11px] font-medium text-accent-ink">
                    Demo session (this browser only)
                  </p>
                </div>
              </div>

              <div className="mt-5 grid grid-cols-3 gap-2.5">
                <div className="rounded-xl border border-border-warm bg-ivory p-3 text-center">
                  <p className="font-serif text-2xl font-semibold text-ink">
                    {hydrated ? tabCounts.all : "—"}
                  </p>
                  <p className="mt-0.5 text-[11px] font-medium text-ink-muted">
                    Saved
                  </p>
                </div>
                <div className="rounded-xl border border-border-warm bg-ivory p-3 text-center">
                  <p className="font-serif text-2xl font-semibold text-ink">
                    {hydrated ? tabCounts.active : "—"}
                  </p>
                  <p className="mt-0.5 text-[11px] font-medium text-ink-muted">
                    Active
                  </p>
                </div>
                <div className="rounded-xl border border-border-warm bg-ivory p-3 text-center">
                  <p className="font-serif text-2xl font-semibold text-ink">
                    {hydrated ? exportsLog.length : "—"}
                  </p>
                  <p className="mt-0.5 text-[11px] font-medium text-ink-muted">
                    Exports
                  </p>
                </div>
              </div>
            </section>

            {/* Travel Preferences Card */}
            <section className="tw-surface-card rounded-2xl p-6">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-serif text-xl font-semibold text-ink">
                    Travel Preferences
                  </h2>
                  <p className="mt-0.5 text-xs text-ink-muted">
                    Saved automatically for future trips
                  </p>
                </div>
                <button
                  type="button"
                  aria-expanded={editingPrefs}
                  onClick={() => {
                    if (!editingPrefs) setDraftPrefs(prefs);
                    setEditingPrefs((current) => !current);
                  }}
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-border-strong bg-surface px-2.5 py-1.5 text-xs font-semibold text-ink transition-colors hover:bg-linen"
                >
                  <EditIcon />
                  <span>{editingPrefs ? "Close" : "Edit Preferences"}</span>
                </button>
              </div>

              {prefsNotice ? (
                <div
                  role="status"
                  className="mt-4 rounded-xl border border-accent/25 bg-accent-soft px-3 py-2 text-xs font-medium text-accent-ink"
                >
                  {prefsNotice}
                </div>
              ) : null}

              {prefsError ? (
                <div
                  role="alert"
                  className="mt-4 rounded-xl border border-danger/25 bg-danger-soft px-3 py-2 text-xs font-medium text-danger"
                >
                  {prefsError}
                </div>
              ) : null}

              {!editingPrefs ? (
                <dl className="mt-5 space-y-4 text-sm">
                  <div className="flex items-center justify-between gap-3 border-b border-border-warm pb-3">
                    <dt className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                      Default Group Size
                    </dt>
                    <dd className="font-semibold text-ink">
                      {prefs.defaultGroupSize}{" "}
                      {prefs.defaultGroupSize === 1 ? "traveler" : "travelers"}
                    </dd>
                  </div>

                  <div className="border-b border-border-warm pb-3">
                    <dt className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                      Dietary
                    </dt>
                    <dd className="mt-2 flex flex-wrap gap-1.5">
                      {prefs.dietary.map((item) => (
                        <span
                          key={item}
                          className="rounded-full border border-border-warm bg-accent-soft px-2.5 py-0.5 text-xs font-medium text-accent-ink"
                        >
                          {item}
                        </span>
                      ))}
                    </dd>
                  </div>

                  <div className="border-b border-border-warm pb-3">
                    <dt className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                      Amenities
                    </dt>
                    <dd className="mt-2 flex flex-wrap gap-1.5">
                      {prefs.amenities.length > 0 ? (
                        prefs.amenities.map((item) => (
                          <span
                            key={item}
                            className="rounded-full border border-border-warm bg-linen px-2.5 py-0.5 text-xs font-medium text-ink-secondary"
                          >
                            {item}
                          </span>
                        ))
                      ) : (
                        <span className="text-xs text-ink-muted">
                          No required amenities set
                        </span>
                      )}
                    </dd>
                  </div>

                  <div className="flex items-center justify-between gap-3 border-b border-border-warm pb-3">
                    <dt className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                      Travel Style
                    </dt>
                    <dd className="font-semibold capitalize text-ink">
                      {prefs.travelStyle}
                    </dd>
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <dt className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                      Vehicle
                    </dt>
                    <dd className="text-right font-semibold text-ink">
                      {prefs.vehicle}
                    </dd>
                  </div>

                  {prefs.updatedAt ? (
                    <p className="pt-1 text-[11px] text-ink-muted">
                      Last saved: {formatDate(prefs.updatedAt)}
                    </p>
                  ) : null}
                </dl>
              ) : (
                <form
                  onSubmit={handleSavePreferences}
                  className="mt-5 space-y-4"
                  aria-label="Edit travel preferences"
                >
                  <div>
                    <label
                      htmlFor="pref-group-size"
                      className="block text-xs font-semibold uppercase tracking-wide text-ink-secondary"
                    >
                      Default Group Size
                    </label>
                    <input
                      id="pref-group-size"
                      type="number"
                      min={1}
                      max={20}
                      value={draftPrefs.defaultGroupSize}
                      onChange={(event) =>
                        setDraftPrefs((current) => ({
                          ...current,
                          defaultGroupSize: Number(event.target.value),
                        }))
                      }
                      className="mt-1.5 block w-full rounded-xl border border-border-strong bg-surface px-3.5 py-2 text-sm text-ink focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
                    />
                  </div>

                  <div>
                    <span className="block text-xs font-semibold uppercase tracking-wide text-ink-secondary">
                      Dietary
                    </span>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {DIETARY_OPTIONS.map((option) => {
                        const active = draftPrefs.dietary.includes(option);
                        return (
                          <button
                            key={option}
                            type="button"
                            aria-pressed={active}
                            onClick={() =>
                              setDraftPrefs((current) => ({
                                ...current,
                                dietary: toggleStringItem(
                                  current.dietary,
                                  option,
                                ),
                              }))
                            }
                            className={`cursor-pointer rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
                              active
                                ? "border-accent bg-accent text-ivory"
                                : "border-border-warm bg-surface text-ink-secondary hover:bg-linen"
                            }`}
                          >
                            {option}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <span className="block text-xs font-semibold uppercase tracking-wide text-ink-secondary">
                      Amenities
                    </span>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {AMENITY_OPTIONS.map((option) => {
                        const active = draftPrefs.amenities.includes(option);
                        return (
                          <button
                            key={option}
                            type="button"
                            aria-pressed={active}
                            onClick={() =>
                              setDraftPrefs((current) => ({
                                ...current,
                                amenities: toggleStringItem(
                                  current.amenities,
                                  option,
                                ),
                              }))
                            }
                            className={`cursor-pointer rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
                              active
                                ? "border-espresso bg-espresso text-ivory"
                                : "border-border-warm bg-surface text-ink-secondary hover:bg-linen"
                            }`}
                          >
                            {option}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <span className="block text-xs font-semibold uppercase tracking-wide text-ink-secondary">
                      Travel Style
                    </span>
                    <div className="mt-2 grid grid-cols-3 gap-2">
                      {TRAVEL_STYLE_OPTIONS.map((style) => {
                        const active = draftPrefs.travelStyle === style.value;
                        return (
                          <button
                            key={style.value}
                            type="button"
                            aria-pressed={active}
                            onClick={() =>
                              setDraftPrefs((current) => ({
                                ...current,
                                travelStyle: style.value,
                              }))
                            }
                            className={`cursor-pointer rounded-xl border px-2.5 py-2 text-center transition-colors ${
                              active
                                ? "border-accent bg-accent-soft text-accent-ink"
                                : "border-border-warm bg-surface text-ink-secondary hover:bg-linen"
                            }`}
                          >
                            <span className="block text-xs font-semibold">
                              {style.label}
                            </span>
                            <span className="mt-0.5 block text-[10px] opacity-80">
                              {style.hint.split(",")[0]}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="pref-vehicle"
                      className="block text-xs font-semibold uppercase tracking-wide text-ink-secondary"
                    >
                      Preferred Vehicle
                    </label>
                    <select
                      id="pref-vehicle"
                      value={draftPrefs.vehicle}
                      onChange={(event) =>
                        setDraftPrefs((current) => ({
                          ...current,
                          vehicle: event.target.value,
                        }))
                      }
                      className="mt-1.5 block w-full rounded-xl border border-border-strong bg-surface px-3.5 py-2 text-sm text-ink focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
                    >
                      {VEHICLE_OPTIONS.map((option) => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-2">
                    <button
                      type="submit"
                      className="flex-1 cursor-pointer rounded-xl bg-espresso px-4 py-2 text-sm font-semibold text-ivory transition-colors hover:bg-espresso-hover"
                    >
                      Save Preferences
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDraftPrefs(prefs);
                        setEditingPrefs(false);
                      }}
                      className="cursor-pointer rounded-xl border border-border-strong bg-surface px-3.5 py-2 text-sm font-medium text-ink transition-colors hover:bg-linen"
                    >
                      Cancel
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={handleResetPreferences}
                    className="w-full cursor-pointer rounded-lg py-1.5 text-xs font-medium text-ink-muted transition-colors hover:bg-linen hover:text-ink"
                  >
                    Reset to default preferences
                  </button>
                </form>
              )}
            </section>
          </aside>

          {/* RIGHT PANEL: Saved Plans CRUD + Export History */}
          <div className="space-y-6 lg:col-span-8">
            {/* Saved & Coordinated Plans Card */}
            <section className="tw-surface-card rounded-2xl p-6">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="font-serif text-2xl font-semibold text-ink">
                    Saved &amp; Coordinated Plans
                  </h2>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={reloadStorage}
                    className="cursor-pointer rounded-xl border border-border-warm bg-surface px-3 py-1.5 text-xs font-semibold text-ink-secondary transition-colors hover:border-border-strong hover:bg-linen hover:text-ink"
                  >
                    Refresh
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDraftGuests(String(prefs.defaultGroupSize));
                      setShowNewDraft((current) => !current);
                      setDraftFormError(null);
                    }}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-xl bg-accent px-3 py-1.5 text-xs font-semibold text-ivory transition-colors hover:bg-accent-hover"
                  >
                    <PlusIcon />
                    <span>{showNewDraft ? "Close Draft" : "New Draft"}</span>
                  </button>
                </div>
              </div>

              {planNotice ? (
                <div
                  role="status"
                  className="mt-4 rounded-xl border border-accent/25 bg-accent-soft px-3.5 py-2 text-xs font-medium text-accent-ink"
                >
                  {planNotice}
                </div>
              ) : null}

              {plansError ? (
                <div
                  role="alert"
                  className="mt-4 rounded-xl border border-danger/25 bg-danger-soft px-3.5 py-2.5 text-xs font-medium text-danger"
                >
                  {plansError}
                </div>
              ) : null}

              {corruptKeys.length > 0 ? (
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-danger/25 bg-danger-soft px-3.5 py-2.5 text-xs text-danger">
                  <span>
                    {corruptKeys.length} unreadable{" "}
                    {corruptKeys.length === 1 ? "entry" : "entries"} skipped.
                  </span>
                  <button
                    type="button"
                    onClick={handleClearCorruptEntries}
                    className="cursor-pointer font-semibold underline hover:no-underline"
                  >
                    Clear invalid
                  </button>
                </div>
              ) : null}

              {/* Inline New Draft Form */}
              {showNewDraft ? (
                <form
                  onSubmit={handleCreateDraft}
                  className="mt-4 rounded-2xl border border-border-warm bg-linen/55 p-4"
                  aria-label="Create trip draft"
                >
                  <p className="text-sm font-semibold text-ink">
                    Create a quick trip draft
                  </p>
                  <p className="mt-0.5 text-xs text-ink-muted">
                    Saved in this browser session using your current style ({prefs.travelStyle}).
                  </p>

                  {draftFormError ? (
                    <p
                      role="alert"
                      className="mt-3 rounded-lg border border-danger/25 bg-danger-soft px-3 py-1.5 text-xs font-medium text-danger"
                    >
                      {draftFormError}
                    </p>
                  ) : null}

                  <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <input
                      type="text"
                      value={draftOrigin}
                      onChange={(event) => setDraftOrigin(event.target.value)}
                      placeholder="Origin (e.g. Pune)"
                      className="rounded-xl border border-border-strong bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-muted/75 focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
                    />
                    <input
                      type="text"
                      value={draftDestination}
                      onChange={(event) =>
                        setDraftDestination(event.target.value)
                      }
                      placeholder="Destination (e.g. Coorg)"
                      className="rounded-xl border border-border-strong bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-muted/75 focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
                    />
                  </div>
                  <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <label className="text-xs font-medium text-ink-secondary">
                      Days
                      <input
                        type="number"
                        min={1}
                        max={30}
                        value={draftDays}
                        onChange={(event) => setDraftDays(event.target.value)}
                        className="mt-1 block w-full rounded-xl border border-border-strong bg-surface px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
                      />
                    </label>
                    <label className="text-xs font-medium text-ink-secondary">
                      Guests
                      <input
                        type="number"
                        min={1}
                        max={20}
                        value={draftGuests}
                        onChange={(event) => setDraftGuests(event.target.value)}
                        className="mt-1 block w-full rounded-xl border border-border-strong bg-surface px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
                      />
                    </label>
                    <label className="text-xs font-medium text-ink-secondary">
                      Budget cap (INR)
                      <input
                        type="number"
                        min={0}
                        step={500}
                        value={draftBudget}
                        onChange={(event) => setDraftBudget(event.target.value)}
                        className="mt-1 block w-full rounded-xl border border-border-strong bg-surface px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
                      />
                    </label>
                  </div>
                  <input
                    type="text"
                    value={draftNote}
                    onChange={(event) => setDraftNote(event.target.value)}
                    placeholder="Optional planning note (e.g. Vegetarian homestay near coffee estates)"
                    className="mt-3 block w-full rounded-xl border border-border-strong bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-muted/75 focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
                  />
                  <div className="mt-3 flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setShowNewDraft(false);
                        setDraftFormError(null);
                      }}
                      className="cursor-pointer rounded-xl border border-border-strong bg-surface px-3.5 py-1.5 text-xs font-semibold text-ink transition-colors hover:bg-linen"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="cursor-pointer rounded-xl bg-espresso px-4 py-1.5 text-xs font-semibold text-ivory transition-colors hover:bg-espresso-hover"
                    >
                      Save Draft
                    </button>
                  </div>
                </form>
              ) : null}

              {/* Filter Tabs */}
              <div
                role="tablist"
                aria-label="Filter saved plans"
                className="mt-5 flex flex-wrap gap-1.5 border-b border-border-warm pb-3"
              >
                {PLAN_TABS.map((tab) => {
                  const isActive = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      role="tab"
                      type="button"
                      aria-selected={isActive}
                      onClick={() => setActiveTab(tab.id)}
                      className={`inline-flex cursor-pointer items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                        isActive
                          ? "bg-espresso text-ivory"
                          : "border border-border-warm bg-ivory text-ink-secondary hover:border-border-strong hover:text-ink"
                      }`}
                    >
                      <span>{tab.label}</span>
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                          isActive
                            ? "bg-ivory/20 text-ivory"
                            : "bg-linen text-ink-muted"
                        }`}
                      >
                        {hydrated ? tabCounts[tab.id] : 0}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Plans List */}
              {!hydrated ? (
                <div className="mt-5 space-y-3">
                  <div className="h-24 animate-pulse rounded-xl border border-border-warm bg-linen/60" />
                  <div className="h-24 animate-pulse rounded-xl border border-border-warm bg-linen/45" />
                </div>
              ) : filteredPlans.length === 0 ? (
                <div className="mt-6 rounded-2xl border border-dashed border-border-strong bg-ivory/70 px-6 py-10 text-center">
                  <p className="font-serif text-xl font-semibold text-ink">
                    {activeTab === "all"
                      ? "No saved plans in this tab yet"
                      : `No plans in ${PLAN_TABS.find((t) => t.id === activeTab)?.label ?? "this tab"}`}
                  </p>
                  <p className="mx-auto mt-1.5 max-w-md text-sm text-ink-secondary">
                    Start planning a trip or save a draft to see it here.
                  </p>
                  <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                    <Link
                      href="/"
                      className="inline-flex items-center justify-center rounded-xl bg-espresso px-4 py-2 text-sm font-semibold text-ivory transition-colors hover:bg-espresso-hover"
                    >
                      Start Planning
                    </Link>
                    <button
                      type="button"
                      onClick={() => {
                        setDraftGuests(String(prefs.defaultGroupSize));
                        setShowNewDraft(true);
                      }}
                      className="cursor-pointer rounded-xl border border-border-strong bg-surface px-4 py-2 text-sm font-medium text-ink transition-colors hover:bg-linen"
                    >
                      Create Draft
                    </button>
                  </div>
                </div>
              ) : (
                <div className="mt-5 space-y-4">
                  {filteredPlans.map((plan) => {
                    const isDeleting = confirmDeleteId === plan.planId;
                    const isEditingNote = editingPlanId === plan.planId;

                    return (
                      <article
                        key={plan.storageKey}
                        className="rounded-2xl border border-border-warm bg-ivory/80 p-4 transition-colors hover:border-border-strong sm:p-5"
                      >
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${statusBadgeClasses(plan.status)}`}
                              >
                                {statusLabel(plan.status)}
                              </span>
                              {plan.overCap ? (
                                <span className="inline-flex items-center rounded-full border border-danger/25 bg-danger-soft px-2 py-0.5 text-[11px] font-semibold text-danger">
                                  Over Cap
                                </span>
                              ) : null}
                              {plan.conflictCount > 0 ? (
                                <span className="inline-flex items-center rounded-full border border-accent/30 bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent-ink">
                                  {plan.conflictCount}{" "}
                                  {plan.conflictCount === 1
                                    ? "note"
                                    : "notes"}
                                </span>
                              ) : null}
                              <span className="text-[11px] font-medium capitalize text-ink-muted">
                                {plan.pace} pace
                              </span>
                            </div>

                            <h3 className="mt-2 font-serif text-xl font-semibold text-ink">
                              {plan.origin} → {plan.destination}
                            </h3>

                            <p className="mt-1 text-xs text-ink-secondary">
                              {plan.days}D / {plan.nights}N · {plan.guests}{" "}
                              {plan.guests === 1 ? "guest" : "guests"} ·{" "}
                              <span className="font-semibold text-ink">
                                {plan.totalBudget > 0
                                  ? formatCurrency(
                                      plan.totalBudget,
                                      plan.currency,
                                    )
                                  : "Budget TBD"}
                              </span>
                            </p>
                            <p className="mt-1 text-[11px] text-ink-muted">
                              ID:{" "}
                              <code className="text-ink-secondary">
                                {plan.planId}
                              </code>{" "}
                              · {formatDate(plan.generatedAt)}
                            </p>
                          </div>

                          <label className="flex shrink-0 items-center gap-1.5 text-[11px] font-semibold text-ink-muted">
                            <span className="sr-only">Plan status</span>
                            <select
                              value={plan.status}
                              onChange={(event) =>
                                handleUpdatePlanStatus(
                                  plan,
                                  event.target.value as PlanBucket,
                                )
                              }
                              className="cursor-pointer rounded-lg border border-border-warm bg-surface px-2 py-1 text-xs font-medium text-ink focus:border-accent focus:outline-none"
                            >
                              <option value="active">Active &amp; Upcoming</option>
                              <option value="past">Past Trip</option>
                              <option value="draft">Draft</option>
                            </select>
                          </label>
                        </div>

                        {/* Plan Note / Inline Edit */}
                        {isEditingNote ? (
                          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                            <input
                              type="text"
                              value={editingNote}
                              onChange={(event) =>
                                setEditingNote(event.target.value)
                              }
                              placeholder="Add a planning note for this trip..."
                              className="flex-1 rounded-xl border border-border-strong bg-surface px-3 py-1.5 text-xs text-ink focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
                            />
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => handleSavePlanNote(plan)}
                                className="cursor-pointer rounded-lg bg-espresso px-3 py-1.5 text-xs font-semibold text-ivory hover:bg-espresso-hover"
                              >
                                Save Note
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingPlanId(null);
                                  setEditingNote("");
                                }}
                                className="cursor-pointer rounded-lg border border-border-warm bg-surface px-3 py-1.5 text-xs font-medium text-ink-secondary hover:bg-linen"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : plan.note ? (
                          <p className="mt-3 rounded-xl border border-border-warm bg-surface px-3 py-2 text-xs text-ink-secondary">
                            {plan.note}
                          </p>
                        ) : null}

                        {/* Action Bar */}
                        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border-warm pt-3">
                          {plan.isDraftRecord ? (
                            <Link
                              href="/"
                              className="inline-flex items-center rounded-lg bg-espresso px-3 py-1.5 text-xs font-semibold text-ivory transition-colors hover:bg-espresso-hover"
                            >
                              Resume in Planner
                            </Link>
                          ) : (
                            <>
                              <Link
                                href={`/plans/${encodeURIComponent(plan.planId)}`}
                                className="inline-flex items-center rounded-lg bg-espresso px-3 py-1.5 text-xs font-semibold text-ivory transition-colors hover:bg-espresso-hover"
                              >
                                View Plan
                              </Link>
                              <Link
                                href={`/plans/${encodeURIComponent(plan.planId)}`}
                                className="inline-flex items-center rounded-lg border border-border-strong bg-surface px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-linen"
                              >
                                Resume
                              </Link>
                            </>
                          )}

                          <button
                            type="button"
                            onClick={() => {
                              setEditingPlanId(plan.planId);
                              setEditingNote(plan.note ?? "");
                            }}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-border-warm bg-surface px-2.5 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:border-border-strong hover:bg-linen hover:text-ink"
                          >
                            <EditIcon />
                            <span>Note</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleExportJson(plan)}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-border-warm bg-surface px-2.5 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:border-border-strong hover:bg-linen hover:text-ink"
                          >
                            <DownloadIcon />
                            <span>JSON</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handlePrintPlan(plan)}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-border-warm bg-surface px-2.5 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:border-border-strong hover:bg-linen hover:text-ink"
                          >
                            <PrinterIcon />
                            <span>Print</span>
                          </button>

                          <div className="ml-auto flex items-center gap-1.5">
                            {isDeleting ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleDeletePlan(plan)}
                                  className="cursor-pointer rounded-lg bg-danger px-2.5 py-1.5 text-xs font-semibold text-ivory transition-opacity hover:opacity-90"
                                >
                                  Confirm Delete
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="cursor-pointer rounded-lg border border-border-warm bg-surface px-2.5 py-1.5 text-xs font-medium text-ink-secondary hover:bg-linen"
                                >
                                  Cancel
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(plan.planId)}
                                aria-label={`Delete plan ${plan.origin} to ${plan.destination}`}
                                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-border-warm bg-surface px-2.5 py-1.5 text-xs font-medium text-danger transition-colors hover:border-danger/35 hover:bg-danger-soft"
                              >
                                <TrashIcon />
                                <span>Delete</span>
                              </button>
                            )}
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Export History Card */}
            <section className="tw-surface-card rounded-2xl p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-serif text-xl font-semibold text-ink">
                    Export History
                  </h2>
                  <p className="mt-0.5 text-xs text-ink-muted">
                    Tracks sanitized JSON downloads and print exports (metadata
                    only)
                  </p>
                </div>
                {exportsLog.length > 0 ? (
                  <button
                    type="button"
                    onClick={handleClearExportHistory}
                    className="cursor-pointer rounded-lg border border-border-warm bg-surface px-3 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:border-danger/30 hover:bg-danger-soft hover:text-danger"
                  >
                    Clear History
                  </button>
                ) : null}
              </div>

              {exportsLog.length === 0 ? (
                <p className="mt-4 rounded-xl border border-dashed border-border-warm bg-ivory/60 px-4 py-6 text-center text-xs text-ink-muted">
                  No JSON or print exports recorded yet. Use the{" "}
                  <strong className="font-semibold text-ink-secondary">
                    JSON
                  </strong>{" "}
                  or{" "}
                  <strong className="font-semibold text-ink-secondary">
                    Print
                  </strong>{" "}
                  actions on any saved plan above.
                </p>
              ) : (
                <ul className="mt-4 divide-y divide-border-warm rounded-xl border border-border-warm bg-ivory/60">
                  {exportsLog.map((item) => {
                    const stillAvailable =
                      planIdSet.has(item.planId) &&
                      !item.planId.startsWith("draft-");
                    return (
                      <li
                        key={item.id}
                        className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <span
                            className={`inline-flex w-12 shrink-0 items-center justify-center rounded-full border py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                              item.format === "json"
                                ? "border-accent/25 bg-accent-soft text-accent-ink"
                                : "border-border-warm bg-linen text-ink-secondary"
                            }`}
                          >
                            {item.format}
                          </span>
                          <div className="min-w-0">
                            <p className="truncate font-semibold text-ink">
                              {item.label}
                            </p>
                            <p className="mt-0.5 truncate text-[11px] text-ink-muted">
                              <code>{item.planId}</code> ·{" "}
                              {formatDate(item.exportedAt)}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          {stillAvailable ? (
                            <Link
                              href={`/plans/${encodeURIComponent(item.planId)}`}
                              className="font-semibold text-accent hover:text-accent-hover hover:underline"
                            >
                              Open
                            </Link>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => handleRemoveExportItem(item.id)}
                            aria-label={`Remove export entry for ${item.label}`}
                            className="cursor-pointer rounded-md p-1 text-ink-muted transition-colors hover:bg-danger-soft hover:text-danger"
                          >
                            <TrashIcon />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </div>
        </div>
      </div>
    </main>
  );
}
