import {
  applyBudgetCounterProposal,
  buildFallbackBudgetPayload,
  collectPlanConflicts,
  runBudgetAgent,
} from "./agents/budgetAgent";
import { runCulinaryAgent } from "./agents/culinaryAgent";
import { runDestinationAgent } from "./agents/destinationAgent";
import {
  resolveItineraryConflictPatch,
  runItineraryAgent,
} from "./agents/itineraryAgent";
import {
  resolveDestinationContext,
  type ResolvedDestinationContext,
} from "./agents/llmClient";
import { runMobilityAgent } from "./agents/mobilityAgent";
import {
  fetchLiveMultiModeTransit,
  normalizeBudgetTier,
  normalizeRequestedTransportMode,
} from "./transit/fareService";
import {
  publishPlanEvent,
  type ConflictResolvedPayload,
  type NegotiationRoundPayload,
  type PlanCompletePayload,
} from "./agents/planEventBus";
import type { CulinaryVenue, ItineraryPayload } from "./agents/schemas";
import { runStaysAgent } from "./agents/staysAgent";
import type {
  AgentExecutionContext,
  AgentId,
  AgentOverrides,
  AgentProvenance,
  AgentResponse,
  AgentStatus,
  BudgetPayload,
  Conflict,
  PlanGenerateResult,
  SSEEvent,
  StayOption,
  TripPace,
  TripRequest,
} from "./types";

export type {
  AgentExecutionContext,
  AgentOverrides,
  BudgetAgentOverride,
  ItineraryAgentOverride,
  Pass1AgentOverride,
} from "./types";

const COORDINATOR_VERSION = "2.2.0";
const DEFAULT_AGENT_TIMEOUT_MS = 8000;
const MAX_TRANSIENT_RETRIES = 1;
const MAX_NEGOTIATION_ROUNDS = 3;

const UNIFIED_AGENT_PARTICIPANTS: AgentId[] = [
  "destination",
  "stays",
  "culinary",
  "mobility",
  "itinerary",
  "budget",
];

export interface OrchestratorRuntimeOpts {
  /** Strictly ephemeral in-memory BYOK key; never logged, persisted, or serialized. */
  byokKey?: string;
  planId?: string;
  agentTimeoutMs?: number;
  applyCounterProposal?: boolean;
  allowLiveLlm?: boolean;
  useMockAgents?: boolean;
  overrides?: AgentOverrides;
  signal?: AbortSignal;
  onEvent?: (event: SSEEvent) => void;
  onAgentResponse?: (
    response: AgentResponse<unknown>,
    meta: { destinationContext: ResolvedDestinationContext }
  ) => void;
  onNegotiationRound?: (round: NegotiationRoundPayload) => void;
  onConflictResolved?: (resolved: ConflictResolvedPayload) => void;
}

export const DEFAULT_AGENT_OVERRIDES: Required<AgentOverrides> = {
  destination: (request, context) => runDestinationAgent(request, context),
  stays: (request, context) =>
    runStaysAgent(request, {
      ...(context?.signal ? { signal: context.signal } : {}),
      ...(context?.byokKey ? { byokKey: context.byokKey } : {}),
      ...(context?.byokProvider ? { byokProvider: context.byokProvider } : {}),
    }),
  culinary: (request, context) => runCulinaryAgent(request, context),
  mobility: (request, context) => runMobilityAgent(request, context),
  itinerary: (request, pass1Responses, context) =>
    runItineraryAgent(request, pass1Responses, context),
  budget: (input, context) =>
    runBudgetAgent({
      ...input,
      ...(context?.signal ? { signal: context.signal } : {}),
      ...(context?.byokKey ? { byokKey: context.byokKey } : {}),
    }),
};

type ProvenanceMode = "dynamic-mock" | "agent";

type ProvenanceWithMode = AgentProvenance & {
  mode: string;
  durationMs: number;
  version: string;
};

function makeProvenance(
  source: string,
  mode: ProvenanceMode,
  confidence?: number,
  durationMs = 0,
  version = COORDINATOR_VERSION
): ProvenanceWithMode {
  return {
    source,
    mode,
    durationMs,
    version,
    timestamp: new Date().toISOString(),
    ...(confidence !== undefined ? { confidence } : {}),
  };
}

function withProvenanceMeta(
  response: AgentResponse<unknown>,
  mode: ProvenanceMode,
  durationMs: number
): AgentResponse<unknown> {
  const provenance = response.provenance.map((entry) => {
    const existing = entry as Partial<ProvenanceWithMode>;
    return {
      ...entry,
      mode: typeof existing.mode === "string" ? existing.mode : mode,
      durationMs: typeof existing.durationMs === "number" ? existing.durationMs : durationMs,
      version: typeof existing.version === "string" ? existing.version : COORDINATOR_VERSION,
    };
  });
  return {
    ...response,
    provenance,
  };
}

