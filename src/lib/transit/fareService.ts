import { normalizeText } from "../../data/destinationRepo";
import type {
  BudgetTierId,
  Conflict,
  TransitFareOption,
  TransitModeCategory,
  TransportModePreference,
} from "../types";

interface CorridorHubInfo {
  hasDirectRail: boolean;
  railStation: string;
  railTransferKm: number;
  hasDirectAirport: boolean;
  airportName: string;
  airportTransferKm: number;
}

const DESTINATION_HUBS: Record<string, CorridorHubInfo> = {
  tarkarli: {
    hasDirectRail: false,
    railStation: "Kudal Railway Station",
    railTransferKm: 32,
    hasDirectAirport: false,
    airportName: "Sindhudurg Chipi / Goa Mopa Airport",
    airportTransferKm: 28,
  },
  malvan: {
    hasDirectRail: false,
    railStation: "Kudal Railway Station",
    railTransferKm: 28,
    hasDirectAirport: false,
    airportName: "Sindhudurg Chipi Airport",
    airportTransferKm: 24,
  },
  ganpatipule: {
    hasDirectRail: false,
    railStation: "Ratnagiri Railway Station",
    railTransferKm: 26,
    hasDirectAirport: false,
    airportName: "Kolhapur / Goa Mopa Airport",
    airportTransferKm: 135,
  },
  alibaug: {
    hasDirectRail: false,
    railStation: "Pen Railway Station",
    railTransferKm: 28,
    hasDirectAirport: false,
    airportName: "Mumbai CSMIA Airport (via ferry/road)",
    airportTransferKm: 98,
  },
  rishikesh: {
    hasDirectRail: true,
    railStation: "Yog Nagari Rishikesh / Haridwar Junction",
    railTransferKm: 6,
    hasDirectAirport: false,
    airportName: "Dehradun Jolly Grant Airport",
    airportTransferKm: 22,
  },
  manali: {
    hasDirectRail: false,
    railStation: "Jogindernagar / Chandigarh Railway Station",
    railTransferKm: 145,
    hasDirectAirport: false,
    airportName: "Kullu–Manali Bhuntar Airport",
    airportTransferKm: 50,
  },
  coorg: {
    hasDirectRail: false,
    railStation: "Mysuru Junction",
    railTransferKm: 108,
    hasDirectAirport: false,
    airportName: "Kannur / Mysuru Airport",
    airportTransferKm: 92,
  },
  ooty: {
    hasDirectRail: true,
    railStation: "Udhagamandalam / Mettupalayam Railway Station",
    railTransferKm: 4,
    hasDirectAirport: false,
    airportName: "Coimbatore International Airport",
    airportTransferKm: 88,
  },
  ladakh: {
    hasDirectRail: false,
    railStation: "Jammu Tawi / Udhampur Railway Station",
    railTransferKm: 690,
    hasDirectAirport: true,
    airportName: "Kushok Bakula Rimpochee Airport (Leh)",
    airportTransferKm: 6,
  },
  kutch: {
    hasDirectRail: true,
    railStation: "Bhuj Railway Station",
    railTransferKm: 12,
    hasDirectAirport: true,
    airportName: "Bhuj Airport",
    airportTransferKm: 14,
  },
  goa: {
    hasDirectRail: true,
    railStation: "Madgaon / Thivim Railway Station",
    railTransferKm: 10,
    hasDirectAirport: true,
    airportName: "Goa Dabolim / Manohar International Airport",
    airportTransferKm: 22,
  },
};

interface CachedTransitResult {
  expiresAt: number;
  options: TransitFareOption[];
}

const FARE_CACHE_TTL_MS = 10 * 60 * 1000;
const FARE_CACHE_MAX_ENTRIES = 128;
const fareCache = new Map<string, CachedTransitResult>();

