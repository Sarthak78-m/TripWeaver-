import type {
  AgentProvenance,
  AgentResponse,
  BudgetBreakdown,
  BudgetCounterProposal,
  BudgetPayload,
  Conflict,
  StayOption,
  StaysPayload,
  TripRequest,
} from "../types";

const BUDGET_AGENT_VERSION = "2.1.0";

export interface BudgetPassInput {
  request: TripRequest;
  pass1Responses?: AgentResponse<unknown>[];
  peerResponses?: AgentResponse<unknown>[];
  currency?: string;
  itineraryEstimate?: {
    activityDaily?: number;
    activitiesCost?: number;
    localTransfersCost?: number;
  };
  /** Ephemeral request-scoped abort/BYOK metadata; never logged or persisted. */
  signal?: AbortSignal;
  byokKey?: string;
}

interface DailyCostProfile {
  staysCostPerNight: number;
  culinaryDaily: number;
  mobilityDaily: number;
  activityDaily: number;
  selectedStay?: StayOption;
  allStayOptions: StayOption[];
}

function readNumericField(payload: unknown, keys: string[]): number | undefined {
  if (!payload || typeof payload !== "object") return undefined;
  const record = payload as Record<string, unknown>;
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
      return value;
    }
  }
  return undefined;
}

function isStaysPayload(payload: unknown): payload is StaysPayload {
  if (!payload || typeof payload !== "object") return false;
  const candidate = payload as Partial<StaysPayload>;
  return (
    typeof candidate.roomsNeeded === "number" &&
    Array.isArray(candidate.options)
  );
}

function deriveDailyCosts(input: BudgetPassInput): DailyCostProfile {
  const { request, itineraryEstimate } = input;
  const peerResponses = input.peerResponses ?? input.pass1Responses ?? [];
  const days = Math.max(1, request.days);
  const guests = Math.max(1, request.guests);

  const staysResponse = peerResponses.find((r) => r.agentId === "stays");
  const staysPayload =
    staysResponse && isStaysPayload(staysResponse.payload)
      ? staysResponse.payload
      : undefined;

  const allStayOptions = staysPayload?.options ?? [];
  const selectedStay = allStayOptions[0];
  const roomsNeeded = staysPayload?.roomsNeeded ?? Math.ceil(guests / 4);
  const staysCostPerNight = selectedStay
    ? selectedStay.pricePerNight * roomsNeeded
    : 4200 * roomsNeeded;

  const culinaryResponse = peerResponses.find((r) => r.agentId === "culinary");
  const culinaryDailyFromPayload = readNumericField(culinaryResponse?.payload, [
    "dailyCost",
    "culinaryDaily",
    "perDayCost",
  ]);
  const culinaryTotalFromPayload = readNumericField(culinaryResponse?.payload, [
    "estimatedCost",
    "totalCost",
    "cost",
  ]);
  const culinaryDaily =
    culinaryDailyFromPayload ??
    (culinaryTotalFromPayload !== undefined
      ? culinaryTotalFromPayload / days
      : guests * 650);

  const mobilityResponse = peerResponses.find((r) => r.agentId === "mobility");
  const mobilityDailyFromPayload = readNumericField(mobilityResponse?.payload, [
    "dailyCost",
    "mobilityDaily",
    "perDayCost",
  ]);
  const mobilityTotalFromPayload = readNumericField(mobilityResponse?.payload, [
    "estimatedCost",
    "totalCost",
    "roundTripCost",
    "cost",
  ]);
  const mobilityDaily =
    mobilityDailyFromPayload ??
    (mobilityTotalFromPayload !== undefined
      ? mobilityTotalFromPayload / days
      : guests > 4
        ? 3600
        : 2400);

  const itineraryResponse = peerResponses.find((r) => r.agentId === "itinerary");
  const activityDailyFromPayload = readNumericField(itineraryResponse?.payload, [
    "activityDaily",
    "dailyCost",
    "perDayCost",
  ]);
  const activityTotalFromPayload = readNumericField(itineraryResponse?.payload, [
    "estimatedCost",
    "activitiesCost",
    "totalCost",
    "cost",
  ]);

  const paceMultiplier =
    request.pace === "packed" ? 550 : request.pace === "relaxed" ? 250 : 400;
  const inputDaily =
    itineraryEstimate?.activityDaily ??
    (itineraryEstimate?.activitiesCost !== undefined ||
    itineraryEstimate?.localTransfersCost !== undefined
      ? ((itineraryEstimate.activitiesCost ?? 0) +
          (itineraryEstimate.localTransfersCost ?? 0)) /
        days
      : undefined);

  const activityDaily =
    activityDailyFromPayload ??
    (activityTotalFromPayload !== undefined
      ? activityTotalFromPayload / days
      : inputDaily ?? guests * paceMultiplier);

  return {
    staysCostPerNight,
    culinaryDaily,
    mobilityDaily,
    activityDaily,
    selectedStay,
    allStayOptions,
  };
}