function makeDegradedResponse(
  agentId: AgentId,
  _error: unknown,
  mode: ProvenanceMode = "agent",
  durationMs = 0
): AgentResponse<null> {
  return {
    agentId,
    status: "degraded" as AgentStatus,
    constraintsApplied: [],
    payload: null,
    conflicts: [
      {
        id: `${agentId}-degraded`,
        agentId,
        severity: "warning",
        code: "AGENT_DEGRADED",
        message: "Some details were unavailable; standard defaults were applied.",
        resolution: "Review the plan details or try again.",
      },
    ],
    provenance: [
      makeProvenance("tripweaver", mode, 0.2, durationMs),
    ],
  };
}

function sanitizeConflictForClient(conflict: Conflict): Conflict {
  if (conflict.code === "DESTINATION_SEED_FALLBACK") {
    return {
      ...conflict,
      message: "Showing regional reference details for this destination.",
      resolution: "Review highlights and dining options before confirming.",
    };
  }
  return conflict;
}

function sanitizeAgentResponseForClient(
  response: AgentResponse<unknown>
): AgentResponse<unknown> {
  let payload = response.payload;
  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    const rest = { ...(payload as Record<string, unknown>) };
    delete rest.source;
    delete rest.fallbackApplied;
    delete rest.byokKey;
    delete rest.apiKey;
    payload = rest;
  }

  return {
    ...response,
    constraintsApplied: response.constraintsApplied.filter(
      (c) => !c.startsWith("source:") && !c.toLowerCase().includes("byok")
    ),
    payload,
    conflicts: response.conflicts.map(sanitizeConflictForClient),
    provenance: response.provenance.map((entry) => ({
      source: "tripweaver",
      timestamp: entry.timestamp,
      ...(typeof entry.confidence === "number"
        ? { confidence: entry.confidence }
        : {}),
    })),
  };
}