export function normalizeRequestedTransportMode(
  raw?: string | null
): TransportModePreference {
  const value = raw?.trim().toLowerCase();
  if (
    value === "bus" ||
    value === "travels" ||
    value === "train" ||
    value === "flight" ||
    value === "car"
  ) {
    return value;
  }
  return "any";
}

export function normalizeBudgetTier(
  raw?: string | null
): BudgetTierId | undefined {
  const value = raw?.trim().toLowerCase();
  if (value === "budget" || value === "comfort" || value === "premium") {
    return value;
  }
  return undefined;
}

export function detectTransportModeFromText(
  text: string
): TransportModePreference | undefined {
  const lower = text.toLowerCase();
  if (/\b(?:flight|flights|air|airplane|aeroplane|fly)\b/.test(lower)) {
    return "flight";
  }
  if (/\b(?:train|trains|rail|railway|vande\s+bharat|express)\b/.test(lower)) {
    return "train";
  }
  if (/\b(?:private\s+travels|travels|sleeper\s+bus|volvo)\b/.test(lower)) {
    return "travels";
  }
  if (/\b(?:bus|buses|coach)\b/.test(lower)) {
    return "bus";
  }
  if (/\b(?:self[\s-]?drive|private\s+car|cab|taxi|sedan|suv|innova)\b/.test(lower)) {
    return "car";
  }
  return undefined;
}

export function detectBudgetTierFromText(
  text: string
): BudgetTierId | undefined {
  const lower = text.toLowerCase();
  if (/\b(?:luxury|premium|deluxe|upscale)\b/.test(lower)) {
    return "premium";
  }
  if (/\b(?:comfort|balanced|mid[\s-]?range)\b/.test(lower)) {
    return "comfort";
  }
  if (/\b(?:economical|value\s+tier|budget[\s-]?friendly|budget\s+tier|shoestring|cheap(?:est)?)\b/.test(lower)) {
    return "budget";
  }
  return undefined;
}

function toCategory(pref: TransportModePreference): TransitModeCategory | null {
  switch (pref) {
    case "bus":
    case "travels":
      return "bus";
    case "train":
      return "train";
    case "flight":
      return "flight";
    case "car":
      return "car";
    default:
      return null;
  }
}

function formatClockWindow(minutesFromMidnight: number, windowMinutes = 30): string {
  const formatOne = (total: number) => {
    const clamped = ((Math.round(total) % 1440) + 1440) % 1440;
    const h = Math.floor(clamped / 60);
    const m = clamped % 60;
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  };
  return `${formatOne(minutesFromMidnight)} - ${formatOne(minutesFromMidnight + windowMinutes)}`;
}

function resolveHubInfo(destination: string): CorridorHubInfo {
  const norm = normalizeText(destination);
  for (const [slug, info] of Object.entries(DESTINATION_HUBS)) {
    if (norm.includes(slug)) return info;
  }
  return {
    hasDirectRail: true,
    railStation: `${destination} Railway Junction`,
    railTransferKm: 8,
    hasDirectAirport: false,
    airportName: `Nearest Regional Airport to ${destination}`,
    airportTransferKm: 65,
  };
}

function buildBusOption(
  origin: string,
  destination: string,
  distanceKm: number,
  driveMinutes: number,
  guests: number,
  days: number,
  preferPrivateTravels: boolean
): TransitFareOption {
  const durationMinutes = Math.max(90, Math.round(driveMinutes * 1.12));
  const farePerGuestOneWay = Math.max(550, Math.round(380 + distanceKm * 2.15));
  const farePerGuestRoundTrip = farePerGuestOneWay * 2;
  const totalGroupRoundTrip = farePerGuestRoundTrip * guests;
  const localTransferAllowance = Math.max(1800, days * (guests > 4 ? 1200 : 900));
  const totalTransitCost = totalGroupRoundTrip + localTransferAllowance;

  return {
    mode: "bus",
    label: preferPrivateTravels ? "Private Travels / AC Sleeper" : "Bus / Private Travels",
    operatorOrService: origin
      ? `${origin}–${destination} AC Sleeper Travels`
      : `AC Sleeper / Intercity Travels to ${destination}`,
    serviceClass: "2+1 AC Sleeper / Semi-Sleeper",
    directAvailable: true,
    departureWindow: "21:30 - 22:00",
    arrivalWindow: formatClockWindow(21 * 60 + 30 + durationMinutes),
    durationMinutes,
    farePerGuestOneWay,
    farePerGuestRoundTrip,
    totalGroupRoundTrip,
    localTransferAllowance,
    totalTransitCost,
    currency: "INR",
    notes: "Overnight highway coach with local auto/cab allowance on arrival.",
  };
}

