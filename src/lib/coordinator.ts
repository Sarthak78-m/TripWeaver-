import { runBudgetAgent } from "./agents/budgetAgent";
import { runStaysAgent } from "./agents/staysAgent";
import type {
  AgentId,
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

const COORDINATOR_VERSION = "2.1.0";
const DEFAULT_AGENT_TIMEOUT_MS = 8000;
const MAX_TRANSIENT_RETRIES = 1;

export interface OrchestratorRuntimeOpts {
  byokKey?: string;
  agentTimeoutMs?: number;
  applyCounterProposal?: boolean;
  onEvent?: (event: SSEEvent) => void;
}

type ProvenanceMode = "dynamic-mock" | "agent";

type ProvenanceWithMode = AgentProvenance & {
  mode: ProvenanceMode;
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
      mode,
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
  error: unknown,
  mode: ProvenanceMode = "agent",
  durationMs = 0
): AgentResponse<null> {
  const message =
    error instanceof Error ? error.message : "Agent execution degraded";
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
        message: `${agentId} agent degraded: ${message}`,
        resolution: "Fallback defaults applied; retry or inspect agent status.",
      },
    ],
    provenance: [
      makeProvenance(`tripweaver:${agentId}:fallback`, mode, 0.2, durationMs),
    ],
  };
}

async function runWithTimeout<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  agentId: AgentId
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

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
  }
}

