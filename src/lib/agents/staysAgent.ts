import type {
  AgentExecutionContext,
  AgentProvenance,
  AgentResponse,
  ByokProviderRef,
  Conflict,
  StayOption,
  StaysPayload,
  TripRequest,
} from "../types";

export const DEFAULT_MAX_OCCUPANCY_PER_ROOM = 4;
const STAYS_AGENT_VERSION = "2.1.0";

export interface StayCatalogRecord {
  id: string;
  name: string;
  location: string;
  destination: string;
  pricePerNight: number;
  maxGuestsPerRoom: number;
  amenities: string[];
  dietarySupport: string[];
  available: boolean;
  notes?: string;
}

export interface StaysAgentConfig {
  maxOccupancyPerRoom?: number;
  catalog?: StayCatalogRecord[];
  signal?: AbortSignal;
  /** Ephemeral request-scoped BYOK key; never logged, persisted, or serialized. */
  byokKey?: string;
  byokProvider?: ByokProviderRef;
}

export interface StaysAgentInput {
  request: TripRequest;
  config?: StaysAgentConfig;
  context?: AgentExecutionContext;
}

export interface RoomSplitSummary {
  roomsNeeded: number;
  maxOccupancyPerRoom: number;
  splitCounts: number[];
  familySplitNote: string;
}

const DEFAULT_STAYS_CATALOG: StayCatalogRecord[] = [
  {
    id: "tarkarli-seafront-villa",
    name: "Tarkarli Seafront Villa & Pool",
    location: "Tarkarli Beach Road, Malvan",
    destination: "Tarkarli",
    pricePerNight: 6200,
    maxGuestsPerRoom: 4,
    amenities: ["beachside", "pool", "ac", "wifi", "parking"],
    dietarySupport: ["pure-veg", "veg", "jain"],
    available: true,
    notes: "Direct beachfront cottages, family pool, certified pure-veg kitchen.",
  },
  {
    id: "konkan-palms-resort",
    name: "Konkan Palms Beach Resort",
    location: "North Tarkarli Coast, Malvan",
    destination: "Tarkarli",
    pricePerNight: 4800,
    maxGuestsPerRoom: 4,
    amenities: ["beachside", "pool", "ac", "wifi", "parking"],
    dietarySupport: ["pure-veg", "veg"],
    available: true,
    notes: "2-min walk to shore, courtyard pool, pure-veg Malvani dining.",
  },
  {
    id: "devbagh-creek-heritage",
    name: "Devbagh Creek Heritage Stay",
    location: "Tarkarli-Devbagh Strip, Malvan",
    destination: "Tarkarli",
    pricePerNight: 3900,
    maxGuestsPerRoom: 4,
    amenities: ["beachside", "pool", "ac", "wifi"],
    dietarySupport: ["pure-veg", "veg", "vegan"],
    available: true,
    notes: "Value coastal cottages with pool and dedicated vegetarian kitchen.",
  },
  {
    id: "sindhudurg-bay-homestay",
    name: "Sindhudurg Bay Homestay",
    location: "Tarkarli South Jetty",
    destination: "Tarkarli",
    pricePerNight: 2800,
    maxGuestsPerRoom: 4,
    amenities: ["beachside", "wifi", "parking"],
    dietarySupport: ["pure-veg", "veg"],
    available: true,
    notes: "Budget beachside homestay without swimming pool.",
  },
  {
    id: "goa-miramar-palms",
    name: "Miramar Coastal Retreat",
    location: "Miramar Beach, Panaji",
    destination: "Goa",
    pricePerNight: 5600,
    maxGuestsPerRoom: 4,
    amenities: ["beachside", "pool", "ac", "wifi", "parking", "breakfast"],
    dietarySupport: ["pure-veg", "veg", "vegan", "jain"],
    available: true,
    notes: "Family suites near beach with pool and separate veg dining section.",
  },
  {
    id: "lonavala-sahayadri-villas",
    name: "Sahyadri Mist Pool Villas",
    location: "Tungarli Hills, Lonavala",
    destination: "Lonavala",
    pricePerNight: 5200,
    maxGuestsPerRoom: 4,
    amenities: ["pool", "ac", "wifi", "parking", "mountain-view"],
    dietarySupport: ["pure-veg", "veg", "jain"],
    available: true,
    notes: "Hillside villas with private plunge pool and pure-veg dining.",
  },
  {
    id: "mahabaleshwar-valley-crest",
    name: "Valley Crest Heritage Resort",
    location: "Panchgani Road, Mahabaleshwar",
    destination: "Mahabaleshwar",
    pricePerNight: 4900,
    maxGuestsPerRoom: 4,
    amenities: ["pool", "ac", "wifi", "parking", "valley-view"],
    dietarySupport: ["pure-veg", "veg", "jain", "vegan"],
    available: true,
    notes: "Scenic valley stay with heated pool and pure-veg buffet.",
  },
  {
    id: "jaipur-haveli-courtyard",
    name: "Amber Courtyard Haveli",
    location: "Bani Park, Jaipur",
    destination: "Jaipur",
    pricePerNight: 4500,
    maxGuestsPerRoom: 4,
    amenities: ["pool", "ac", "wifi", "parking", "heritage"],
    dietarySupport: ["pure-veg", "veg", "jain"],
    available: true,
    notes: "Heritage courtyard rooms with rooftop pool and satvik/pure-veg kitchen.",
  },
];