function buildTrainOption(
  origin: string,
  destination: string,
  distanceKm: number,
  guests: number,
  days: number,
  hub: CorridorHubInfo
): TransitFareOption {
  const railDurationMinutes = Math.max(
    110,
    Math.round((distanceKm / 58) * 60) + (hub.hasDirectRail ? 15 : 45)
  );
  const farePerGuestOneWay = Math.max(480, Math.round(320 + distanceKm * 1.75));
  const farePerGuestRoundTrip = farePerGuestOneWay * 2;
  const totalGroupRoundTrip = farePerGuestRoundTrip * guests;
  const hubPickupBothWays = hub.hasDirectRail
    ? 600
    : Math.max(1400, Math.round(hub.railTransferKm * 45) * 2);
  const localTransferAllowance =
    hubPickupBothWays + Math.max(1600, days * (guests > 4 ? 1100 : 850));
  const totalTransitCost = totalGroupRoundTrip + localTransferAllowance;

  return {
    mode: "train",
    label: "Train (3A / Chair Car)",
    operatorOrService: origin
      ? `${origin} → ${hub.railStation}`
      : `Express Rail → ${hub.railStation}`,
    serviceClass: distanceKm > 320 ? "AC 3-Tier (3A)" : "AC Chair Car / Express",
    directAvailable: hub.hasDirectRail,
    ...(!hub.hasDirectRail
      ? {
          nearestHub: hub.railStation,
          hubTransferNote: `${hub.railStation} (~${hub.railTransferKm} km from ${destination}) with pre-arranged station pickup.`,
        }
      : {}),
    departureWindow: "06:15 - 06:45",
    arrivalWindow: formatClockWindow(6 * 60 + 15 + railDurationMinutes),
    durationMinutes: railDurationMinutes,
    farePerGuestOneWay,
    farePerGuestRoundTrip,
    totalGroupRoundTrip,
    localTransferAllowance,
    totalTransitCost,
    currency: "INR",
    notes: hub.hasDirectRail
      ? "Direct rail connectivity with local transfer allowance."
      : `Nearest railhead: ${hub.railStation} (~${hub.railTransferKm} km transfer included).`,
  };
}

function buildFlightOption(
  origin: string,
  destination: string,
  distanceKm: number,
  guests: number,
  days: number,
  hub: CorridorHubInfo
): TransitFareOption {
  const flightAirMin = Math.max(55, Math.round((distanceKm / 550) * 60) + 25);
  const airportOverheadMin = 110 + Math.round((hub.airportTransferKm / 40) * 60);
  const durationMinutes = flightAirMin + airportOverheadMin;
  const farePerGuestOneWay = Math.max(
    3600,
    Math.min(12500, Math.round(3100 + distanceKm * 4.1))
  );
  const farePerGuestRoundTrip = farePerGuestOneWay * 2;
  const totalGroupRoundTrip = farePerGuestRoundTrip * guests;
  const airportCabBothWays = Math.max(
    1800,
    Math.round(hub.airportTransferKm * 48) * 2
  );
  const localTransferAllowance =
    airportCabBothWays + Math.max(2200, days * (guests > 4 ? 1400 : 1000));
  const totalTransitCost = totalGroupRoundTrip + localTransferAllowance;

  return {
    mode: "flight",
    label: "Flight + Hub Transfer",
    operatorOrService: origin
      ? `${origin} Airport → ${hub.airportName}`
      : `Flight → ${hub.airportName}`,
    serviceClass: "Economy Cabin + Private Airport Cab",
    directAvailable: hub.hasDirectAirport,
    ...(!hub.hasDirectAirport
      ? {
          nearestHub: hub.airportName,
          hubTransferNote: `Nearest airport: ${hub.airportName} (~${hub.airportTransferKm} km road transfer to ${destination}).`,
        }
      : {}),
    departureWindow: "08:00 - 08:45",
    arrivalWindow: formatClockWindow(8 * 60 + durationMinutes),
    durationMinutes,
    farePerGuestOneWay,
    farePerGuestRoundTrip,
    totalGroupRoundTrip,
    localTransferAllowance,
    totalTransitCost,
    currency: "INR",
    notes: hub.hasDirectAirport
      ? "Direct air arrival plus private local transfer."
      : `Nearest airport: ${hub.airportName} (~${hub.airportTransferKm} km transfer included).`,
  };
}