async function executeAgentWithGuard(
  agentId: AgentId,
  mode: ProvenanceMode,
  timeoutMs: number,
  fn: (signal: AbortSignal) => Promise<AgentResponse<unknown>>
): Promise<AgentResponse<unknown>> {
  const startedAt = performance.now();
  let lastError: unknown;

  for (let attempt = 0; attempt <= MAX_TRANSIENT_RETRIES; attempt++) {
    try {
      const response = await runWithTimeout(fn, timeoutMs, agentId);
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
): Promise<
  AgentResponse<{
    origin: string;
    destination: string;
    recommendedMode: string;
    dailyCost: number;
    estimatedCost: number;
  }>
> {
  const multiRowVehicle = request.guests > 4;
  const recommendedMode = multiRowVehicle
    ? `7-seater MPV / SUV (${request.origin} <-> ${request.destination})`
    : `AC Sedan (${request.origin} <-> ${request.destination})`;
  const dailyCost = multiRowVehicle ? 3600 : 2500;
  const estimatedCost = dailyCost * request.days;

  return {
    agentId: "mobility",
    status: "success",
    constraintsApplied: [
      `origin:${request.origin}`,
      `destination:${request.destination}`,
      `guests:${request.guests}`,
      `days:${request.days}`,
    ],
    payload: {
      origin: request.origin,
      destination: request.destination,
      recommendedMode,
      dailyCost,
      estimatedCost,
    },
    conflicts: [],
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

function buildFallbackBudget(request: TripRequest): BudgetPayload {
  return {
    currency: "INR",
    total: 0,
    perPerson: 0,
    breakdown: { stays: 0, mobility: 0, culinary: 0, itinerary: 0 },
    overCap: false,
    variance: request.budgetCap ? -request.budgetCap : 0,
  };
}

export async function runTripOrchestrator(
  request: TripRequest,
  runtimeOpts?: OrchestratorRuntimeOpts
): Promise<PlanGenerateResult> {
  // Keep BYOK key strictly scoped to server execution; never persist or return it.
  const _hasByokInExecutionScope = Boolean(runtimeOpts?.byokKey?.trim());
  void _hasByokInExecutionScope;

  const timeoutMs =
    typeof runtimeOpts?.agentTimeoutMs === "number" &&
    Number.isFinite(runtimeOpts.agentTimeoutMs) &&
    runtimeOpts.agentTimeoutMs > 0
      ? runtimeOpts.agentTimeoutMs
      : DEFAULT_AGENT_TIMEOUT_MS;
  const applyCounterProposal = Boolean(runtimeOpts?.applyCounterProposal);

  const normalizedRequest = normalizeTripRequest(request);
  const emit = (event: SSEEvent) => {
    runtimeOpts?.onEvent?.(event);
  };

  // Pass 1: independent domain agents in parallel via Promise.allSettled
  const pass1Specs: {
    agentId: AgentId;
    mode: ProvenanceMode;
    run: (signal: AbortSignal) => Promise<AgentResponse<unknown>>;
  }[] = [
    {
      agentId: "destination",
      mode: "dynamic-mock",
      run: () => runMockDestinationAgent(normalizedRequest),
    },
    {
      agentId: "stays",
      mode: "agent",
      run: () => runStaysAgent(normalizedRequest),
    },
    {
      agentId: "culinary",
      mode: "dynamic-mock",
      run: () => runMockCulinaryAgent(normalizedRequest),
    },
    {
      agentId: "mobility",
      mode: "dynamic-mock",
      run: () => runMockMobilityAgent(normalizedRequest),
    },
  ];

  for (const spec of pass1Specs) {
    emit({
      type: "agent:progress",
      agentId: spec.agentId,
      status: "running",
      progress: 15,
      message: `[Pass 1] Running ${spec.agentId} agent...`,
      timestamp: new Date().toISOString(),
    });
  }

  const settledPass1 = await Promise.allSettled(
    pass1Specs.map(async (spec) => {
      const res = await executeAgentWithGuard(
        spec.agentId,
        spec.mode,
        timeoutMs,
        spec.run
      );
      const eventStatus: Exclude<AgentStatus, "conflict"> =
        res.status === "error" ? "error" : "success";
      emit({
        type: "agent:progress",
        agentId: res.agentId,
        status: eventStatus,
        progress: 100,
        message: `[Pass 1] Completed ${res.agentId} (${res.status}).`,
        timestamp: new Date().toISOString(),
      });
      for (const conflict of res.conflicts) {
        emit({
          type: "agent:conflict",
          agentId: res.agentId,
          conflict,
          timestamp: new Date().toISOString(),
        });
      }
      return res;
    })
  );

  const pass1Responses: AgentResponse<unknown>[] = settledPass1.map((settled, idx) =>
    settled.status === "fulfilled"
      ? settled.value
      : makeDegradedResponse(pass1Specs[idx].agentId, settled.reason, pass1Specs[idx].mode)
  );

  // Pass 2: itinerary sized to days/pace using Pass 1, then budget reconciliation
  emit({
    type: "agent:progress",
    agentId: "itinerary",
    status: "running",
    progress: 30,
    message: "[Pass 2] Building itinerary from Pass 1 outputs...",
    timestamp: new Date().toISOString(),
  });

  const itineraryResponse = await executeAgentWithGuard(
    "itinerary",
    "dynamic-mock",
    timeoutMs,
    () => runMockItineraryAgent(normalizedRequest, pass1Responses)
  );

  emit({
    type: "agent:progress",
    agentId: "itinerary",
    status: itineraryResponse.status === "error" ? "error" : "success",
    progress: 100,
    message: `[Pass 2] Completed itinerary (${itineraryResponse.status}).`,
    timestamp: new Date().toISOString(),
  });

  for (const conflict of itineraryResponse.conflicts) {
    emit({
      type: "agent:conflict",
      agentId: "itinerary",
      conflict,
      timestamp: new Date().toISOString(),
    });
  }

  emit({
    type: "agent:progress",
    agentId: "budget",
    status: "running",
    progress: 50,
    message: "[Pass 2] Reconciling costs against budgetCap...",
    timestamp: new Date().toISOString(),
  });

  let budgetResponse = (await executeAgentWithGuard(
    "budget",
    "agent",
    timeoutMs,
    () =>
      runBudgetAgent({
        request: normalizedRequest,
        pass1Responses: [...pass1Responses, itineraryResponse],
      })
  )) as AgentResponse<BudgetPayload | null>;

  if (
    applyCounterProposal &&
    budgetResponse.payload?.overCap &&
    budgetResponse.payload.counterProposal
  ) {
    const prevPayload = budgetResponse.payload;
    const proposal = prevPayload.counterProposal!;
    const budgetCap = normalizedRequest.budgetCap;
    const resolvedVariance =
      typeof budgetCap === "number" && Number.isFinite(budgetCap)
        ? Number((proposal.adjustedTotal - budgetCap).toFixed(2))
        : 0;

    const resolutionConflict: Conflict = {
      id: "budget-counter-proposal-applied",
      agentId: "budget",
      severity: "info",
      code: "BUDGET_COUNTER_PROPOSAL_APPLIED",
      message: `Counter-proposal applied: reduced total from ${prevPayload.currency} ${prevPayload.total.toLocaleString("en-IN")} to ${prevPayload.currency} ${proposal.adjustedTotal.toLocaleString("en-IN")}.`,
      resolution: proposal.changes.join(" "),
    };

    budgetResponse = {
      ...budgetResponse,
      status: "success",
      constraintsApplied: [
        ...budgetResponse.constraintsApplied,
        "counterProposalApplied:true",
      ],
      payload: {
        ...prevPayload,
        total: proposal.adjustedTotal,
        perPerson: proposal.adjustedPerPerson,
        overCap:
          typeof budgetCap === "number"
            ? proposal.adjustedTotal > budgetCap
            : false,
        variance: resolvedVariance,
      },
      conflicts: [
        ...budgetResponse.conflicts.filter((c) => c.code !== "BUDGET_OVER_CAP"),
        resolutionConflict,
      ],
    };
  }

  emit({
    type: "agent:progress",
    agentId: "budget",
    status: budgetResponse.status === "error" ? "error" : "success",
    progress: 100,
    message: `[Pass 2] Completed budget (${budgetResponse.status}).`,
    timestamp: new Date().toISOString(),
  });

  for (const conflict of budgetResponse.conflicts) {
    emit({
      type: "agent:conflict",
      agentId: "budget",
      conflict,
      timestamp: new Date().toISOString(),
    });
  }

  const responses: AgentResponse<unknown>[] = [
    ...pass1Responses,
    itineraryResponse,
    budgetResponse,
  ];
  const conflicts: Conflict[] = responses.flatMap((r) => r.conflicts);
  const reconciledBudget =
    budgetResponse.payload ?? buildFallbackBudget(normalizedRequest);

  const result: PlanGenerateResult = {
    planId: crypto.randomUUID(),
    generatedAt: new Date().toISOString(),
    requestEcho: normalizedRequest,
    responses,
    conflicts,
    reconciledBudget,
  };

  emit({
    type: "agent:complete",
    result,
    timestamp: new Date().toISOString(),
  });

  return result;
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
