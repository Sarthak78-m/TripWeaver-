import { normalizeText, toSlug } from "../../data/destinationRepo";
import type { Coordinates, DestinationSpot } from "../../data/types";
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
  pune: { lat: 18.5204, lng: 73.8567 },
  nagpur: { lat: 21.1458, lng: 79.0882 },
  kolhapur: { lat: 16.705, lng: 74.2433 },
  ratnagiri: { lat: 16.9902, lng: 73.312 },
  kudal: { lat: 16.0114, lng: 73.6881 },
  sawantwadi: { lat: 15.9052, lng: 73.8185 },
  malvan: { lat: 16.0604, lng: 73.4664 },
  goa: { lat: 15.4909, lng: 73.8278 },
  panaji: { lat: 15.4909, lng: 73.8278 },
  bengaluru: { lat: 12.9716, lng: 77.5946 },
  bangalore: { lat: 12.9716, lng: 77.5946 },
  hyderabad: { lat: 17.385, lng: 78.4867 },
  chennai: { lat: 13.0827, lng: 80.2707 },
  delhi: { lat: 28.6139, lng: 77.209 },
  ahmedabad: { lat: 23.0225, lng: 72.5714 },
  kolkata: { lat: 22.5726, lng: 88.3639 },
  tarkarli: { lat: 16.0389, lng: 73.4673 },
};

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

function lookupOriginCoordinates(origin: string): Coordinates | null {
  const norm = normalizeText(origin);
  if (!norm) return null;
  if (KNOWN_CITY_COORDS[norm]) return KNOWN_CITY_COORDS[norm];
  for (const [key, coords] of Object.entries(KNOWN_CITY_COORDS)) {
    if (norm.includes(key)) return coords;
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
  request: TripRequest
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
  const originLabel = request.origin.trim() || "Origin City";
  const originCoords = lookupOriginCoordinates(originLabel);
  const vehicleSpec = selectVehicleSpec(Math.max(1, request.guests));

  const distanceFromOriginKm = originCoords
    ? Number(
        (
          haversineKm(originCoords, destination.coordinates) *
          ROAD_DISTANCE_FACTOR
        ).toFixed(1)
      )
    : null;

  const outboundDurationMin =
    distanceFromOriginKm !== null
      ? Math.max(
          30,
          Math.round((distanceFromOriginKm / HIGHWAY_SPEED_KMH) * 60)
        )
      : 180;
  const outboundBufferMin =
    outboundDurationMin >= 360 ? 60 : outboundDurationMin >= 180 ? 45 : 30;
  const outboundTotalMin = outboundDurationMin + outboundBufferMin;

  const outboundStart = 6 * 60 + 30; // 06:30
  const outboundArrival = outboundStart + outboundTotalMin;

  const returnStart = 11 * 60; // 11:00 after standard check-out
  const returnArrival = returnStart + outboundTotalMin;

  const recommendedMode = `${vehicleSpec.modeLabel} (${originLabel} <-> ${destination.name})`;

  const transitWindows: TransitWindow[] = [
    {
      id: "outbound-transfer",
      legType: "outbound",
      label: `Outbound: ${originLabel} to ${destination.name}`,
      departureWindow: `${formatClock(outboundStart)} - ${formatClock(outboundStart + 30)}`,
      arrivalWindow: `${formatClock(outboundArrival)} - ${formatClock(outboundArrival + 30)}`,
      mode: vehicleSpec.modeLabel,
      distanceKm: distanceFromOriginKm,
      durationMinutes: outboundDurationMin,
      bufferMinutes: outboundBufferMin,
      totalWindowMinutes: outboundTotalMin,
      notes:
        distanceFromOriginKm === null
          ? "Estimated default 3h window because origin coordinates were unavailable."
          : `Includes ${outboundBufferMin}m highway rest, toll, and luggage buffer.`,
    },
    {
      id: "local-loop",
      legType: "local",
      label: `Local Sightseeing Loop (${destination.name})`,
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
      label: `Return: ${destination.name} to ${originLabel}`,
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
      to: destination.name,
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
          : "Direct intercity road transfer with realistic rest buffer.",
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
  const ctx = await resolveDestinationContext(request.destination);
  const plan = buildMobilityPlan(ctx, request);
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
      },
      distanceFromOriginKm: plan.distanceFromOriginKm,
      recommendedMode: plan.recommendedMode,
      routes: plan.routes.map((r) => ({
        id: r.id,
        from: r.from,
        to: r.to,
        distanceKm: r.distanceKm,
        totalMinutes: r.totalMinutes,
      })),
    }),
    buildFallback: () => ({
      recommendedMode: plan.recommendedMode,
      confidence: baseConfidence,
    }),
    runtime,
  });

  const noteMap = new Map(
    (llmResult.data.routeNotes ?? []).map((n) => [n.id, n.notes])
  );
  const enrichedRoutes = plan.routes.map((route) => {
    const note = noteMap.get(route.id);
    return note ? { ...route, notes: note } : route;
  });

  const payload = MobilityPayloadSchema.parse({
    origin: request.origin.trim() || "Origin City",
    destination: ctx.destination.name,
    slug: ctx.destination.slug,
    source: ctx.source,
    destinationCoordinates: ctx.destination.coordinates,
    originCoordinates: plan.originCoordinates,
    distanceFromOriginKm: plan.distanceFromOriginKm,
    vehicleCount: plan.vehicleCount,
    recommendedMode: llmResult.data.recommendedMode ?? plan.recommendedMode,
    transitWindows: plan.transitWindows,
    routes: enrichedRoutes,
    dailyCost: plan.dailyCost,
    estimatedCost: plan.estimatedCost,
    confidence: llmResult.data.confidence,
  });

  const conflicts: Conflict[] = [];
  if (plan.originCoordinates === null) {
    conflicts.push({
      id: "mobility-origin-coords-unknown",
      agentId: "mobility",
      severity: "info",
      code: "MOBILITY_ORIGIN_COORDS_UNKNOWN",
      message: `Coordinates for origin "${payload.origin}" were not in the lookup table; using conservative 180m + 45m buffer estimate.`,
      resolution:
        "Supply a major hub city or confirm exact departure time manually.",
    });
  }

  const outbound = payload.transitWindows[0];
  if (outbound && outbound.durationMinutes > 360) {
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
      `origin:${payload.origin}`,
      `destination:${ctx.destination.slug}`,
      `guests:${request.guests}`,
      `vehicles:${payload.vehicleCount}`,
      ...(payload.distanceFromOriginKm !== null
        ? [`distance-km:${payload.distanceFromOriginKm}`]
        : []),
    ],
    payload,
    conflicts,
    provenance,
  };
}