function buildCarOption(
  origin: string,
  destination: string,
  distanceKm: number,
  driveMinutes: number,
  guests: number,
  days: number
): TransitFareOption {
  const vehicles = guests <= 7 ? 1 : Math.ceil(guests / 6);
  const dailyPerVehicle = guests <= 4 ? 2500 : 3600;
  const surcharge =
    distanceKm > 250 ? Math.round((distanceKm - 250) * 6) : 0;
  const totalTransitCost =
    dailyPerVehicle * vehicles * Math.max(1, days) + surcharge;
  const farePerGuestRoundTrip = Math.round(totalTransitCost / Math.max(1, guests));

  return {
    mode: "car",
    label: guests <= 4 ? "Private AC Sedan" : `${vehicles}x 7-Seater MPV / SUV`,
    operatorOrService: origin
      ? `${origin} ↔ ${destination} Chauffeur Cab`
      : `${destination} Chauffeur Cab`,
    serviceClass: guests <= 4 ? "AC Sedan" : "7-Seater MPV / SUV",
    directAvailable: true,
    departureWindow: "06:30 - 07:00",
    arrivalWindow: formatClockWindow(6 * 60 + 30 + driveMinutes),
    durationMinutes: driveMinutes,
    farePerGuestOneWay: Math.round(farePerGuestRoundTrip / 2),
    farePerGuestRoundTrip,
    totalGroupRoundTrip: totalTransitCost,
    localTransferAllowance: 0,
    totalTransitCost,
    currency: "INR",
    notes: "Door-to-door private cab with highway tolls and local sightseeing included.",
  };
}

async function tryLiveTransitEndpoint(params: {
  origin: string;
  destination: string;
  guests: number;
  days: number;
  categories: TransitModeCategory[];
  signal?: AbortSignal;
}): Promise<TransitFareOption[] | null> {
  const endpoint = process.env.TRANSIT_FARE_API_URL?.trim();
  const apiKey = process.env.TRANSIT_FARE_API_KEY?.trim();
  if (!endpoint || !apiKey) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  const onAbort = () => controller.abort();
  if (params.signal) {
    if (params.signal.aborted) controller.abort();
    else params.signal.addEventListener("abort", onAbort, { once: true });
  }

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        origin: params.origin,
        destination: params.destination,
        guests: params.guests,
        days: params.days,
        modes: params.categories,
      }),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { options?: TransitFareOption[] };
    if (!Array.isArray(data.options) || data.options.length === 0) return null;
    return data.options.filter((opt) => params.categories.includes(opt.mode));
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    if (params.signal) params.signal.removeEventListener("abort", onAbort);
  }
}

