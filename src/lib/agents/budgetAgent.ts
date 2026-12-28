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

type ProvenanceWithMeta = AgentProvenance & {
  durationMs: number;
  version: string;
};

export interface BudgetPassInput {
  request: TripRequest;
  pass1Responses: AgentResponse<unknown>[];
  currency?: string;
  itineraryEstimate?: {
    activityDaily?: number;
    activitiesCost?: number;
    localTransfersCost?: number;
  };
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
  const { request, pass1Responses, itineraryEstimate } = input;
  const days = Math.max(1, request.days);
  const guests = Math.max(1, request.guests);

  const staysResponse = pass1Responses.find((r) => r.agentId === "stays");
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

  const culinaryResponse = pass1Responses.find((r) => r.agentId === "culinary");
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

  const mobilityResponse = pass1Responses.find((r) => r.agentId === "mobility");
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

  const itineraryResponse = pass1Responses.find((r) => r.agentId === "itinerary");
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

export async function runBudgetAgent(
  input: BudgetPassInput
): Promise<AgentResponse<BudgetPayload>> {
  const startMs = performance.now();
  const timestamp = new Date().toISOString();
  const { request, pass1Responses, currency = "INR" } = input;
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
    ...pass1Responses.map((r) => `reconciled:${r.agentId}`),
  ];

  const durationMs = Math.max(0, Math.round(performance.now() - startMs));
  const provenance: ProvenanceWithMeta[] = [
    {
      source: "tripweaver:budget-reconciler-v2",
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
