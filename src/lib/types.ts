export type AgentId =
  | "destination"
  | "stays"
  | "culinary"
  | "mobility"
  | "itinerary"
  | "budget";

export type AgentStatus = "pending" | "running" | "success" | "conflict" | "error";

export type DietaryPreference = string[] | string;

export type Amenity = string;

export type TripPace = "relaxed" | "balanced" | "packed";

export type TransportModePreference =
  | "any"
  | "bus"
  | "travels"
  | "train"
  | "flight"
  | "car";

export type TransitModeCategory = "bus" | "train" | "flight" | "car";

export type BudgetTierId = "budget" | "comfort" | "premium";

export interface ByokProviderRef {
  provider: string;
  model?: string;
}

export interface AgentExecutionContext {
  /** Strictly ephemeral in-memory BYOK key — never log, persist, or serialize. */
  byokKey?: string;
  byokProvider?: ByokProviderRef;
  timeoutMs?: number;
  signal?: AbortSignal;
  allowLiveLlm?: boolean;
}

export type ConflictSeverity = "info" | "warning" | "blocking";

export interface Conflict {
  id: string;
  agentId: AgentId;
  severity: ConflictSeverity;
  code: string;
  message: string;
  resolution?: string;
}

export interface AgentProvenance {
  source: string;
  timestamp: string;
  confidence?: number;
  url?: string;
  mode?: string;
  durationMs?: number;
  version?: string;
}

export interface AgentResponse<T> {
  agentId: AgentId;
  status: AgentStatus;
  constraintsApplied: string[];
  payload: T;
  conflicts: Conflict[];
  provenance: AgentProvenance[];
}

export interface TripRequest {
  origin: string;
  destination: string;
  days: number;
  nights: number;
  guests: number;
  dietary: DietaryPreference;
  amenities: string[];
  budgetCap?: number;
  pace?: TripPace;
  transportMode?: TransportModePreference;
  budgetTier?: BudgetTierId;
  /** Provider metadata only — never store or forward raw API key strings here. */
  byokProvider?: ByokProviderRef;
}

export interface TransitFareOption {
  mode: TransitModeCategory;
  label: string;
  operatorOrService: string;
  serviceClass: string;
  directAvailable: boolean;
  nearestHub?: string;
  hubTransferNote?: string;
  departureWindow: string;
  arrivalWindow: string;
  durationMinutes: number;
  farePerGuestOneWay: number;
  farePerGuestRoundTrip: number;
  totalGroupRoundTrip: number;
  localTransferAllowance: number;
  totalTransitCost: number;
  currency: string;
  notes?: string;
}

export interface BudgetTierOption {
  id: BudgetTierId;
  label: string;
  tagline: string;
  transitMode: TransitModeCategory;
  transitModeLabel: string;
  stayLabel: string;
  total: number;
  perPerson: number;
  breakdown: BudgetBreakdown;
  highlights: string[];
  recommended?: boolean;
}

export interface StayOption {
  id: string;
  name: string;
  location: string;
  pricePerNight: number;
  totalStayCost: number;
  maxGuestsPerRoom: number;
  amenities: string[];
  available: boolean;
  notes?: string;
}

export interface StaysPayload {
  roomsNeeded: number;
  maxOccupancyPerRoom: number;
  options: StayOption[];
  familySplitNote: string;
  matchedAmenities: string[];
  unmatchedAmenities: string[];
}

export interface BudgetBreakdown {
  stays: number;
  mobility: number;
  culinary: number;
  itinerary: number;
  buffer?: number;
}

export interface BudgetCounterProposal {
  adjustedTotal: number;
  adjustedPerPerson: number;
  changes: string[];
  rationale: string;
}

export interface BudgetPayload {
  currency: string;
  total: number;
  perPerson: number;
  breakdown: BudgetBreakdown;
  overCap: boolean;
  variance: number;
  selectedTier?: BudgetTierId;
  tierOptions?: BudgetTierOption[];
  counterProposal?: BudgetCounterProposal;
}

export interface PlanGenerateResult {
  planId: string;
  generatedAt: string;
  requestEcho: TripRequest;
  responses: AgentResponse<unknown>[];
  conflicts: Conflict[];
  reconciledBudget: BudgetPayload;
}

export type Pass1AgentOverride = (
  request: TripRequest,
  context?: AgentExecutionContext
) => Promise<AgentResponse<unknown>>;

export type ItineraryAgentOverride = (
  request: TripRequest,
  pass1Responses: AgentResponse<unknown>[],
  context?: AgentExecutionContext
) => Promise<AgentResponse<unknown>>;

export type BudgetAgentOverride = (
  input: {
    request: TripRequest;
    pass1Responses: AgentResponse<unknown>[];
    currency?: string;
  },
  context?: AgentExecutionContext
) => Promise<AgentResponse<unknown>>;

export interface AgentOverrides {
  destination?: Pass1AgentOverride;
  stays?: Pass1AgentOverride;
  culinary?: Pass1AgentOverride;
  mobility?: Pass1AgentOverride;
  itinerary?: ItineraryAgentOverride;
  budget?: BudgetAgentOverride;
}

export type SSEEvent =
  | {
      type: "agent:progress";
      agentId: AgentId;
      status: Exclude<AgentStatus, "conflict">;
      progress: number;
      message: string;
      timestamp: string;
    }
  | {
      type: "agent:conflict";
      agentId: AgentId;
      conflict: Conflict;
      timestamp: string;
    }
  | {
      type: "agent:complete";
      result: PlanGenerateResult;
      timestamp: string;
    };