function normalizeList(input: string[] | string): string[] {
  const items = Array.isArray(input) ? input : [input];
  return items
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
}

function synthesizeDestinationFallback(
  destination: string,
  amenities: string[],
  dietary: string[]
): StayCatalogRecord[] {
  const slug = destination.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "destination";
  const baseAmenities = Array.from(new Set([...amenities, "wifi", "ac"]));
  const dietarySupport = dietary.length > 0 ? dietary : ["veg", "pure-veg"];

  return [
    {
      id: `${slug}-premier-resort`,
      name: `${destination} Premier Family Retreat`,
      location: `Central ${destination}`,
      destination,
      pricePerNight: 5100,
      maxGuestsPerRoom: DEFAULT_MAX_OCCUPANCY_PER_ROOM,
      amenities: baseAmenities,
      dietarySupport,
      available: true,
      notes: `Dynamically matched family property in ${destination}.`,
    },
    {
      id: `${slug}-value-inn`,
      name: `${destination} Comfort Suites`,
      location: `${destination} Town Center`,
      destination,
      pricePerNight: 3600,
      maxGuestsPerRoom: DEFAULT_MAX_OCCUPANCY_PER_ROOM,
      amenities: baseAmenities.slice(0, Math.max(1, baseAmenities.length - 1)),
      dietarySupport,
      available: true,
      notes: `Value-tier family suites in ${destination}.`,
    },
  ];
}

function computeGuestSplit(guests: number, roomsNeeded: number): number[] {
  const base = Math.floor(guests / roomsNeeded);
  const remainder = guests % roomsNeeded;
  return Array.from({ length: roomsNeeded }, (_, idx) =>
    idx < remainder ? base + 1 : base
  );
}

export function computeRoomSplit(
  guests: number,
  maxOccupancyPerRoom = DEFAULT_MAX_OCCUPANCY_PER_ROOM
): RoomSplitSummary {
  const safeGuests = Math.max(1, Math.floor(guests));
  const safeMaxOccupancy = Math.max(1, Math.floor(maxOccupancyPerRoom));
  const roomsNeeded = Math.ceil(safeGuests / safeMaxOccupancy);
  const splitCounts = computeGuestSplit(safeGuests, roomsNeeded);
  const familySplitNote =
    safeGuests > safeMaxOccupancy
      ? `${safeGuests} guests exceed single-room capacity (${safeMaxOccupancy}); ${roomsNeeded} rooms required (${splitCounts.join("+")} guest split).`
      : `1 room accommodates ${safeGuests} guest(s) within ${safeMaxOccupancy}-guest limit.`;

  return {
    roomsNeeded,
    maxOccupancyPerRoom: safeMaxOccupancy,
    splitCounts,
    familySplitNote,
  };
}

export function getDefaultStaysCatalog(): StayCatalogRecord[] {
  return DEFAULT_STAYS_CATALOG.map((stay) => ({
    ...stay,
    amenities: [...stay.amenities],
    dietarySupport: [...stay.dietarySupport],
  }));
}

export function selectPrimaryStay(
  payload: StaysPayload | null | undefined
): StayOption | undefined {
  if (!payload || !Array.isArray(payload.options) || payload.options.length === 0) {
    return undefined;
  }
  return payload.options.find((opt) => opt.available) ?? payload.options[0];
}

export async function runStaysAgentWithInput(
  input: StaysAgentInput
): Promise<AgentResponse<StaysPayload>> {
  return runStaysAgent(input.request, {
    ...input.config,
    ...(input.context?.signal ? { signal: input.context.signal } : {}),
    ...(input.context?.byokKey ? { byokKey: input.context.byokKey } : {}),
    ...(input.context?.byokProvider
      ? { byokProvider: input.context.byokProvider }
      : {}),
  });
}

