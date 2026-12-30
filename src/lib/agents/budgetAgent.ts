import type {
  AgentProvenance,
  AgentResponse,
  BudgetBreakdown,
  BudgetCounterProposal,
  BudgetPayload,
  BudgetTierId,
  BudgetTierOption,
  Conflict,
  StayOption,
  StaysPayload,
  TransitFareOption,
  TransitModeCategory,
  TransportModePreference,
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
  roomsNeeded: number;
  transitOptions: TransitFareOption[];
  requestedTransitMode?: TransportModePreference;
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
  const mobilityPayloadObj =
    mobilityResponse?.payload && typeof mobilityResponse.payload === "object"
      ? (mobilityResponse.payload as Record<string, unknown>)
      : undefined;
  const transitOptions = Array.isArray(mobilityPayloadObj?.transitOptions)
    ? (mobilityPayloadObj.transitOptions as TransitFareOption[])
    : [];
  const requestedTransitMode =
    typeof mobilityPayloadObj?.requestedMode === "string"
      ? (mobilityPayloadObj.requestedMode as TransportModePreference)
      : request.transportMode;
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
    roomsNeeded,
    transitOptions,
    requestedTransitMode,
  };
}

function buildBudgetTiers(input: {
  guests: number;
  days: number;
  nights: number;
  baseStays: number;
  baseMobility: number;
  baseCulinary: number;
  baseItinerary: number;
  profile: DailyCostProfile;
}): BudgetTierOption[] {
  const { guests, nights, baseStays, baseMobility, baseCulinary, baseItinerary, profile } = input;
  const sortedStays = [...profile.allStayOptions].sort(
    (a, b) => a.totalStayCost - b.totalStayCost
  );

  const budgetStay = sortedStays[0];
  const comfortStay =
    profile.selectedStay ??
    sortedStays[Math.min(1, sortedStays.length - 1)] ??
    budgetStay;
  const premiumStay = sortedStays[sortedStays.length - 1] ?? comfortStay;

  const isModeLocked =
    profile.requestedTransitMode !== undefined &&
    profile.requestedTransitMode !== "any";
  const busOpt = profile.transitOptions.find((o) => o.mode === "bus");
  const trainOpt = profile.transitOptions.find((o) => o.mode === "train");
  const flightOpt = profile.transitOptions.find((o) => o.mode === "flight");
  const firstOpt = profile.transitOptions[0];

  const resolveTransitForTier = (
    tier: BudgetTierId
  ): { cost: number; mode: TransitModeCategory; label: string } => {
    if (isModeLocked && firstOpt) {
      return {
        cost: Math.round(firstOpt.totalTransitCost),
        mode: firstOpt.mode,
        label: firstOpt.label,
      };
    }
    if (tier === "budget") {
      const opt = busOpt ?? trainOpt ?? firstOpt;
      if (opt) {
        return {
          cost: Math.round(opt.totalTransitCost),
          mode: opt.mode,
          label: opt.label,
        };
      }
      return {
        cost: Math.round(baseMobility * 0.8),
        mode: "bus",
        label: "Bus / Economy Rail",
      };
    }
    if (tier === "comfort") {
      const opt = trainOpt ?? busOpt ?? firstOpt;
      if (opt) {
        return {
          cost: Math.round(opt.totalTransitCost),
          mode: opt.mode,
          label: opt.label,
        };
      }
      return {
        cost: Math.round(baseMobility),
        mode: "train",
        label: "AC Train / Private Transfer",
      };
    }
    if (flightOpt) {
      return {
        cost: Math.round(flightOpt.totalTransitCost),
        mode: flightOpt.mode,
        label: flightOpt.label,
      };
    }
    return {
      cost: Math.round(baseMobility * 1.45),
      mode: firstOpt?.mode ?? "car",
      label: firstOpt ? `${firstOpt.label} (Priority)` : "Flight + Private Transfer",
    };
  };

  const tierDefinitions: Array<{
    id: BudgetTierId;
    label: string;
    tagline: string;
    stayOpt?: StayOption;
    stayMultiplier: number;
    culinaryMultiplier: number;
    itineraryMultiplier: number;
    recommended?: boolean;
    highlights: string[];
  }> = [
    {
      id: "budget",
      label: "Value / Budget",
      tagline: "Smart essentials with economical intercity transit and cozy rooms.",
      stayOpt: budgetStay,
      stayMultiplier: 0.78,
      culinaryMultiplier: 0.85,
      itineraryMultiplier: 0.85,
      highlights: [
        "Economy coach or sleeper rail fares",
        "Value multi-room family stay",
        "Local dining thalis & self-paced sightseeing",
      ],
    },
    {
      id: "comfort",
      label: "Balanced / Comfort",
      tagline: "Recommended balance of comfort, convenient transit, and verified stays.",
      stayOpt: comfortStay,
      stayMultiplier: 1,
      culinaryMultiplier: 1,
      itineraryMultiplier: 1,
      recommended: true,
      highlights: [
        "AC rail or private highway comfort",
        `${profile.roomsNeeded} matched family-split room(s)`,
        "Curated local dining & relaxed sightseeing pace",
      ],
    },
    {
      id: "premium",
      label: "Premium",
      tagline: "Fastest air/hub connections, top-rated resort stay, and private cab.",
      stayOpt: premiumStay,
      stayMultiplier: 1.32,
      culinaryMultiplier: 1.25,
      itineraryMultiplier: 1.25,
      highlights: [
        "Priority flight + private station/airport pickup",
        "Highest-rated resort suite or villa tier",
        "Private chauffeur transfers & guided experiences",
      ],
    },
  ];

  return tierDefinitions.map((def) => {
    const rawStayCost = def.stayOpt
      ? def.stayOpt.pricePerNight * profile.roomsNeeded * nights
      : Math.round(baseStays * def.stayMultiplier);
    const staysCost =
      def.id === "budget" && def.stayOpt && def.stayOpt.id === comfortStay?.id
        ? Math.round(rawStayCost * 0.82)
        : def.id === "premium" && def.stayOpt && def.stayOpt.id === comfortStay?.id
          ? Math.round(rawStayCost * 1.25)
          : Math.round(rawStayCost);

    const transit = resolveTransitForTier(def.id);
    const culinaryCost = Math.round(baseCulinary * def.culinaryMultiplier);
    const itineraryCost = Math.round(baseItinerary * def.itineraryMultiplier);
    const tierTotal = staysCost + transit.cost + culinaryCost + itineraryCost;
    const perPerson = Number((tierTotal / Math.max(1, guests)).toFixed(2));

    return {
      id: def.id,
      label: def.label,
      tagline: def.tagline,
      transitMode: transit.mode,
      transitModeLabel: transit.label,
      stayLabel:
        def.stayOpt?.name ??
        (def.id === "budget"
          ? "Value Guest Stay"
          : def.id === "premium"
            ? "Signature Resort Stay"
            : "Comfort Family Stay"),
      total: tierTotal,
      perPerson,
      breakdown: {
        stays: staysCost,
        mobility: transit.cost,
        culinary: culinaryCost,
        itinerary: itineraryCost,
      },
      highlights: def.highlights,
      ...(def.recommended ? { recommended: true } : {}),
    };
  });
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

  const baseStaysTotal = Math.round(nights * profile.staysCostPerNight);
  const baseCulinaryTotal = Math.round(days * profile.culinaryDaily);
  const baseMobilityTotal = Math.round(days * profile.mobilityDaily);
  const baseItineraryTotal = Math.round(days * profile.activityDaily);

  const budgetCap = request.budgetCap;
  const hasCap = typeof budgetCap === "number" && Number.isFinite(budgetCap);
  const requestedTier = request.budgetTier;

  const generatedTiers = buildBudgetTiers({
    guests,
    days,
    nights,
    baseStays: baseStaysTotal,
    baseMobility: baseMobilityTotal,
    baseCulinary: baseCulinaryTotal,
    baseItinerary: baseItineraryTotal,
    profile,
  });

  const matchedRequestedTier = requestedTier
    ? generatedTiers.find((t) => t.id === requestedTier)
    : undefined;

  const breakdown: BudgetBreakdown = matchedRequestedTier
    ? matchedRequestedTier.breakdown
    : {
        stays: baseStaysTotal,
        mobility: baseMobilityTotal,
        culinary: baseCulinaryTotal,
        itinerary: baseItineraryTotal,
      };

  const total =
    breakdown.stays +
    breakdown.mobility +
    breakdown.culinary +
    breakdown.itinerary;
  const perPerson = Number((total / guests).toFixed(2));

  // Return 3 suggested budget tiers ONLY when user did not supply a cap or explicit tier.
  const shouldSuggestTiers = !hasCap && !requestedTier;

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
    ...(requestedTier ? [`budgetTier:${requestedTier}`] : []),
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
      ...(requestedTier ? { selectedTier: requestedTier } : {}),
      ...(shouldSuggestTiers ? { tierOptions: generatedTiers } : {}),
      ...(counterProposal ? { counterProposal } : {}),
    },
    conflicts,
    provenance,
  };
}
