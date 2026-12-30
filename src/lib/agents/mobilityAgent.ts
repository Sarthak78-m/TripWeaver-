import {
  getDestinationBySlug,
  normalizeText,
  toSlug,
} from "../../data/destinationRepo";
import type { Coordinates, DestinationSpot } from "../../data/types";
import { computeRouteSummary, type RouteComputationResult } from "../geo/routeService";
import {
  fetchLiveMultiModeTransit,
  normalizeRequestedTransportMode,
} from "../transit/fareService";
import type {
  AgentProvenance,
  AgentResponse,
  Conflict,
  TransitFareOption as ServiceTransitFareOption,
  TripRequest,
} from "../types";
import {
  callStructuredLlm,
  resolveDestinationContext,
  type AgentRuntimeOptions,
  type ResolvedDestinationContext,
} from "./llmClient";
import {
  MobilityEnrichmentSchema,
  MobilityPayloadSchema,
  type MobilityPayload,
  type MobilityRoute,
  type TransitWindow,
} from "./schemas";

const MOBILITY_AGENT_VERSION = "2.2.0";
const ROAD_DISTANCE_FACTOR = 1.28;
const HIGHWAY_SPEED_KMH = 52;
const LOCAL_SPEED_KMH = 30;

const KNOWN_CITY_COORDS: Record<string, Coordinates> = {
  mumbai: { lat: 19.076, lng: 72.8777 },
  thane: { lat: 19.2183, lng: 72.9781 },
  "navi mumbai": { lat: 19.033, lng: 73.0297 },
  pune: { lat: 18.5204, lng: 73.8567 },
  solapur: { lat: 17.6599, lng: 75.9064 },
  kolhapur: { lat: 16.705, lng: 74.2433 },
  sangli: { lat: 16.8524, lng: 74.5815 },
  satara: { lat: 17.6805, lng: 74.0183 },
  karad: { lat: 17.2895, lng: 74.1817 },
  nashik: { lat: 19.9975, lng: 73.7898 },
  aurangabad: { lat: 19.8762, lng: 75.3433 },
  "chhatrapati sambhajinagar": { lat: 19.8762, lng: 75.3433 },
  nagpur: { lat: 21.1458, lng: 79.0882 },
  ratnagiri: { lat: 16.9902, lng: 73.312 },
  kudal: { lat: 16.0114, lng: 73.6881 },
  sawantwadi: { lat: 15.9052, lng: 73.8185 },
  malvan: { lat: 16.0604, lng: 73.4664 },
  tarkarli: { lat: 16.0389, lng: 73.4673 },
  alibaug: { lat: 18.6414, lng: 72.8722 },
  ganpatipule: { lat: 17.1449, lng: 73.2665 },
  lonavala: { lat: 18.7557, lng: 73.4091 },
  mahabaleshwar: { lat: 17.9307, lng: 73.6477 },
  goa: { lat: 15.4909, lng: 73.8278 },
  panaji: { lat: 15.4909, lng: 73.8278 },
  belagavi: { lat: 15.8497, lng: 74.4977 },
  belgaum: { lat: 15.8497, lng: 74.4977 },
  hubballi: { lat: 15.3647, lng: 75.124 },
  bengaluru: { lat: 12.9716, lng: 77.5946 },
  bangalore: { lat: 12.9716, lng: 77.5946 },
  mysuru: { lat: 12.2958, lng: 76.6394 },
  mysore: { lat: 12.2958, lng: 76.6394 },
  coorg: { lat: 12.3375, lng: 75.8069 },
  ooty: { lat: 11.4102, lng: 76.695 },
  coimbatore: { lat: 11.0168, lng: 76.9558 },
  chennai: { lat: 13.0827, lng: 80.2707 },
  kochi: { lat: 9.9312, lng: 76.2673 },
  hyderabad: { lat: 17.385, lng: 78.4867 },
  visakhapatnam: { lat: 17.6868, lng: 83.2185 },
  ahmedabad: { lat: 23.0225, lng: 72.5714 },
  surat: { lat: 21.1702, lng: 72.8311 },
  vadodara: { lat: 22.3072, lng: 73.1812 },
  bhuj: { lat: 23.242, lng: 69.6669 },
  kutch: { lat: 23.7337, lng: 69.8597 },
  jaipur: { lat: 26.9124, lng: 75.7873 },
  udaipur: { lat: 24.5854, lng: 73.7125 },
  indore: { lat: 22.7196, lng: 75.8577 },
  bhopal: { lat: 23.2599, lng: 77.4126 },
  delhi: { lat: 28.6139, lng: 77.209 },
  "new delhi": { lat: 28.6139, lng: 77.209 },
  chandigarh: { lat: 30.7333, lng: 76.7794 },
  dehradun: { lat: 30.3165, lng: 78.0322 },
  rishikesh: { lat: 30.0869, lng: 78.2676 },
  manali: { lat: 32.2432, lng: 77.1892 },
  leh: { lat: 34.1526, lng: 77.5771 },
  ladakh: { lat: 34.1526, lng: 77.5771 },
  lucknow: { lat: 26.8467, lng: 80.9462 },
  varanasi: { lat: 25.3176, lng: 82.9739 },
  kolkata: { lat: 22.5726, lng: 88.3639 },
};