function buildCounterProposal(
  total: number,
  budgetCap: number,
  guests: number,
  nights: number,
  currency: string,
  breakdown: BudgetBreakdown,
  profile: DailyCostProfile
): BudgetCounterProposal {
  let adjustedTotal = total;
  const changes: string[] = [];

  // 1. Reduce stay room tier if a cheaper matching stay option exists.
  if (profile.selectedStay && profile.allStayOptions.length > 1) {
    const cheapestStay = [...profile.allStayOptions].sort(
      (a, b) => a.totalStayCost - b.totalStayCost
    )[0];

    if (
      cheapestStay &&
      cheapestStay.id !== profile.selectedStay.id &&
      cheapestStay.totalStayCost < breakdown.stays
    ) {
      const staySavings = Math.round(breakdown.stays - cheapestStay.totalStayCost);
      adjustedTotal -= staySavings;
      changes.push(
        `Downgrade stay from ${profile.selectedStay.name} to ${cheapestStay.name} (-${currency} ${staySavings.toLocaleString("en-IN")} across ${nights} night(s)).`
      );
    }
  }

  // 2. Swap private vehicle mobility for rail/bus + local shuttle if still over cap.
  if (adjustedTotal > budgetCap && breakdown.mobility > 2500) {
    const maxMobilityReduction = Math.round(breakdown.mobility * 0.55);
    const mobilitySavings = Math.min(
      maxMobilityReduction,
      Math.max(1500, adjustedTotal - budgetCap)
    );
    adjustedTotal -= mobilitySavings;
    changes.push(
      `Swap private intercity cab for express rail/bus + local shuttle (-${currency} ${mobilitySavings.toLocaleString("en-IN")}).`
    );
  }

  // 3. Trim optional itinerary add-ons / premium dining extras if still over cap.
  if (adjustedTotal > budgetCap) {
    const remainingGap = adjustedTotal - budgetCap;
    adjustedTotal = Math.max(0, adjustedTotal - remainingGap);
    changes.push(
      `Trim optional paid excursions and switch to fixed-menu ${currency}-optimized meals (-${currency} ${remainingGap.toLocaleString("en-IN")}).`
    );
  }

  const finalAdjustedTotal = Math.min(Math.round(adjustedTotal), budgetCap);
  const adjustedPerPerson = Number(
    (finalAdjustedTotal / Math.max(1, guests)).toFixed(2)
  );

  return {
    adjustedTotal: finalAdjustedTotal,
    adjustedPerPerson,
    changes,
    rationale: `Reduces ${guests}-guest total from ${currency} ${total.toLocaleString("en-IN")} to ${currency} ${finalAdjustedTotal.toLocaleString("en-IN")} (within ${currency} ${budgetCap.toLocaleString("en-IN")} cap).`,
  };
}

export function buildFallbackBudgetPayload(
  request: TripRequest,
  currency = "INR"
): BudgetPayload {
  return {
    currency,
    total: 0,
    perPerson: 0,
    breakdown: { stays: 0, mobility: 0, culinary: 0, itinerary: 0 },
    overCap: false,
    variance: request.budgetCap ? -request.budgetCap : 0,
  };
}

