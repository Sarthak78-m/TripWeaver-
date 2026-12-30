import { normalizeText, toSlug } from "../../data/destinationRepo";
import type { Coordinates, DestinationSpot } from "../../data/types";
import { getDestinationWeather } from "../geo/weatherService";
import type {
  AgentProvenance,
  AgentResponse,
  Conflict,
  TripRequest,
} from "../types";
import {
  callStructuredLlm,
  resolveDestinationContext,
  type AgentRuntimeOptions,
  type ResolvedDestinationContext,
} from "./llmClient";
import {
  DestinationEnrichmentSchema,
  DestinationPayloadSchema,
  type DestinationAttraction,
  type DestinationCluster,
  type DestinationPayload,
} from "./schemas";

const DESTINATION_AGENT_VERSION = "2.2.0";
const DEFAULT_CLUSTER_RADIUS_KM = 3.5;

function haversineKm(a: Coordinates, b: Coordinates): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const earthKm = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return 2 * earthKm * Math.asin(Math.min(1, Math.sqrt(h)));
}

function normalizeDietaryList(input: TripRequest["dietary"]): string[] {
  const raw = Array.isArray(input) ? input : [input];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const slug = toSlug(item);
    if (slug && !seen.has(slug)) {
      seen.add(slug);
      out.push(slug);
    }
  }
  return out.length > 0 ? out : ["veg"];
}

function inferBestWindow(categories: string[]): string {
  const set = new Set(categories.map((c) => normalizeText(c)));
  if (set.has("backwater") || set.has("activity") || set.has("water sports")) {
    return "08:30 - 12:30 (calm tide & lower heat)";
  }
  if (set.has("beach")) {
    return "15:30 - 18:30 (golden hour & sunset)";
  }
  if (set.has("heritage") || set.has("fort") || set.has("temple")) {
    return "09:00 - 12:00 (cool morning visit)";
  }
  return "09:30 - 13:00";
}

function inferClusterLabel(
  index: number,
  destinationName: string,
  categories: string[]
): { name: string; zone: string } {
  const set = new Set(categories.map((c) => normalizeText(c)));
  if (set.has("backwater") || set.has("activity")) {
    return {
      name: `${destinationName} Backwaters & Activity Zone`,
      zone: "South / Water Strip",
    };
  }
  if (set.has("heritage") || set.has("beach")) {
    return {
      name: `${destinationName} Coast & Heritage Cluster`,
      zone: index === 0 ? "Core Coastal Belt" : `Coastal Zone ${index + 1}`,
    };
  }
  return {
    name: `${destinationName} Sightseeing Cluster ${index + 1}`,
    zone: `Zone ${index + 1}`,
  };
}

function clusterDestinationHighlights(
  ctx: ResolvedDestinationContext
): DestinationCluster[] {
  const { destination, source } = ctx;
  const fallbackConfidence =
    source === "db" ? 0.92 : source === "json" ? 0.87 : 0.82;

  const spots: DestinationSpot[] =
    destination.highlights.length > 0
      ? destination.highlights
      : [
          {
            name: `${destination.name} Central Promenade`,
            category: "sightseeing",
            description: `Primary scenic and leisure area in ${destination.name}.`,
            coordinates: destination.coordinates,
            durationHours: 2.5,
          },
        ];

  const groups: Array<{
    anchor: Coordinates;
    items: DestinationSpot[];
  }> = [];

  for (const spot of spots) {
    const coords = spot.coordinates ?? destination.coordinates;
    let placed = false;
    for (const group of groups) {
      if (haversineKm(group.anchor, coords) <= DEFAULT_CLUSTER_RADIUS_KM) {
        group.items.push(spot);
        placed = true;
        break;
      }
    }
    if (!placed) {
      groups.push({ anchor: coords, items: [spot] });
    }
  }

  return groups.map((group, idx) => {
    const validCoords = group.items.map(
      (item) => item.coordinates ?? destination.coordinates
    );
    const avgLat =
      validCoords.reduce((sum, c) => sum + c.lat, 0) / validCoords.length;
    const avgLng =
      validCoords.reduce((sum, c) => sum + c.lng, 0) / validCoords.length;

    const categories = group.items.map((item) => item.category);
    const label = inferClusterLabel(idx, destination.name, categories);
    const attractions: DestinationAttraction[] = group.items.map((item) => ({
      name: item.name,
      category: item.category,
      description:
        item.description?.trim() ||
        `Recommended ${item.category} stop in ${destination.name}.`,
      ...(item.coordinates ? { coordinates: item.coordinates } : {}),
      durationHours:
        typeof item.durationHours === "number" && item.durationHours > 0
          ? item.durationHours
          : 2,
    }));

    const totalHours = attractions.reduce((s, a) => s + a.durationHours, 0);
    return {
      id: `${destination.slug}-cluster-${idx + 1}`,
      name: label.name,
      zone: label.zone,
      center: {
        lat: Number(avgLat.toFixed(5)),
        lng: Number(avgLng.toFixed(5)),
      },
      estimatedDurationHours: Number(Math.min(24, Math.max(1, totalHours)).toFixed(1)),
      bestWindow: inferBestWindow(categories),
      attractions,
      confidence: fallbackConfidence,
    };
  });
}