export async function fetchLiveMultiModeTransit(input: {
  origin: string;
  destination: string;
  distanceKm: number | null;
  driveMinutes: number;
  guests: number;
  days: number;
  requestedMode?: TransportModePreference;
  signal?: AbortSignal;
}): Promise<{
  requestedMode: TransportModePreference;
  isModeExplicit: boolean;
  options: TransitFareOption[];
  selectedOption: TransitFareOption;
  conflicts: Conflict[];
}> {
  const requestedMode = normalizeRequestedTransportMode(input.requestedMode);
  const explicitCategory = toCategory(requestedMode);
  const isModeExplicit = explicitCategory !== null;

  const categories: TransitModeCategory[] = explicitCategory
    ? [explicitCategory]
    : ["bus", "train", "flight"];

  const safeDistance = Math.max(60, Math.round(input.distanceKm ?? 360));
  const safeDriveMinutes = Math.max(90, Math.round(input.driveMinutes || 225));
  const safeGuests = Math.max(1, Math.round(input.guests));
  const safeDays = Math.max(1, Math.round(input.days));

  const cacheKey = `${normalizeText(input.origin)}|${normalizeText(input.destination)}|${requestedMode}|${safeGuests}|${safeDays}|${safeDistance}`;
  const cached = fareCache.get(cacheKey);
  let options: TransitFareOption[] | undefined;

  if (cached && cached.expiresAt > Date.now()) {
    options = cached.options;
  } else {
    const liveOptions = await tryLiveTransitEndpoint({
      origin: input.origin,
      destination: input.destination,
      guests: safeGuests,
      days: safeDays,
      categories,
      signal: input.signal,
    });

    if (liveOptions && liveOptions.length > 0) {
      options = liveOptions;
    } else {
      const hub = resolveHubInfo(input.destination);
      const preferTravels = requestedMode === "travels";
      options = categories.map((cat) => {
        switch (cat) {
          case "bus":
            return buildBusOption(
              input.origin,
              input.destination,
              safeDistance,
              safeDriveMinutes,
              safeGuests,
              safeDays,
              preferTravels
            );
          case "train":
            return buildTrainOption(
              input.origin,
              input.destination,
              safeDistance,
              safeGuests,
              safeDays,
              hub
            );
          case "flight":
            return buildFlightOption(
              input.origin,
              input.destination,
              safeDistance,
              safeGuests,
              safeDays,
              hub
            );
          case "car":
            return buildCarOption(
              input.origin,
              input.destination,
              safeDistance,
              safeDriveMinutes,
              safeGuests,
              safeDays
            );
        }
      });
    }

    if (fareCache.size >= FARE_CACHE_MAX_ENTRIES) {
      const oldestKey = fareCache.keys().next().value;
      if (oldestKey !== undefined) fareCache.delete(oldestKey);
    }
    fareCache.set(cacheKey, {
      expiresAt: Date.now() + FARE_CACHE_TTL_MS,
      options,
    });
  }

  // Pick balanced default when mode is unspecified: prefer Train when practical/direct, else Bus.
  const selectedOption =
    (explicitCategory
      ? options.find((opt) => opt.mode === explicitCategory)
      : options.find((opt) => opt.mode === "train") ??
        options.find((opt) => opt.mode === "bus")) ?? options[0];

  const conflicts: Conflict[] = [];
  if (explicitCategory && selectedOption && !selectedOption.directAvailable) {
    conflicts.push({
      id: `mobility-hub-transfer-${explicitCategory}`,
      agentId: "mobility",
      severity: "info",
      code: "MOBILITY_HUB_TRANSFER_REQUIRED",
      message: `${input.destination} does not have a direct ${
        explicitCategory === "flight" ? "commercial airport" : "railway station"
      } in town; ${selectedOption.hubTransferNote ?? `nearest hub is ${selectedOption.nearestHub ?? "regional hub"}.`}`,
      resolution: `Arrive at ${selectedOption.nearestHub ?? "the nearest transit hub"} and continue via pre-booked local cab.`,
    });
  }

  return {
    requestedMode,
    isModeExplicit,
    options,
    selectedOption,
    conflicts,
  };
}