const MAX_GEOCODE_CACHE_ENTRIES = 200;
const GEOCODE_TIMEOUT_MS = 1500;
const dynamicOriginCoordsCache = new Map<string, Coordinates | null>();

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

function lookupStaticCityCoordinates(origin: string): Coordinates | null {
  const norm = normalizeText(origin);
  if (!norm) return null;
  if (KNOWN_CITY_COORDS[norm]) return KNOWN_CITY_COORDS[norm];
  for (const [key, coords] of Object.entries(KNOWN_CITY_COORDS)) {
    if (norm.includes(key)) return coords;
  }
  return null;
}

async function resolveOriginCoordinates(
  origin: string,
  signal?: AbortSignal
): Promise<Coordinates | null> {
  const staticMatch = lookupStaticCityCoordinates(origin);
  if (staticMatch) return staticMatch;

  const norm = normalizeText(origin);
  if (!norm || norm === "origin city") return null;

  if (dynamicOriginCoordsCache.has(norm)) {
    return dynamicOriginCoordsCache.get(norm) ?? null;
  }

  // Check if origin matches any destination record in the repository.
  try {
    const repoMatch = await getDestinationBySlug(origin, {
      fallbackToSeed: false,
    });
    if (repoMatch) {
      dynamicOriginCoordsCache.set(norm, repoMatch.destination.coordinates);
      return repoMatch.destination.coordinates;
    }
  } catch {
    // Continue to dynamic geocoding fallback.
  }

  // Dynamic geocoding via OpenStreetMap Nominatim with short timeout.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GEOCODE_TIMEOUT_MS);
  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener("abort", onAbort, { once: true });
  }

  try {
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(origin.trim())}`;
    const res = await fetch(url, {
      headers: {
        "User-Agent": "TripWeaver/1.0 (route-estimation)",
        Accept: "application/json",
      },
      signal: controller.signal,
    });
    if (res.ok) {
      const results = (await res.json()) as Array<{
        lat?: string;
        lon?: string;
      }>;
      const first = results[0];
      const lat = first?.lat ? Number.parseFloat(first.lat) : Number.NaN;
      const lng = first?.lon ? Number.parseFloat(first.lon) : Number.NaN;
      if (
        Number.isFinite(lat) &&
        lat >= -90 &&
        lat <= 90 &&
        Number.isFinite(lng) &&
        lng >= -180 &&
        lng <= 180
      ) {
        const coords: Coordinates = { lat, lng };
        if (dynamicOriginCoordsCache.size >= MAX_GEOCODE_CACHE_ENTRIES) {
          const oldestKey = dynamicOriginCoordsCache.keys().next().value;
          if (oldestKey !== undefined) dynamicOriginCoordsCache.delete(oldestKey);
        }
        dynamicOriginCoordsCache.set(norm, coords);
        return coords;
      }
    }
  } catch {
    // Gracefully fall back if offline or timed out.
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener("abort", onAbort);
  }

  return null;
}

function formatClock(totalMinutesFromMidnight: number): string {
  const clamped = ((totalMinutesFromMidnight % 1440) + 1440) % 1440;
  const hours = Math.floor(clamped / 60);
  const mins = clamped % 60;
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
}

function isFerryOrWaterStop(spot: DestinationSpot): boolean {
  const text = normalizeText(`${spot.name} ${spot.category} ${spot.description ?? ""}`);
  return (
    text.includes("fort") ||
    text.includes("island") ||
    text.includes("ferry") ||
    text.includes("backwater") ||
    text.includes("boat")
  );
}

function selectVehicleSpec(guests: number): {
  vehicleCount: number;
  modeLabel: string;
  dailyPerVehicle: number;
} {
  if (guests <= 4) {
    return { vehicleCount: 1, modeLabel: "AC Sedan", dailyPerVehicle: 2500 };
  }
  if (guests <= 7) {
    return {
      vehicleCount: 1,
      modeLabel: "7-Seater MPV / SUV",
      dailyPerVehicle: 3600,
    };
  }
  const vehicleCount = Math.ceil(guests / 6);
  return {
    vehicleCount,
    modeLabel: `${vehicleCount}x 7-Seater MPV / Tempo Traveller convoy`,
    dailyPerVehicle: 3600,
  };
}

function buildMobilityPlan(
  ctx: ResolvedDestinationContext,
  request: TripRequest,
  originCoords: Coordinates | null,
  routeSummary: RouteComputationResult
): {
  originCoordinates: Coordinates | null;
  distanceFromOriginKm: number | null;
  vehicleCount: number;
  recommendedMode: string;
  transitWindows: TransitWindow[];
  routes: MobilityRoute[];
  dailyCost: number;
  estimatedCost: number;
} {
  const { destination } = ctx;
  const rawOrigin = request.origin.trim();
  const hasOrigin = rawOrigin.length > 0;
  const destinationLabel =
    ctx.fallbackApplied && request.destination.trim()
      ? request.destination.trim()
      : destination.name;
  const originLabel = hasOrigin ? rawOrigin : "Departure Unspecified";
  const vehicleSpec = selectVehicleSpec(Math.max(1, request.guests));

  const distanceFromOriginKm = routeSummary.distanceKm;
  const outboundDurationMin = routeSummary.durationMinutes;
  const outboundBufferMin =
    outboundDurationMin >= 360 ? 60 : outboundDurationMin >= 180 ? 45 : 30;
  const outboundTotalMin = outboundDurationMin + outboundBufferMin;

  const outboundStart = 6 * 60 + 30; // 06:30
  const outboundArrival = outboundStart + outboundTotalMin;

  const returnStart = 11 * 60; // 11:00 after standard check-out
  const returnArrival = returnStart + outboundTotalMin;

  const recommendedMode = hasOrigin
    ? `${vehicleSpec.modeLabel} (${originLabel} <-> ${destinationLabel})`
    : `${vehicleSpec.modeLabel} (to ${destinationLabel})`;

  const transitWindows: TransitWindow[] = [
    {
      id: "outbound-transfer",
      legType: "outbound",
      label: hasOrigin
        ? `Outbound: ${originLabel} to ${destinationLabel}`
        : `Arrival Transfer to ${destinationLabel}`,
      departureWindow: `${formatClock(outboundStart)} - ${formatClock(outboundStart + 30)}`,
      arrivalWindow: `${formatClock(outboundArrival)} - ${formatClock(outboundArrival + 30)}`,
      mode: vehicleSpec.modeLabel,
      distanceKm: distanceFromOriginKm,
      durationMinutes: outboundDurationMin,
      bufferMinutes: outboundBufferMin,
      totalWindowMinutes: outboundTotalMin,
      notes:
        distanceFromOriginKm === null
          ? "Estimated standard arrival transfer window; add your departure city for door-to-door timing."
          : `Includes ${outboundBufferMin}m highway rest, toll, and luggage buffer.`,
    },
    {
      id: "local-loop",
      legType: "local",
      label: `Local Sightseeing Loop (${destinationLabel})`,
      departureWindow: "09:00 - 09:30",
      arrivalWindow: "17:30 - 18:00",
      mode: vehicleSpec.modeLabel,
      distanceKm: null,
      durationMinutes: 60,
      bufferMinutes: 30,
      totalWindowMinutes: 90,
      notes: "Covers intra-destination hops with 15-20m parking/ferry buffers per stop.",
    },
    {
      id: "return-transfer",
      legType: "return",
      label: hasOrigin
        ? `Return: ${destinationLabel} to ${originLabel}`
        : `Departure Transfer from ${destinationLabel}`,
      departureWindow: `${formatClock(returnStart)} - ${formatClock(returnStart + 30)}`,
      arrivalWindow: `${formatClock(returnArrival)} - ${formatClock(returnArrival + 30)}`,
      mode: vehicleSpec.modeLabel,
      distanceKm: distanceFromOriginKm,
      durationMinutes: outboundDurationMin,
      bufferMinutes: outboundBufferMin,
      totalWindowMinutes: outboundTotalMin,
      notes: `Includes ${outboundBufferMin}m buffer for traffic and meal break.`,
    },
  ];

  const routes: MobilityRoute[] = [
    {
      id: `route-origin-${destination.slug}`,
      from: originLabel,
      to: destinationLabel,
      ...(originCoords ? { fromCoordinates: originCoords } : {}),
      toCoordinates: destination.coordinates,
      distanceKm: distanceFromOriginKm,
      estimatedDriveMinutes: outboundDurationMin,
      bufferMinutes: outboundBufferMin,
      totalMinutes: outboundTotalMin,
      recommendedWindow: `${formatClock(outboundStart)} - ${formatClock(outboundArrival)}`,
      mode: vehicleSpec.modeLabel,
      notes:
        outboundDurationMin >= 360
          ? "Long-haul leg; consider an early start and two comfort breaks."
          : "Intercity transfer with realistic rest buffer.",
    },
  ];

  const spots = destination.highlights.slice(0, 6);
  for (let i = 0; i < spots.length - 1; i++) {
    const fromSpot = spots[i];
    const toSpot = spots[i + 1];
    const fromCoords = fromSpot.coordinates ?? destination.coordinates;
    const toCoords = toSpot.coordinates ?? destination.coordinates;
    const legDistKm = Number(
      (haversineKm(fromCoords, toCoords) * ROAD_DISTANCE_FACTOR).toFixed(1)
    );
    const driveMin = Math.max(
      10,
      Math.round((legDistKm / LOCAL_SPEED_KMH) * 60)
    );
    const needsFerry = isFerryOrWaterStop(fromSpot) || isFerryOrWaterStop(toSpot);
    const bufferMin = needsFerry ? 25 : 15;
    const hopMode = needsFerry ? `${vehicleSpec.modeLabel} + Local Ferry/Boat` : vehicleSpec.modeLabel;

    routes.push({
      id: `route-${toSlug(fromSpot.name)}-${toSlug(toSpot.name)}`,
      from: fromSpot.name,
      to: toSpot.name,
      fromCoordinates: fromCoords,
      toCoordinates: toCoords,
      distanceKm: legDistKm,
      estimatedDriveMinutes: driveMin,
      bufferMinutes: bufferMin,
      totalMinutes: driveMin + bufferMin,
      recommendedWindow: needsFerry
        ? "Morning / low-tide boarding window"
        : "Daylight sightseeing window",
      mode: hopMode,
      notes: needsFerry
        ? "Extra 25m buffer for jetty ticketing and boat boarding."
        : "Includes 15m coastal parking and turnaround buffer.",
    });
  }

  const localDailyKm = routes
    .slice(1)
    .reduce((sum, r) => sum + (r.distanceKm ?? 0), 0);
  if (transitWindows[1]) {
    transitWindows[1].distanceKm = Number(Math.max(12, localDailyKm).toFixed(1));
  }

  const distanceSurcharge =
    distanceFromOriginKm !== null && distanceFromOriginKm > 250
      ? Math.round(((distanceFromOriginKm - 250) * 6) / Math.max(1, request.days))
      : 0;
  const dailyCost =
    vehicleSpec.dailyPerVehicle * vehicleSpec.vehicleCount + distanceSurcharge;
  const estimatedCost = dailyCost * Math.max(1, request.days);

  return {
    originCoordinates: originCoords,
    distanceFromOriginKm,
    vehicleCount: vehicleSpec.vehicleCount,
    recommendedMode,
    transitWindows,
    routes,
    dailyCost,
    estimatedCost,
  };
}

export async function runMobilityAgent(
  request: TripRequest,
  runtime?: AgentRuntimeOptions
): Promise<AgentResponse<MobilityPayload>> {
  const startedAt = performance.now();
  const [ctx, originCoords] = await Promise.all([
    resolveDestinationContext(request.destination),
    resolveOriginCoordinates(request.origin, runtime?.signal),
  ]);
  const rawOrigin = request.origin.trim();
  const hasOrigin = rawOrigin.length > 0;
  const routeSummary = await computeRouteSummary({
    originName: rawOrigin,
    originCoords,
    destinationName: ctx.destination.name,
    destinationCoords: ctx.destination.coordinates,
    stops: ctx.destination.highlights.slice(0, 4).map((spot) => ({
      name: spot.name,
      coordinates: spot.coordinates,
    })),
    signal: runtime?.signal,
  });
  const plan = buildMobilityPlan(ctx, request, originCoords, routeSummary);
  const requestedMode = normalizeRequestedTransportMode(request.transportMode);
  const destinationLabel =
    ctx.fallbackApplied && request.destination.trim()
      ? request.destination.trim()
      : ctx.destination.name;
  const fareResult = await fetchLiveMultiModeTransit({
    origin: rawOrigin,
    destination: destinationLabel,
    distanceKm: plan.distanceFromOriginKm,
    driveMinutes: plan.transitWindows[0]?.durationMinutes ?? 225,
    guests: request.guests,
    days: request.days,
    requestedMode,
    signal: runtime?.signal,
  });

  const selectedTransit: ServiceTransitFareOption = fareResult.selectedOption;
  const effectiveTransitCost =
    fareResult.isModeExplicit || requestedMode === "any"
      ? selectedTransit.totalTransitCost
      : plan.estimatedCost;
  const effectiveDailyTransitCost = Math.round(
    effectiveTransitCost / Math.max(1, request.days)
  );
  const recommendedModeText = hasOrigin
    ? `${selectedTransit.label} (${rawOrigin} <-> ${destinationLabel})`
    : `${selectedTransit.label} (to ${destinationLabel})`;
  const adjustedTransitWindows = plan.transitWindows.map((win) =>
    win.legType === "outbound"
      ? {
          ...win,
          mode: selectedTransit.label,
          departureWindow: selectedTransit.departureWindow,
          arrivalWindow: selectedTransit.arrivalWindow,
          durationMinutes: selectedTransit.durationMinutes,
          totalWindowMinutes: selectedTransit.durationMinutes + win.bufferMinutes,
          notes: selectedTransit.notes ?? win.notes,
        }
      : win.legType === "return"
        ? {
            ...win,
            mode: selectedTransit.label,
            durationMinutes: selectedTransit.durationMinutes,
            totalWindowMinutes: selectedTransit.durationMinutes + win.bufferMinutes,
            notes: selectedTransit.notes ?? win.notes,
          }
        : win
  );

  const baseConfidence =
    plan.originCoordinates !== null
      ? ctx.source === "db"
        ? 0.9
        : 0.85
      : 0.72;

  const llmResult = await callStructuredLlm({
    agentName: "mobility",
    destinationQuery: request.destination,
    schema: MobilityEnrichmentSchema,
    schemaHint:
      '{"recommendedMode"?: string, "routeNotes"?: [{"id": string, "notes": string}], "confidence": 0..1}',
    systemPrompt:
      "You are TripWeaver's Mobility & Routing Agent. Provide concise practical route advisories grounded ONLY in the computed coordinates, distances, and buffers provided. Never invent distances or drop buffers. Return strict JSON only.",
    userPrompt: JSON.stringify({
      request: {
        origin: request.origin,
        destination: ctx.destination.name,
        guests: request.guests,
        days: request.days,
        transportMode: requestedMode,
      },
      distanceFromOriginKm: plan.distanceFromOriginKm,
      recommendedMode: recommendedModeText,
      routes: plan.routes.map((r) => ({
        id: r.id,
        from: r.from,
        to: r.to,
        distanceKm: r.distanceKm,
        totalMinutes: r.totalMinutes,
      })),
    }),
    buildFallback: () => ({
      recommendedMode: recommendedModeText,
      confidence: baseConfidence,
    }),
    runtime,
  });

  const noteMap = new Map(
    (llmResult.data.routeNotes ?? []).map((n) => [n.id, n.notes])
  );
  const enrichedRoutes = plan.routes.map((route, idx) => {
    const note = noteMap.get(route.id);
    const updatedMode = idx === 0 ? selectedTransit.label : route.mode;
    return {
      ...route,
      mode: updatedMode,
      ...(note ? { notes: note } : {}),
    };
  });

  const payload = MobilityPayloadSchema.parse({
    origin: rawOrigin,
    destination: destinationLabel,
    slug: ctx.destination.slug,
    source: ctx.source,
    destinationCoordinates: ctx.destination.coordinates,
    originCoordinates: plan.originCoordinates,
    distanceFromOriginKm: plan.distanceFromOriginKm,
    vehicleCount: plan.vehicleCount,
    recommendedMode: llmResult.data.recommendedMode ?? recommendedModeText,
    requestedMode: fareResult.requestedMode,
    selectedFareMode: selectedTransit.mode,
    transitOptions: fareResult.options,
    transitWindows: adjustedTransitWindows,
    routes: enrichedRoutes,
    dailyCost: effectiveDailyTransitCost,
    estimatedCost: effectiveTransitCost,
    confidence: llmResult.data.confidence,
  });

  const conflicts: Conflict[] = [];
  if (hasOrigin && plan.originCoordinates === null) {
    conflicts.push({
      id: "mobility-origin-coords-unknown",
      agentId: "mobility",
      severity: "info",
      code: "MOBILITY_ORIGIN_COORDS_UNKNOWN",
      message: `Travel time from "${payload.origin}" uses a standard regional estimate.`,
      resolution:
        "Confirm your exact pickup time and route based on your starting address.",
    });
  }

  const outbound = payload.transitWindows[0];
  const isRoadTransfer =
    fareResult.selectedOption.mode === "bus" ||
    fareResult.selectedOption.mode === "car";
  if (hasOrigin && isRoadTransfer && outbound && outbound.durationMinutes > 360) {
    conflicts.push({
      id: "mobility-long-transfer",
      agentId: "mobility",
      severity: "warning",
      code: "MOBILITY_LONG_TRANSFER",
      message: `Single-leg road transfer (${payload.origin} -> ${payload.destination}) is ~${Math.round(outbound.durationMinutes / 60)}h (${payload.distanceFromOriginKm} km) before buffers.`,
      resolution:
        "Start by 06:00, consider overnight train/flight plus local pickup, or add an extra stay night.",
    });
  }

  for (const hubConflict of fareResult.conflicts) {
    conflicts.push(hubConflict);
  }

  if (payload.vehicleCount > 1) {
    conflicts.push({
      id: "mobility-multi-vehicle",
      agentId: "mobility",
      severity: "info",
      code: "MOBILITY_MULTI_VEHICLE_REQUIRED",
      message: `${request.guests} guests require ${payload.vehicleCount} vehicles to keep seating and luggage safe.`,
      resolution: "Coordinate convoy staging 20 minutes prior to departure.",
    });
  }

  if (request.days === 1 && outbound && outbound.totalWindowMinutes * 2 >= 420) {
    conflicts.push({
      id: "mobility-tight-trip",
      agentId: "mobility",
      severity: "warning",
      code: "MOBILITY_TIGHT_TRIP_DURATION",
      message: `Round-trip transit consumes ${outbound.totalWindowMinutes * 2}m on a 1-day trip.`,
      resolution: "Extend to at least 2 days / 1 night for balanced sightseeing.",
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
      version: MOBILITY_AGENT_VERSION,
      mode: llmResult.mode,
    },
  ];

  return {
    agentId: "mobility",
    status: hasWarning ? "conflict" : "success",
    constraintsApplied: [
      `origin:${payload.origin || "unspecified"}`,
      `destination:${ctx.destination.slug}`,
      `guests:${request.guests}`,
      `vehicles:${payload.vehicleCount}`,
      `transportMode:${fareResult.requestedMode}`,
      ...(payload.distanceFromOriginKm !== null
        ? [`distance-km:${payload.distanceFromOriginKm}`]
        : []),
    ],
    payload,
    conflicts,
    provenance,
  };
}