async function runWithTimeout<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  agentId: AgentId,
  externalSignal?: AbortSignal
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const onExternalAbort = () => controller.abort();

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error(`${agentId} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });

  try {
    return await Promise.race([fn(controller.signal), timeoutPromise]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
    if (externalSignal) {
      externalSignal.removeEventListener("abort", onExternalAbort);
    }
  }
}

async function executeAgentWithGuard(
  agentId: AgentId,
  mode: ProvenanceMode,
  timeoutMs: number,
  fn: (signal: AbortSignal) => Promise<AgentResponse<unknown>>,
  externalSignal?: AbortSignal
): Promise<AgentResponse<unknown>> {
  const startedAt = performance.now();
  let lastError: unknown;

  for (let attempt = 0; attempt <= MAX_TRANSIENT_RETRIES; attempt++) {
    try {
      const response = await runWithTimeout(
        fn,
        timeoutMs,
        agentId,
        externalSignal
      );
      const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
      return withProvenanceMeta(response, mode, durationMs);
    } catch (err) {
      lastError = err;
    }
  }

  const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
  return makeDegradedResponse(agentId, lastError, mode, durationMs);
}

function normalizeStringArray(input: string[] | string | undefined): string[] {
  if (!input) return [];
  const raw = Array.isArray(input) ? input : [input];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    const cleaned = item.trim().toLowerCase();
    if (cleaned && !seen.has(cleaned)) {
      seen.add(cleaned);
      result.push(cleaned);
    }
  }
  return result;
}

export function normalizeTripRequest(request: TripRequest): TripRequest {
  const rawDays =
    typeof request.days === "number" && Number.isFinite(request.days) && request.days > 0
      ? Math.floor(request.days)
      : undefined;
  const rawNights =
    typeof request.nights === "number" && Number.isFinite(request.nights) && request.nights >= 0
      ? Math.floor(request.nights)
      : undefined;

  const nights = rawNights ?? Math.max(1, (rawDays ?? 2) - 1);
  const days = rawDays ?? nights + 1;
  const guests =
    typeof request.guests === "number" && Number.isFinite(request.guests) && request.guests > 0
      ? Math.floor(request.guests)
      : 1;

  const dietary = normalizeStringArray(request.dietary);
  const amenities = normalizeStringArray(request.amenities);
  const pace: TripPace = request.pace ?? "balanced";

  const sanitizedByok = request.byokProvider
    ? {
        provider: request.byokProvider.provider.trim(),
        ...(request.byokProvider.model
          ? { model: request.byokProvider.model.trim() }
          : {}),
      }
    : undefined;

  const transportMode = normalizeRequestedTransportMode(request.transportMode);
  const budgetTier = normalizeBudgetTier(request.budgetTier);

  return {
    origin: request.origin.trim(),
    destination: request.destination.trim(),
    days,
    nights,
    guests,
    dietary: dietary.length > 0 ? dietary : ["veg"],
    amenities,
    ...(typeof request.budgetCap === "number" && Number.isFinite(request.budgetCap)
      ? { budgetCap: request.budgetCap }
      : {}),
    pace,
    ...(transportMode !== "any" ? { transportMode } : {}),
    ...(budgetTier ? { budgetTier } : {}),
    ...(sanitizedByok ? { byokProvider: sanitizedByok } : {}),
  };
}

async function runMockDestinationAgent(
  request: TripRequest
): Promise<
  AgentResponse<{
    destination: string;
    highlights: string[];
    suitabilityNote: string;
  }>
> {
  const dest = request.destination;
  const paceNote =
    request.pace === "relaxed"
      ? "slow-paced sightseeing with generous downtime"
      : request.pace === "packed"
        ? "high-coverage multi-stop sightseeing"
        : "balanced mix of landmarks and leisure";

  return {
    agentId: "destination",
    status: "success",
    constraintsApplied: [
      `destination:${dest}`,
      `guests:${request.guests}`,
      `pace:${request.pace ?? "balanced"}`,
    ],
    payload: {
      destination: dest,
      highlights: [
        `${dest} Primary Scenic Point`,
        `${dest} Heritage & Cultural Quarter`,
        `${dest} Family Leisure Zone`,
      ],
      suitabilityNote: `Configured for ${request.guests} guest(s) with ${paceNote}.`,
    },
    conflicts: [],
    provenance: [makeProvenance("tripweaver:mock-destination-v2", "dynamic-mock", 0.85)],
  };
}

async function runMockCulinaryAgent(
  request: TripRequest
): Promise<
  AgentResponse<{
    dietary: string[];
    venues: string[];
    dailyCost: number;
    estimatedCost: number;
  }>
> {
  const dietaryList = Array.isArray(request.dietary)
    ? request.dietary
    : [request.dietary];
  const primaryDiet = dietaryList[0] ?? "veg";
  const perGuestDaily =
    primaryDiet === "pure-veg" || primaryDiet === "jain" ? 700 : 800;
  const dailyCost = perGuestDaily * request.guests;
  const estimatedCost = dailyCost * request.days;

  return {
    agentId: "culinary",
    status: "success",
    constraintsApplied: [
      `destination:${request.destination}`,
      `guests:${request.guests}`,
      `days:${request.days}`,
      ...dietaryList.map((d) => `dietary:${d}`),
    ],
    payload: {
      dietary: dietaryList,
      venues: [
        `${request.destination} Central ${primaryDiet} Kitchen`,
        `${request.destination} Family Thali & Dining Hall`,
        `${request.destination} Promenade ${primaryDiet} Cafe`,
      ],
      dailyCost,
      estimatedCost,
    },
    conflicts: [],
    provenance: [makeProvenance("tripweaver:mock-culinary-v2", "dynamic-mock", 0.84)],
  };
}

async function runMockMobilityAgent(
  request: TripRequest
): Promise<AgentResponse<Record<string, unknown>>> {
  const requestedMode = normalizeRequestedTransportMode(request.transportMode);
  const fareResult = await fetchLiveMultiModeTransit({
    origin: request.origin || "Origin City",
    destination: request.destination,
    distanceKm: 360,
    driveMinutes: 225,
    guests: request.guests,
    days: request.days,
    requestedMode,
  });
  const selected = fareResult.selectedOption;
  const recommendedMode = `${selected.label} (${request.origin} <-> ${request.destination})`;
  const estimatedCost = selected.totalTransitCost;
  const dailyCost = Math.round(estimatedCost / Math.max(1, request.days));

  return {
    agentId: "mobility",
    status: fareResult.conflicts.length > 0 ? "conflict" : "success",
    constraintsApplied: [
      `origin:${request.origin}`,
      `destination:${request.destination}`,
      `guests:${request.guests}`,
      `days:${request.days}`,
      `transportMode:${requestedMode}`,
    ],
    payload: {
      origin: request.origin,
      destination: request.destination,
      recommendedMode,
      requestedMode,
      selectedFareMode: selected.mode,
      transitOptions: fareResult.options,
      dailyCost,
      estimatedCost,
    },
    conflicts: fareResult.conflicts,
    provenance: [makeProvenance("tripweaver:mock-mobility-v2", "dynamic-mock", 0.83)],
  };
}

async function runMockItineraryAgent(
  request: TripRequest,
  pass1Responses: AgentResponse<unknown>[]
): Promise<
  AgentResponse<{
    pace: TripPace;
    days: { day: number; title: string; activities: string[] }[];
    activityDaily: number;
    estimatedCost: number;
  }>
> {
  const pace: TripPace = request.pace ?? "balanced";
  const destPayload = pass1Responses.find((r) => r.agentId === "destination")
    ?.payload as { highlights?: string[] } | undefined;
  const staysPayload = pass1Responses.find((r) => r.agentId === "stays")
    ?.payload as { options?: StayOption[] } | undefined;
  const culinaryPayload = pass1Responses.find((r) => r.agentId === "culinary")
    ?.payload as { venues?: string[] } | undefined;
  const mobilityPayload = pass1Responses.find((r) => r.agentId === "mobility")
    ?.payload as { recommendedMode?: string } | undefined;

  const highlights = destPayload?.highlights ?? [`${request.destination} Sightseeing`];
  const primaryStay = staysPayload?.options?.[0]?.name ?? `${request.destination} Family Stay`;
  const primaryVenue = culinaryPayload?.venues?.[0] ?? `${request.destination} Local Dining`;
  const transportMode = mobilityPayload?.recommendedMode ?? "private transfer";

  const blocksPerDay = pace === "packed" ? 3 : pace === "relaxed" ? 1 : 2;
  const days = Array.from({ length: request.days }, (_, index) => {
    const dayNum = index + 1;
    if (dayNum === 1) {
      return {
        day: dayNum,
        title: `Arrival in ${request.destination} & Check-in`,
        activities: [
          `Depart ${request.origin} via ${transportMode}.`,
          `Check in at ${primaryStay}.`,
          ...(blocksPerDay >= 2 ? [`Evening dining at ${primaryVenue}.`] : []),
        ],
      };
    }
    if (dayNum === request.days) {
      return {
        day: dayNum,
        title: `Morning Leisure & Return to ${request.origin}`,
        activities: [
          `Breakfast & check-out from ${primaryStay}.`,
          `Return transit to ${request.origin}.`,
        ],
      };
    }
    const highlight = highlights[(dayNum - 2) % highlights.length];
    const activities = [
      `Morning visit: ${highlight}.`,
      ...(blocksPerDay >= 2 ? [`Lunch at ${primaryVenue}.`] : []),
      ...(blocksPerDay >= 3
        ? [`Afternoon local market & sunset excursion in ${request.destination}.`]
        : []),
    ];
    return {
      day: dayNum,
      title: `Explore ${request.destination} — Day ${dayNum}`,
      activities,
    };
  });

  const perGuestDaily = pace === "packed" ? 550 : pace === "relaxed" ? 250 : 400;
  const activityDaily = perGuestDaily * request.guests;
  const estimatedCost = activityDaily * request.days;

  return {
    agentId: "itinerary",
    status: "success",
    constraintsApplied: [
      `days:${request.days}`,
      `pace:${pace}`,
      ...pass1Responses.map((r) => `input:${r.agentId}`),
    ],
    payload: {
      pace,
      days,
      activityDaily,
      estimatedCost,
    },
    conflicts: [],
    provenance: [makeProvenance("tripweaver:mock-itinerary-v2", "dynamic-mock", 0.87)],
  };
}

function isNegotiableItineraryPayload(
  payload: unknown
): payload is ItineraryPayload {
  if (!payload || typeof payload !== "object") return false;
  const candidate = payload as Partial<ItineraryPayload>;
  return (
    Array.isArray(candidate.days) &&
    candidate.days.length > 0 &&
    candidate.days.every(
      (day) =>
        day &&
        typeof day === "object" &&
        Array.isArray((day as { blocks?: unknown }).blocks) &&
        (day as { blocks: unknown[] }).blocks.length > 0
    )
  );
}

function extractCulinaryVenues(
  pass1Responses: AgentResponse<unknown>[]
): CulinaryVenue[] {
  const culinaryPayload = pass1Responses.find((r) => r.agentId === "culinary")
    ?.payload as { venues?: unknown[] } | undefined;
  if (!Array.isArray(culinaryPayload?.venues)) return [];
  return culinaryPayload.venues.filter(
    (v): v is CulinaryVenue =>
      Boolean(v && typeof v === "object" && "kitchenType" in v && "name" in v)
  );
}

interface NegotiationOutcome {
  itineraryResponse: AgentResponse<unknown>;
  currentItinerary: unknown;
  openConflicts: Conflict[];
  resolvedConflicts: ConflictResolvedPayload[];
  roundsExecuted: number;
}

function runNegotiationRounds(
  request: TripRequest,
  pass1Responses: AgentResponse<unknown>[],
  initialItineraryResponse: AgentResponse<unknown>,
  runtimeOpts?: OrchestratorRuntimeOpts
): NegotiationOutcome {
  let currentItinerary: unknown = initialItineraryResponse.payload;
  let openConflicts: Conflict[] = [...initialItineraryResponse.conflicts];
  const resolvedConflicts: ConflictResolvedPayload[] = [];
  let roundsExecuted = 0;

  if (!isNegotiableItineraryPayload(currentItinerary)) {
    return {
      itineraryResponse: initialItineraryResponse,
      currentItinerary,
      openConflicts,
      resolvedConflicts,
      roundsExecuted,
    };
  }

  const culinaryVenues = extractCulinaryVenues(pass1Responses);
  let negotiableItinerary: ItineraryPayload = currentItinerary;

  for (let round = 1; round <= MAX_NEGOTIATION_ROUNDS; round++) {
    roundsExecuted = round;
    const roundOpenSnapshot = [...openConflicts];

    runtimeOpts?.onNegotiationRound?.({
      round,
      participants: UNIFIED_AGENT_PARTICIPANTS,
      openConflicts: roundOpenSnapshot.map(sanitizeConflictForClient),
      summary:
        roundOpenSnapshot.length === 0
          ? "Itinerary preferences aligned."
          : "Reconciling schedule and dining notes.",
    });

    if (roundOpenSnapshot.length === 0) {
      break;
    }

    const nextOpen: Conflict[] = [];
    let patchedThisRound = 0;

    for (const conflict of roundOpenSnapshot) {
      const patchResult = resolveItineraryConflictPatch(
        negotiableItinerary,
        conflict,
        {
          culinaryVenues,
          pace: request.pace,
        }
      );

      if (patchResult.patched) {
        negotiableItinerary = patchResult.itinerary;
        currentItinerary = patchResult.itinerary;
        patchedThisRound++;
        const resolvedPayload: ConflictResolvedPayload = {
          conflictId: conflict.id,
          code: conflict.code,
          resolution: patchResult.resolution,
          winningAgent: patchResult.winningAgent,
          before: patchResult.before,
          after: patchResult.after,
        };
        resolvedConflicts.push(resolvedPayload);
        runtimeOpts?.onConflictResolved?.(resolvedPayload);
      } else {
        nextOpen.push(conflict);
      }
    }

    openConflicts = nextOpen;
    if (openConflicts.length === 0 || patchedThisRound === 0) {
      break;
    }
  }

  const hasRemainingConflict = openConflicts.some(
    (c) => c.severity === "warning" || c.severity === "blocking"
  );
  const reconciledStatus: AgentStatus =
    initialItineraryResponse.status === "error"
      ? "error"
      : hasRemainingConflict
        ? "conflict"
        : "success";

  return {
    itineraryResponse: {
      ...initialItineraryResponse,
      status: reconciledStatus,
      payload: currentItinerary,
      conflicts: openConflicts,
    },
    currentItinerary,
    openConflicts,
    resolvedConflicts,
    roundsExecuted,
  };
}

function adaptCulinaryResponseForPlanResult(
  response: AgentResponse<unknown>,
  request: TripRequest
): AgentResponse<unknown> {
  if (
    response.agentId !== "culinary" ||
    !response.payload ||
    typeof response.payload !== "object"
  ) {
    return response;
  }

  const payload = response.payload as Record<string, unknown>;
  const rawVenues = Array.isArray(payload.venues) ? payload.venues : [];
  const hasObjectVenues = rawVenues.some((v) => typeof v !== "string");
  const hasDietary = Array.isArray(payload.dietary);

  if (!hasObjectVenues && hasDietary) {
    return response;
  }

  const venues = rawVenues.map((v) => {
    if (typeof v === "string") return v;
    if (v && typeof v === "object") {
      const rec = v as { name?: unknown; kitchenType?: unknown };
      const name =
        typeof rec.name === "string" && rec.name.trim()
          ? rec.name.trim()
          : "Local Dining Venue";
      const kitchenType =
        typeof rec.kitchenType === "string" && rec.kitchenType.trim()
          ? ` (${rec.kitchenType.trim()})`
          : "";
      return `${name}${kitchenType}`;
    }
    return String(v);
  });

  const dietary = hasDietary
    ? (payload.dietary as string[])
    : Array.isArray(payload.requestedDietary)
      ? (payload.requestedDietary as string[])
      : normalizeStringArray(request.dietary);

  return {
    ...response,
    payload: {
      ...payload,
      dietary,
      venues,
      ...(hasObjectVenues ? { venueDetails: rawVenues } : {}),
    },
  };
}

function resolvePass1Handler(
  agentId: "destination" | "stays" | "culinary" | "mobility",
  runtimeOpts?: OrchestratorRuntimeOpts
): {
  mode: ProvenanceMode;
  handler: (
    request: TripRequest,
    context?: AgentExecutionContext
  ) => Promise<AgentResponse<unknown>>;
} {
  const customOverride = runtimeOpts?.overrides?.[agentId];
  if (customOverride) {
    return { mode: "agent", handler: customOverride };
  }

  if (!runtimeOpts?.useMockAgents) {
    const defaultModule = DEFAULT_AGENT_OVERRIDES[agentId];
    if (defaultModule) {
      return { mode: "agent", handler: defaultModule };
    }
  }

  const mockFallbacks = {
    destination: runMockDestinationAgent,
    stays: runStaysAgent,
    culinary: runMockCulinaryAgent,
    mobility: runMockMobilityAgent,
  } as const;

  return {
    mode: agentId === "stays" ? "agent" : "dynamic-mock",
    handler: (request) => mockFallbacks[agentId](request),
  };
}

async function executeUnifiedOrchestration(
  request: TripRequest,
  runtimeOpts?: OrchestratorRuntimeOpts
): Promise<{
  planResult: PlanGenerateResult;
  rawResponses: AgentResponse<unknown>[];
  destinationContext: ResolvedDestinationContext;
  negotiation: NegotiationOutcome;
}> {
  // Keep BYOK key strictly scoped to server execution; never log, persist, or serialize it.
  const ephemeralByokKey = runtimeOpts?.byokKey?.trim() || undefined;
  const planId = runtimeOpts?.planId?.trim() || crypto.randomUUID();

  const timeoutMs =
    typeof runtimeOpts?.agentTimeoutMs === "number" &&
    Number.isFinite(runtimeOpts.agentTimeoutMs) &&
    runtimeOpts.agentTimeoutMs > 0
      ? runtimeOpts.agentTimeoutMs
      : DEFAULT_AGENT_TIMEOUT_MS;
  const applyCounterProposal = Boolean(runtimeOpts?.applyCounterProposal);

  const normalizedRequest = normalizeTripRequest(request);
  const destinationContext = await resolveDestinationContext(
    normalizedRequest.destination
  );
  const buildAgentContext = (signal: AbortSignal): AgentExecutionContext => ({
    ...(ephemeralByokKey ? { byokKey: ephemeralByokKey } : {}),
    ...(normalizedRequest.byokProvider
      ? { byokProvider: normalizedRequest.byokProvider }
      : {}),
    timeoutMs,
    signal,
    ...(runtimeOpts?.allowLiveLlm !== undefined
      ? { allowLiveLlm: runtimeOpts.allowLiveLlm }
      : {}),
  });

  const emit = (event: SSEEvent) => {
    runtimeOpts?.onEvent?.(event);
  };

  // Pass 1: independent domain agents in parallel via Promise.allSettled
  const pass1AgentIds: Array<"destination" | "stays" | "culinary" | "mobility"> = [
    "destination",
    "stays",
    "culinary",
    "mobility",
  ];
  const pass1Specs: {
    agentId: AgentId;
    mode: ProvenanceMode;
    run: (signal: AbortSignal) => Promise<AgentResponse<unknown>>;
  }[] = pass1AgentIds.map((agentId) => {
    const resolved = resolvePass1Handler(agentId, runtimeOpts);
    return {
      agentId,
      mode: resolved.mode,
      run: (signal) =>
        resolved.handler(normalizedRequest, buildAgentContext(signal)),
    };
  });

  const PROGRESS_MESSAGES: Record<
    AgentId,
    { running: string; complete: string }
  > = {
    destination: {
      running: "Checking destination highlights...",
      complete: "Destination highlights ready.",
    },
    stays: {
      running: "Checking stay options and room capacity...",
      complete: "Stay recommendations ready.",
    },
    culinary: {
      running: "Reviewing dining options...",
      complete: "Dining options ready.",
    },
    mobility: {
      running: "Estimating routes and transfers...",
      complete: "Route plan ready.",
    },
    itinerary: {
      running: "Building day-by-day itinerary...",
      complete: "Itinerary ready.",
    },
    budget: {
      running: "Reconciling trip budget...",
      complete: "Budget estimate ready.",
    },
  };

  for (const spec of pass1Specs) {
    emit({
      type: "agent:progress",
      agentId: spec.agentId,
      status: "running",
      progress: 15,
      message: PROGRESS_MESSAGES[spec.agentId].running,
      timestamp: new Date().toISOString(),
    });
  }

  const settledPass1 = await Promise.allSettled(
    pass1Specs.map(async (spec) => {
      const res = await executeAgentWithGuard(
        spec.agentId,
        spec.mode,
        timeoutMs,
        spec.run,
        runtimeOpts?.signal
      );
      const eventStatus: Exclude<AgentStatus, "conflict"> =
        res.status === "error" ? "error" : "success";
      emit({
        type: "agent:progress",
        agentId: res.agentId,
        status: eventStatus,
        progress: 100,
        message: PROGRESS_MESSAGES[res.agentId].complete,
        timestamp: new Date().toISOString(),
      });
      for (const conflict of res.conflicts) {
        emit({
          type: "agent:conflict",
          agentId: res.agentId,
          conflict: sanitizeConflictForClient(conflict),
          timestamp: new Date().toISOString(),
        });
      }
      runtimeOpts?.onAgentResponse?.(res, { destinationContext });
      return res;
    })
  );

  const pass1Responses: AgentResponse<unknown>[] = settledPass1.map((settled, idx) =>
    settled.status === "fulfilled"
      ? settled.value
      : makeDegradedResponse(pass1Specs[idx].agentId, settled.reason, pass1Specs[idx].mode)
  );

  // Pass 2: itinerary sized to days/pace using Pass 1, negotiation rounds, then budget reconciliation
  emit({
    type: "agent:progress",
    agentId: "itinerary",
    status: "running",
    progress: 30,
    message: PROGRESS_MESSAGES.itinerary.running,
    timestamp: new Date().toISOString(),
  });

  const itineraryOverride =
    runtimeOpts?.overrides?.itinerary ??
    (!runtimeOpts?.useMockAgents ? DEFAULT_AGENT_OVERRIDES.itinerary : undefined);
  const itineraryMode: ProvenanceMode = itineraryOverride ? "agent" : "dynamic-mock";

  const initialItineraryResponse = await executeAgentWithGuard(
    "itinerary",
    itineraryMode,
    timeoutMs,
    (signal) =>
      itineraryOverride
        ? itineraryOverride(
            normalizedRequest,
            pass1Responses,
            buildAgentContext(signal)
          )
        : runMockItineraryAgent(normalizedRequest, pass1Responses),
    runtimeOpts?.signal
  );

  runtimeOpts?.onAgentResponse?.(initialItineraryResponse, {
    destinationContext,
  });

  const negotiation = runNegotiationRounds(
    normalizedRequest,
    pass1Responses,
    initialItineraryResponse,
    runtimeOpts
  );
  const itineraryResponse = negotiation.itineraryResponse;

  emit({
    type: "agent:progress",
    agentId: "itinerary",
    status: itineraryResponse.status === "error" ? "error" : "success",
    progress: 100,
    message: PROGRESS_MESSAGES.itinerary.complete,
    timestamp: new Date().toISOString(),
  });

  for (const conflict of itineraryResponse.conflicts) {
    emit({
      type: "agent:conflict",
      agentId: "itinerary",
      conflict: sanitizeConflictForClient(conflict),
      timestamp: new Date().toISOString(),
    });
  }

  emit({
    type: "agent:progress",
    agentId: "budget",
    status: "running",
    progress: 50,
    message: PROGRESS_MESSAGES.budget.running,
    timestamp: new Date().toISOString(),
  });

  const budgetOverride =
    runtimeOpts?.overrides?.budget ?? DEFAULT_AGENT_OVERRIDES.budget;

  let budgetResponse = (await executeAgentWithGuard(
    "budget",
    "agent",
    timeoutMs,
    (signal) =>
      budgetOverride(
        {
          request: normalizedRequest,
          pass1Responses: [...pass1Responses, itineraryResponse],
        },
        buildAgentContext(signal)
      ),
    runtimeOpts?.signal
  )) as AgentResponse<BudgetPayload | null>;

  if (applyCounterProposal && budgetResponse.payload) {
    budgetResponse = applyBudgetCounterProposal(
      budgetResponse as AgentResponse<BudgetPayload>,
      normalizedRequest.budgetCap
    );
  }

  runtimeOpts?.onAgentResponse?.(budgetResponse, { destinationContext });

  emit({
    type: "agent:progress",
    agentId: "budget",
    status: budgetResponse.status === "error" ? "error" : "success",
    progress: 100,
    message: PROGRESS_MESSAGES.budget.complete,
    timestamp: new Date().toISOString(),
  });

  for (const conflict of budgetResponse.conflicts) {
    emit({
      type: "agent:conflict",
      agentId: "budget",
      conflict: sanitizeConflictForClient(conflict),
      timestamp: new Date().toISOString(),
    });
  }

  const rawResponses: AgentResponse<unknown>[] = [
    ...pass1Responses,
    itineraryResponse,
    budgetResponse,
  ];
  const responses: AgentResponse<unknown>[] = [
    ...pass1Responses.map((resp) =>
      sanitizeAgentResponseForClient(
        adaptCulinaryResponseForPlanResult(resp, normalizedRequest)
      )
    ),
    sanitizeAgentResponseForClient(itineraryResponse),
    sanitizeAgentResponseForClient(budgetResponse),
  ];
  const conflicts: Conflict[] = collectPlanConflicts(responses);
  const reconciledBudget =
    budgetResponse.payload ?? buildFallbackBudgetPayload(normalizedRequest);

  const planResult: PlanGenerateResult = {
    planId,
    generatedAt: new Date().toISOString(),
    requestEcho: normalizedRequest,
    responses,
    conflicts,
    reconciledBudget,
  };

  emit({
    type: "agent:complete",
    result: planResult,
    timestamp: new Date().toISOString(),
  });

  return {
    planResult,
    rawResponses,
    destinationContext,
    negotiation,
  };
}

export async function runTripOrchestrator(
  request: TripRequest,
  runtimeOpts?: OrchestratorRuntimeOpts
): Promise<PlanGenerateResult> {
  const { planResult } = await executeUnifiedOrchestration(request, runtimeOpts);
  return planResult;
}

export async function streamTripOrchestrator(
  request: TripRequest,
  onEvent: (event: SSEEvent) => void,
  runtimeOpts?: Omit<OrchestratorRuntimeOpts, "onEvent">
): Promise<PlanGenerateResult> {
  return runTripOrchestrator(request, {
    ...runtimeOpts,
    onEvent,
  });
}

function buildAgentUpdateSummary(response: AgentResponse<unknown>): string {
  const conflictSuffix =
    response.conflicts.length > 0
      ? ` (${response.conflicts.length} note${response.conflicts.length === 1 ? "" : "s"})`
      : "";
  return `${response.agentId} step completed${conflictSuffix}.`;
}

function extractBusProvenance(
  response: AgentResponse<unknown>
): Array<AgentProvenance & { agentId: AgentId }> {
  return response.provenance.map((entry) => ({
    agentId: response.agentId,
    source: "tripweaver",
    timestamp: entry.timestamp,
    ...(typeof entry.confidence === "number"
      ? { confidence: entry.confidence }
      : {}),
  }));
}

export async function runPlanEventBusOrchestrator(
  planId: string,
  request: TripRequest,
  runtimeOpts?: Omit<
    OrchestratorRuntimeOpts,
    "planId" | "onAgentResponse" | "onNegotiationRound" | "onConflictResolved"
  >
): Promise<PlanCompletePayload> {
  try {
    const {
      planResult,
      rawResponses,
      destinationContext,
      negotiation,
    } = await executeUnifiedOrchestration(request, {
      ...runtimeOpts,
      planId,
      onAgentResponse: (response) => {
        const sanitized = sanitizeAgentResponseForClient(response);
        const firstProv = sanitized.provenance[0];
        publishPlanEvent(planId, "agent_update", {
          agentId: sanitized.agentId,
          status: sanitized.status,
          summary: buildAgentUpdateSummary(sanitized),
          confidence: firstProv?.confidence,
          conflictCount: sanitized.conflicts.length,
          conflicts: sanitized.conflicts,
        });
      },
      onNegotiationRound: (roundPayload) => {
        publishPlanEvent(planId, "negotiation_round", roundPayload);
      },
      onConflictResolved: (resolvedPayload) => {
        publishPlanEvent(planId, "conflict_resolved", resolvedPayload);
      },
    });

    const agentsMap: Record<string, unknown> = {};
    const provenance: PlanCompletePayload["provenance"] = [];
    for (const rawResp of rawResponses) {
      const resp = sanitizeAgentResponseForClient(rawResp);
      provenance.push(...extractBusProvenance(resp));
      agentsMap[resp.agentId] = {
        status: resp.status,
        constraintsApplied: resp.constraintsApplied,
        payload:
          resp.agentId === "itinerary"
            ? (() => {
                const it = { ...(negotiation.currentItinerary as Record<string, unknown>) };
                delete it.source;
                return it;
              })()
            : resp.payload,
        conflicts:
          resp.agentId === "itinerary"
            ? negotiation.openConflicts.map(sanitizeConflictForClient)
            : resp.conflicts,
      };
    }

    const unresolvedConflicts = collectPlanConflicts(
      rawResponses.map(sanitizeAgentResponseForClient)
    );
    const completePayload: PlanCompletePayload = {
      planId,
      destination: destinationContext.destination.name,
      slug: destinationContext.destination.slug,
      itinerary: (() => {
        const it = { ...(negotiation.currentItinerary as Record<string, unknown>) };
        delete it.source;
        return it;
      })(),
      agents: agentsMap,
      provenance,
      resolvedConflicts: negotiation.resolvedConflicts,
      unresolvedConflicts,
      negotiationRounds: negotiation.roundsExecuted,
      reconciledBudget: planResult.reconciledBudget,
      summary: `Trip plan ${planId} is ready for ${destinationContext.destination.name}.`,
    };

    publishPlanEvent(planId, "plan_complete", completePayload);
    return completePayload;
  } catch {
    publishPlanEvent(planId, "plan_error", {
      planId,
      message: "Plan orchestration failed.",
      code: "ORCHESTRATION_FAILED",
    });
    throw new Error("Plan orchestration failed.");
  }
}
