import type { Coordinates } from "../../data/types";

export interface RouteWaypoint {
  name: string;
  coordinates?: Coordinates;
}

export interface RouteComputationInput {
  originName: string;
  originCoords: Coordinates | null;
  destinationName: string;
  destinationCoords: Coordinates;
  stops?: RouteWaypoint[];
  signal?: AbortSignal;
}

export interface RouteComputationResult {
  distanceKm: number | null;
  durationMinutes: number;
  stops: RouteWaypoint[];
  degraded: boolean;
  encodedPolyline?: string;
}

interface RouteCacheEntry {
  expiresAt: number;
  value: RouteComputationResult;
}

const ROUTES_API_URL =
  "https://routes.googleapis.com/directions/v2:computeRoutes";
const ROUTES_FIELD_MASK =
  "routes.duration,routes.distanceMeters,routes.legs.duration,routes.legs.distanceMeters,routes.polyline.encodedPolyline";
const ROUTES_TIMEOUT_MS = 2500;
const ROUTE_CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_ROUTE_CACHE_ENTRIES = 100;
const ROAD_DISTANCE_FACTOR = 1.28;
const HIGHWAY_SPEED_KMH = 52;

const routeCache = new Map<string, RouteCacheEntry>();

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

function parseGoogleDurationMinutes(durationStr: unknown): number | null {
  if (typeof durationStr !== "string") return null;
  const match = durationStr.trim().match(/^(\d+(?:\.\d+)?)s$/i);
  if (!match) return null;
  const seconds = Number.parseFloat(match[1]);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return Math.max(10, Math.round(seconds / 60));
}

function buildDeterministicFallback(
  input: RouteComputationInput
): RouteComputationResult {
  const distanceKm = input.originCoords
    ? Number(
        (
          haversineKm(input.originCoords, input.destinationCoords) *
          ROAD_DISTANCE_FACTOR
        ).toFixed(1)
      )
    : null;

  const durationMinutes =
    distanceKm !== null
      ? Math.max(30, Math.round((distanceKm / HIGHWAY_SPEED_KMH) * 60))
      : 180;

  return {
    distanceKm,
    durationMinutes,
    stops: input.stops ?? [],
    degraded: true,
  };
}

function toWaypointPayload(
  name: string,
  coords?: Coordinates | null
): Record<string, unknown> {
  if (coords) {
    return {
      location: {
        latLng: {
          latitude: coords.lat,
          longitude: coords.lng,
        },
      },
    };
  }
  return { address: name };
}

export async function computeRouteSummary(
  input: RouteComputationInput
): Promise<RouteComputationResult> {
  const apiKey =
    process.env.GOOGLE_MAPS_API_KEY?.trim() ||
    process.env.GOOGLE_ROUTES_API_KEY?.trim() ||
    "";

  const cleanOrigin = input.originName.trim();
  const canQueryLive =
    Boolean(apiKey) &&
    (Boolean(input.originCoords) ||
      (Boolean(cleanOrigin) && cleanOrigin.toLowerCase() !== "origin city"));

  if (!canQueryLive) {
    return buildDeterministicFallback(input);
  }

  const cacheKey = `${cleanOrigin.toLowerCase()}|${input.destinationName.toLowerCase()}|${input.destinationCoords.lat.toFixed(2)},${input.destinationCoords.lng.toFixed(2)}`;
  const now = Date.now();
  const cached = routeCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ROUTES_TIMEOUT_MS);
  const onAbort = () => controller.abort();
  if (input.signal) {
    if (input.signal.aborted) controller.abort();
    else input.signal.addEventListener("abort", onAbort, { once: true });
  }

  try {
    const intermediates = (input.stops ?? [])
      .slice(0, 4)
      .filter((s) => Boolean(s.coordinates) || Boolean(s.name.trim()))
      .map((s) => toWaypointPayload(s.name, s.coordinates));

    const res = await fetch(ROUTES_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": apiKey,
        "X-Goog-FieldMask": ROUTES_FIELD_MASK,
      },
      body: JSON.stringify({
        origin: toWaypointPayload(cleanOrigin || "Solapur", input.originCoords),
        destination: toWaypointPayload(
          input.destinationName,
          input.destinationCoords
        ),
        ...(intermediates.length > 0 ? { intermediates } : {}),
        travelMode: "DRIVE",
        routingPreference: "TRAFFIC_AWARE",
        units: "METRIC",
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      throw new Error(`Routes HTTP ${res.status}`);
    }

    const body = (await res.json()) as {
      routes?: Array<{
        distanceMeters?: number;
        duration?: string;
        polyline?: { encodedPolyline?: string };
      }>;
    };

    const primary = body.routes?.[0];
    const durationMinutes = parseGoogleDurationMinutes(primary?.duration);
    const distanceKm =
      typeof primary?.distanceMeters === "number" &&
      Number.isFinite(primary.distanceMeters) &&
      primary.distanceMeters > 0
        ? Number((primary.distanceMeters / 1000).toFixed(1))
        : null;

    if (durationMinutes === null || distanceKm === null) {
      throw new Error("Incomplete route response");
    }

    const result: RouteComputationResult = {
      distanceKm,
      durationMinutes,
      stops: input.stops ?? [],
      degraded: false,
      ...(primary?.polyline?.encodedPolyline
        ? { encodedPolyline: primary.polyline.encodedPolyline }
        : {}),
    };

    if (routeCache.size >= MAX_ROUTE_CACHE_ENTRIES) {
      const oldestKey = routeCache.keys().next().value;
      if (oldestKey !== undefined) routeCache.delete(oldestKey);
    }
    routeCache.set(cacheKey, {
      expiresAt: now + ROUTE_CACHE_TTL_MS,
      value: result,
    });

    return result;
  } catch {
    return buildDeterministicFallback(input);
  } finally {
    clearTimeout(timer);
    if (input.signal) {
      input.signal.removeEventListener("abort", onAbort);
    }
  }
}