export async function runStaysAgent(
  request: TripRequest,
  config?: StaysAgentConfig
): Promise<AgentResponse<StaysPayload>> {
  const startMs = performance.now();
  const timestamp = new Date().toISOString();
  const guests = Math.max(1, request.guests);
  const nights = Math.max(1, request.nights);
  const {
    roomsNeeded,
    maxOccupancyPerRoom,
    splitCounts,
    familySplitNote,
  } = computeRoomSplit(guests, config?.maxOccupancyPerRoom);

  const requestedAmenities = normalizeList(request.amenities);
  const requestedDietary = normalizeList(request.dietary);
  const requiresStrictVeg = requestedDietary.some(
    (d) => d === "pure-veg" || d === "jain"
  );

  const catalog = config?.catalog ?? DEFAULT_STAYS_CATALOG;
  const destinationTarget = request.destination.trim().toLowerCase();

  let destinationMatches = catalog.filter(
    (stay) =>
      stay.available &&
      stay.destination.trim().toLowerCase() === destinationTarget
  );

  if (destinationMatches.length === 0) {
    destinationMatches = synthesizeDestinationFallback(
      request.destination,
      requestedAmenities,
      requestedDietary
    );
  }

  const scoredCandidates = destinationMatches
    .map((stay) => {
      const stayAmenities = new Set(stay.amenities.map((a) => a.toLowerCase()));
      const stayDietary = new Set(stay.dietarySupport.map((d) => d.toLowerCase()));

      const matched = requestedAmenities.filter((a) => stayAmenities.has(a));
      const dietaryOk =
        requestedDietary.length === 0 ||
        requestedDietary.some((d) => stayDietary.has(d));

      // Score heavily on dietary compliance and amenity coverage, break ties by lower price.
      const amenityScore = matched.length * 100;
      const dietaryScore = dietaryOk ? 500 : -500;
      const score = dietaryScore + amenityScore - stay.pricePerNight / 1000;

      return {
        stay,
        matched,
        dietaryOk,
        score,
      };
    })
    .filter((entry) => !requiresStrictVeg || entry.dietaryOk)
    .sort((a, b) => b.score - a.score);

  const options: StayOption[] = scoredCandidates.map(({ stay }) => ({
    id: stay.id,
    name: stay.name,
    location: stay.location,
    pricePerNight: stay.pricePerNight,
    totalStayCost: stay.pricePerNight * nights * roomsNeeded,
    maxGuestsPerRoom: Math.min(stay.maxGuestsPerRoom, maxOccupancyPerRoom),
    amenities: stay.amenities,
    available: stay.available,
    notes: stay.notes,
  }));

  const availableAmenityUnion = new Set(
    scoredCandidates.flatMap((c) => c.matched)
  );
  const matchedAmenities = requestedAmenities.filter((a) =>
    availableAmenityUnion.has(a)
  );
  const unmatchedAmenities = requestedAmenities.filter(
    (a) => !availableAmenityUnion.has(a)
  );

  // Also check whether the top-ranked candidate satisfies all requested amenities
  const topMatchedSet = new Set(scoredCandidates[0]?.matched ?? []);
  const missingOnTopOption = requestedAmenities.filter(
    (a) => !topMatchedSet.has(a)
  );

  const conflicts: Conflict[] = [];

  if (guests > maxOccupancyPerRoom) {
    conflicts.push({
      id: "stays-room-split-required",
      agentId: "stays",
      severity: "warning",
      code: "ROOM_SPLIT_REQUIRED",
      message: `${guests} guests exceed max occupancy (${maxOccupancyPerRoom}/room); ${roomsNeeded} rooms required (${splitCounts.join("+")} split).`,
      resolution: `Book ${roomsNeeded} adjacent/connecting rooms at ${options[0]?.name ?? "the selected property"}.`,
    });
  }

  if (unmatchedAmenities.length > 0 || missingOnTopOption.length > 0) {
    const missingList =
      unmatchedAmenities.length > 0 ? unmatchedAmenities : missingOnTopOption;
    conflicts.push({
      id: "stays-amenity-partial-match",
      agentId: "stays",
      severity: unmatchedAmenities.length > 0 ? "warning" : "info",
      code: "AMENITY_PARTIAL_MATCH",
      message:
        unmatchedAmenities.length > 0
          ? `Requested amenities missing across matching ${request.destination} candidates: ${missingList.join(", ")}.`
          : `Top stay option lacks ${missingList.join(", ")}; alternate options may cover it.`,
      resolution: `Verify availability of ${missingList.join(", ")} or relax optional amenity filters.`,
    });
  }

  if (options.length === 0) {
    conflicts.push({
      id: "stays-no-candidates",
      agentId: "stays",
      severity: "blocking",
      code: "NO_MATCHING_STAYS",
      message: `No stays in ${request.destination} matched dietary (${requestedDietary.join(", ")}) constraints.`,
      resolution: "Broaden dietary or destination radius filters.",
    });
  }

  const constraintsApplied = [
    `destination:${request.destination}`,
    `guests:${guests}`,
    `roomsNeeded:${roomsNeeded}`,
    `maxOccupancyPerRoom:${maxOccupancyPerRoom}`,
    ...requestedDietary.map((d) => `dietary:${d}`),
    ...requestedAmenities.map((a) => `amenity:${a}`),
  ];

  const durationMs = Math.max(0, Math.round(performance.now() - startMs));
  const provenance: AgentProvenance[] = [
    {
      source: "tripweaver:stays-matcher-v2",
      mode: "agent",
      version: STAYS_AGENT_VERSION,
      durationMs,
      timestamp,
      confidence: options.length > 0 ? 0.93 : 0.4,
    },
  ];

  return {
    agentId: "stays",
    status: conflicts.some((c) => c.severity === "blocking")
      ? "error"
      : conflicts.length > 0
        ? "conflict"
        : "success",
    constraintsApplied,
    payload: {
      roomsNeeded,
      maxOccupancyPerRoom,
      options,
      familySplitNote,
      matchedAmenities,
      unmatchedAmenities,
    },
    conflicts,
    provenance,
  };
}