function buildDefaultSuitabilityNote(
  ctx: ResolvedDestinationContext,
  request: TripRequest
): string {
  const paceNote =
    request.pace === "relaxed"
      ? "relaxed pacing with generous rest buffers"
      : request.pace === "packed"
        ? "high-coverage pacing across multiple zones"
        : "balanced pacing pairing coastal/heritage stops with leisure";

  const fallbackNote = ctx.fallbackApplied
    ? ` Requested "${ctx.requestedDestination}" was unavailable; grounded on Tarkarli seed fallback.`
    : "";

  return `${ctx.destination.name} (${ctx.destination.region || ctx.destination.state || "coastal"}) fits ${request.guests} guest(s) for ${request.days} day(s) with ${paceNote}.${fallbackNote}`;
}

export async function runDestinationAgent(
  request: TripRequest,
  runtime?: AgentRuntimeOptions
): Promise<AgentResponse<DestinationPayload>> {
  const startedAt = performance.now();
  const requestedDietary = normalizeDietaryList(request.dietary);
  const ctx = await resolveDestinationContext(request.destination);
  const weather = await getDestinationWeather(ctx.destination.coordinates, {
    days: request.days,
    region: ctx.destination.region || ctx.destination.state,
    signal: runtime?.signal,
  });
  const baseClusters = clusterDestinationHighlights(ctx);
  const baseConfidence =
    ctx.source === "db" ? 0.92 : ctx.source === "json" ? 0.87 : 0.82;

  const llmResult = await callStructuredLlm({
    agentName: "destination",
    destinationQuery: request.destination,
    schema: DestinationEnrichmentSchema,
    schemaHint:
      '{"suitabilityNote": string, "bestTimeToVisit"?: string, "clusterOverrides"?: [{"id": string, "name"?: string, "zone"?: string, "bestWindow"?: string}], "confidence": 0..1}',
    systemPrompt:
      "You are TripWeaver's Destination Specialist Agent. Enrich area cluster labels, best sightseeing windows, and trip suitability using ONLY the grounded destination data provided. Never invent fake coordinates or contradict kitchenType. Return strict JSON only.",
    userPrompt: JSON.stringify({
      request: {
        origin: request.origin,
        destination: request.destination,
        days: request.days,
        nights: request.nights,
        guests: request.guests,
        pace: request.pace ?? "balanced",
        dietary: requestedDietary,
      },
      groundedDestination: {
        slug: ctx.destination.slug,
        name: ctx.destination.name,
        region: ctx.destination.region,
        state: ctx.destination.state,
        country: ctx.destination.country,
        kitchenType: ctx.destination.kitchenType,
        dietaryTags: ctx.destination.dietaryTags,
        bestTimeToVisit: ctx.destination.bestTimeToVisit,
      },
      clusters: baseClusters.map((c) => ({
        id: c.id,
        name: c.name,
        zone: c.zone,
        bestWindow: c.bestWindow,
        attractions: c.attractions.map((a) => a.name),
      })),
    }),
    buildFallback: () => ({
      suitabilityNote: buildDefaultSuitabilityNote(ctx, request),
      ...(ctx.destination.bestTimeToVisit
        ? { bestTimeToVisit: ctx.destination.bestTimeToVisit }
        : {}),
      confidence: baseConfidence,
    }),
    runtime,
  });

  const overrideMap = new Map(
    (llmResult.data.clusterOverrides ?? []).map((o) => [o.id, o])
  );
  const enrichedClusters: DestinationCluster[] = baseClusters.map((cluster) => {
    const override = overrideMap.get(cluster.id);
    if (!override) return cluster;
    return {
      ...cluster,
      ...(override.name ? { name: override.name } : {}),
      ...(override.zone ? { zone: override.zone } : {}),
      ...(override.bestWindow ? { bestWindow: override.bestWindow } : {}),
      confidence: llmResult.data.confidence,
    };
  });

  const highlights = enrichedClusters.flatMap((c) =>
    c.attractions.map((a) => a.name)
  );

  const payload = DestinationPayloadSchema.parse({
    destination: ctx.destination.name,
    slug: ctx.destination.slug,
    source: ctx.source,
    fallbackApplied: ctx.fallbackApplied,
    coordinates: ctx.destination.coordinates,
    region: ctx.destination.region,
    state: ctx.destination.state,
    country: ctx.destination.country,
    summary:
      ctx.destination.summary ||
      `Curated multi-zone overview for ${ctx.destination.name}.`,
    ...(llmResult.data.bestTimeToVisit ?? ctx.destination.bestTimeToVisit
      ? {
          bestTimeToVisit:
            llmResult.data.bestTimeToVisit ?? ctx.destination.bestTimeToVisit,
        }
      : {}),
    kitchenType: ctx.destination.kitchenType,
    dietaryTags: ctx.destination.dietaryTags,
    highlights:
      highlights.length > 0 ? highlights : [`${ctx.destination.name} Highlights`],
    clusters: enrichedClusters,
    suitabilityNote: llmResult.data.suitabilityNote,
    weatherAdvisory: weather.advisory,
    confidence: llmResult.data.confidence,
  });

  const conflicts: Conflict[] = [];
  if (ctx.fallbackApplied) {
    conflicts.push({
      id: "destination-seed-fallback",
      agentId: "destination",
      severity: "warning",
      code: "DESTINATION_SEED_FALLBACK",
      message: `Destination "${ctx.requestedDestination}" was not found in DB or local JSON; fell back to Tarkarli seed.`,
      resolution:
        "Add the destination via POST /api/destinations or confirm Tarkarli fallback is acceptable.",
    });
  }

  const strictVegRequested = requestedDietary.some((d) =>
    ["pure-veg", "strict-veg", "jain"].includes(d)
  );
  if (strictVegRequested && ctx.destination.kitchenType === "mixed-kitchen") {
    conflicts.push({
      id: "destination-mixed-kitchen",
      agentId: "destination",
      severity: "warning",
      code: "DESTINATION_MIXED_KITCHEN",
      message: `${ctx.destination.name} is classified as mixed-kitchen while traveler requested ${requestedDietary.join(", ")}.`,
      resolution:
        "Verify dedicated pure-veg venues in culinary output and review cross-contamination notes.",
    });
  }

  const hasWarning = conflicts.some(
    (c) => c.severity === "warning" || c.severity === "blocking"
  );
  const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
  const provenance: (AgentProvenance & {
    durationMs: number;
    version: string;
    mode: string;
  })[] = [
    {
      source: `${llmResult.providerLabel}:source=${ctx.source}`,
      timestamp: new Date().toISOString(),
      confidence: payload.confidence,
      durationMs,
      version: DESTINATION_AGENT_VERSION,
      mode: llmResult.mode,
    },
  ];

  return {
    agentId: "destination",
    status: hasWarning ? "conflict" : "success",
    constraintsApplied: [
      `destination:${ctx.destination.slug}`,
      `source:${ctx.source}`,
      `guests:${request.guests}`,
      `days:${request.days}`,
      `pace:${request.pace ?? "balanced"}`,
      ...requestedDietary.map((d) => `dietary:${d}`),
    ],
    payload,
    conflicts,
    provenance,
  };
}