export function applyBudgetCounterProposal(
  budgetResponse: AgentResponse<BudgetPayload>,
  budgetCap?: number
): AgentResponse<BudgetPayload> {
  if (!budgetResponse.payload?.overCap || !budgetResponse.payload.counterProposal) {
    return budgetResponse;
  }

  const prevPayload = budgetResponse.payload;
  const proposal = prevPayload.counterProposal!;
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

  return {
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
        typeof budgetCap === "number" && Number.isFinite(budgetCap)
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

export function collectPlanConflicts(
  responses: AgentResponse<unknown>[]
): Conflict[] {
  const seen = new Set<string>();
  const merged: Conflict[] = [];
  for (const response of responses) {
    for (const conflict of response.conflicts) {
      if (!seen.has(conflict.id)) {
        seen.add(conflict.id);
        merged.push(conflict);
      }
    }
  }
  return merged;
}

export async function runBudgetAgent(
  input: BudgetPassInput
): Promise<AgentResponse<BudgetPayload>> {
  const startMs = performance.now();
  const timestamp = new Date().toISOString();
  const { request, currency = "INR" } = input;
  const peerResponses = input.peerResponses ?? input.pass1Responses ?? [];
  const guests = Math.max(1, request.guests);
  const days = Math.max(1, request.days);
  const nights = Math.max(1, request.nights);

  const profile = deriveDailyCosts(input);

  const staysTotal = Math.round(nights * profile.staysCostPerNight);
  const culinaryTotal = Math.round(days * profile.culinaryDaily);
  const mobilityTotal = Math.round(days * profile.mobilityDaily);
  const itineraryTotal = Math.round(days * profile.activityDaily);

  const breakdown: BudgetBreakdown = {
    stays: staysTotal,
    mobility: mobilityTotal,
    culinary: culinaryTotal,
    itinerary: itineraryTotal,
  };

  const total = staysTotal + culinaryTotal + mobilityTotal + itineraryTotal;
  const perPerson = Number((total / guests).toFixed(2));

  const budgetCap = request.budgetCap;
  const hasCap = typeof budgetCap === "number" && Number.isFinite(budgetCap);
  const overCap = hasCap && total > budgetCap;
  const variance = hasCap ? Number((total - budgetCap).toFixed(2)) : 0;

  const conflicts: Conflict[] = [];
  let counterProposal: BudgetCounterProposal | undefined;

  if (overCap && typeof budgetCap === "number") {
    counterProposal = buildCounterProposal(
      total,
      budgetCap,
      guests,
      nights,
      currency,
      breakdown,
      profile
    );

    conflicts.push({
      id: "budget-over-cap",
      agentId: "budget",
      severity: "warning",
      code: "BUDGET_OVER_CAP",
      message: `Projected total ${currency} ${total.toLocaleString("en-IN")} (${currency} ${perPerson.toLocaleString("en-IN")}/guest) exceeds cap of ${currency} ${budgetCap.toLocaleString("en-IN")} by ${currency} ${variance.toLocaleString("en-IN")}.`,
      resolution: counterProposal.changes.join(" "),
    });
  }

  const constraintsApplied = [
    `currency:${currency}`,
    `guests:${guests}`,
    `days:${days}`,
    `nights:${nights}`,
    ...(hasCap ? [`budgetCap:${budgetCap}`] : []),
    ...peerResponses.map((r) => `reconciled:${r.agentId}`),
  ];

  const durationMs = Math.max(0, Math.round(performance.now() - startMs));
  const provenance: AgentProvenance[] = [
    {
      source: "tripweaver:budget-reconciler-v2",
      mode: "agent",
      version: BUDGET_AGENT_VERSION,
      durationMs,
      timestamp,
      confidence: 0.96,
    },
  ];

  return {
    agentId: "budget",
    status: conflicts.length > 0 ? "conflict" : "success",
    constraintsApplied,
    payload: {
      currency,
      total,
      perPerson,
      breakdown,
      overCap,
      variance,
      ...(counterProposal ? { counterProposal } : {}),
    },
    conflicts,
    provenance,
  };
}
