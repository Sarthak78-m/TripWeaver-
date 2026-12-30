"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import { TripMap, type TripMapStop } from "@/components/TripMap";
import type {
  AgentId,
  AgentResponse,
  AgentStatus,
  BudgetPayload,
  BudgetTierOption,
  Conflict,
  PlanGenerateResult,
  StayOption,
  StaysPayload,
  TransitFareOption,
  TransportModePreference,
  TripPace,
} from "@/lib/types";

const PLAN_STORAGE_PREFIX = "tripweaver:plan:";
const AGENT_ORDER: AgentId[] = [
  "destination",
  "stays",
  "culinary",
  "mobility",
  "itinerary",
  "budget",
];

const TOPIC_LABELS: Record<string, string> = {
  destination: "Destination",
  stays: "Accommodation",
  culinary: "Dining",
  mobility: "Transport",
  itinerary: "Itinerary",
  budget: "Budget",
};

const AMENITY_LABELS: Record<string, string> = {
  ac: "AC",
  wifi: "Wi-Fi",
  tv: "TV",
};

function formatAmenityLabel(amenity: string): string {
  const key = amenity.trim().toLowerCase();
  if (AMENITY_LABELS[key]) return AMENITY_LABELS[key];
  return key.charAt(0).toUpperCase() + key.slice(1);
}

function formatReadableDate(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

type LoadState =
  | { status: "loading" }
  | {
      status: "ready";
      result: PlanGenerateResult;
    }
  | { status: "missing"; reason: string }
  | { status: "corrupt"; reason: string }
  | { status: "unavailable"; reason: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function safeDecodeId(rawId: string): string | null {
  try {
    const decoded = decodeURIComponent(rawId).trim();
    return decoded.length > 0 ? decoded : null;
  } catch {
    return null;
  }
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isAgentResponseLike(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.agentId === "string" &&
    typeof value.status === "string" &&
    Array.isArray(value.constraintsApplied) &&
    Array.isArray(value.conflicts) &&
    Array.isArray(value.provenance)
  );
}

function isBudgetPayload(value: unknown): value is BudgetPayload {
  if (!isRecord(value)) return false;
  if (
    typeof value.currency !== "string" ||
    !isFiniteNumber(value.total) ||
    !isFiniteNumber(value.perPerson) ||
    typeof value.overCap !== "boolean" ||
    !isFiniteNumber(value.variance) ||
    !isRecord(value.breakdown)
  ) {
    return false;
  }
  const b = value.breakdown;
  return (
    isFiniteNumber(b.stays) &&
    isFiniteNumber(b.mobility) &&
    isFiniteNumber(b.culinary) &&
    isFiniteNumber(b.itinerary) &&
    (b.buffer === undefined || isFiniteNumber(b.buffer))
  );
}

function stripUnexpectedCredentials(
  result: PlanGenerateResult,
): PlanGenerateResult {
  const safeEcho = { ...result.requestEcho } as Record<string, unknown>;
  delete safeEcho.byokKey;
  delete safeEcho.apiKey;
  delete safeEcho.token;
  delete safeEcho.secret;
  return {
    ...result,
    requestEcho: safeEcho as unknown as PlanGenerateResult["requestEcho"],
  };
}

function isPlanGenerateResult(value: unknown): value is PlanGenerateResult {
  if (!isRecord(value)) return false;
  return (
    typeof value.planId === "string" &&
    value.planId.trim().length > 0 &&
    typeof value.generatedAt === "string" &&
    isRecord(value.requestEcho) &&
    typeof value.requestEcho.destination === "string" &&
    isFiniteNumber(value.requestEcho.days) &&
    value.requestEcho.days >= 1 &&
    isFiniteNumber(value.requestEcho.nights) &&
    value.requestEcho.nights >= 0 &&
    isFiniteNumber(value.requestEcho.guests) &&
    value.requestEcho.guests >= 1 &&
    Array.isArray(value.requestEcho.amenities) &&
    Array.isArray(value.responses) &&
    value.responses.every(isAgentResponseLike) &&
    Array.isArray(value.conflicts) &&
    isBudgetPayload(value.reconciledBudget)
  );
}

function isStaysPayload(value: unknown): value is StaysPayload {
  return (
    isRecord(value) &&
    typeof value.roomsNeeded === "number" &&
    Array.isArray(value.options)
  );
}

interface DestinationPayloadShape {
  destination: string;
  highlights: string[];
  suitabilityNote: string;
  weatherAdvisory?: string;
  coordinates?: { lat: number; lng: number };
  clusters?: Array<{
    id: string;
    name: string;
    center?: { lat: number; lng: number };
    attractions?: Array<{
      name: string;
      coordinates?: { lat: number; lng: number };
    }>;
  }>;
}

function isDestinationPayload(value: unknown): value is DestinationPayloadShape {
  return (
    isRecord(value) &&
    typeof value.destination === "string" &&
    Array.isArray(value.highlights)
  );
}

interface CulinaryPayloadShape {
  dietary: string[];
  venues: string[];
  dailyCost: number;
  estimatedCost: number;
}

function isCulinaryPayload(value: unknown): value is CulinaryPayloadShape {
  return (
    isRecord(value) &&
    Array.isArray(value.venues) &&
    typeof value.estimatedCost === "number"
  );
}

interface MobilityPayloadShape {
  origin: string;
  destination: string;
  recommendedMode: string;
  requestedMode?: TransportModePreference;
  selectedFareMode?: string;
  transitOptions?: TransitFareOption[];
  dailyCost: number;
  estimatedCost: number;
  destinationCoordinates?: { lat: number; lng: number };
  distanceFromOriginKm?: number | null;
  transitWindows?: Array<{
    legType: string;
    durationMinutes: number;
  }>;
}

function isMobilityPayload(value: unknown): value is MobilityPayloadShape {
  return (
    isRecord(value) &&
    typeof value.recommendedMode === "string" &&
    typeof value.estimatedCost === "number"
  );
}

interface ItineraryDayShape {
  day: number;
  title: string;
  activities: string[];
  weatherNote?: string;
  blocks?: Array<{
    startTime: string;
    endTime: string;
    type: string;
    title: string;
    location?: string;
  }>;
}

interface ItineraryPayloadShape {
  pace: TripPace;
  days: ItineraryDayShape[];
  activityDaily: number;
  estimatedCost: number;
  weatherAdvisory?: string;
}

function isItineraryPayload(value: unknown): value is ItineraryPayloadShape {
  return (
    isRecord(value) &&
    Array.isArray(value.days) &&
    typeof value.estimatedCost === "number"
  );
}

function formatInr(amount: number, currency = "INR"): string {
  const rounded = Number.isInteger(amount) ? amount : Math.round(amount);
  if (currency === "INR") {
    return `₹${rounded.toLocaleString("en-IN")}`;
  }
  return `${currency} ${rounded.toLocaleString("en-IN")}`;
}

function formatVariance(variance: number, currency = "INR"): string {
  const prefix = variance > 0 ? "+" : variance < 0 ? "-" : "";
  return `${prefix}${formatInr(Math.abs(variance), currency)}`;
}

function adaptBusCompleteToPlanResult(
  complete: Record<string, unknown>,
  fallbackPlanId: string
): PlanGenerateResult | null {
  const planId =
    typeof complete.planId === "string" && complete.planId.trim()
      ? complete.planId
      : fallbackPlanId;
  const agents = isRecord(complete.agents) ? complete.agents : null;
  if (!agents) return null;

  const provenanceList = Array.isArray(complete.provenance)
    ? complete.provenance
    : [];

  const responses: AgentResponse<unknown>[] = AGENT_ORDER.flatMap((agentId) => {
    const entry = agents[agentId];
    if (!isRecord(entry)) return [];

    let payload = entry.payload;
    if (agentId === "culinary" && isRecord(payload)) {
      const rawVenues = Array.isArray(payload.venues) ? payload.venues : [];
      const venues = rawVenues.map((v) =>
        typeof v === "string"
          ? v
          : isRecord(v) && typeof v.name === "string"
            ? `${v.name}${typeof v.kitchenType === "string" ? ` (${v.kitchenType})` : ""}`
            : String(v)
      );
      payload = {
        ...payload,
        dietary: Array.isArray(payload.dietary)
          ? payload.dietary
          : Array.isArray(payload.requestedDietary)
            ? payload.requestedDietary
            : ["veg"],
        venues,
      };
    }

    return [
      {
        agentId,
        status: (typeof entry.status === "string"
          ? entry.status
          : "success") as AgentStatus,
        constraintsApplied: Array.isArray(entry.constraintsApplied)
          ? (entry.constraintsApplied as string[])
          : [],
        payload,
        conflicts: Array.isArray(entry.conflicts)
          ? (entry.conflicts as Conflict[])
          : [],
        provenance: provenanceList
          .filter((p) => isRecord(p) && p.agentId === agentId)
          .map((p) => {
            const rec = p as Record<string, unknown>;
            return {
              source: String(rec.source ?? "tripweaver"),
              timestamp: String(rec.timestamp ?? new Date().toISOString()),
              ...(isFiniteNumber(rec.confidence)
                ? { confidence: rec.confidence }
                : {}),
              ...(isFiniteNumber(rec.durationMs)
                ? { durationMs: rec.durationMs }
                : {}),
              ...(typeof rec.mode === "string" ? { mode: rec.mode } : {}),
            };
          }),
      },
    ];
  });

  const itineraryDays = isRecord(complete.itinerary) && Array.isArray(complete.itinerary.days)
    ? complete.itinerary.days.length
    : 3;
  const staysPayload = isRecord(agents.stays) && isRecord(agents.stays.payload)
    ? agents.stays.payload
    : null;
  const mobilityPayload =
    isRecord(agents.mobility) && isRecord(agents.mobility.payload)
      ? agents.mobility.payload
      : null;
  const culinaryPayload =
    isRecord(agents.culinary) && isRecord(agents.culinary.payload)
      ? agents.culinary.payload
      : null;

  const reconciledBudget: BudgetPayload = isBudgetPayload(complete.reconciledBudget)
    ? complete.reconciledBudget
    : {
        currency: "INR",
        total: 0,
        perPerson: 0,
        breakdown: { stays: 0, mobility: 0, culinary: 0, itinerary: 0 },
        overCap: false,
        variance: 0,
      };

  const result: PlanGenerateResult = {
    planId,
    generatedAt: new Date().toISOString(),
    requestEcho: {
      origin:
        typeof mobilityPayload?.origin === "string"
          ? mobilityPayload.origin
          : "Origin",
      destination:
        typeof complete.destination === "string"
          ? complete.destination
          : "Destination",
      days: itineraryDays,
      nights: Math.max(0, itineraryDays - 1),
      guests:
        staysPayload && isFiniteNumber(staysPayload.roomsNeeded)
          ? staysPayload.roomsNeeded > 1
            ? 5
            : 2
          : 2,
      dietary: Array.isArray(culinaryPayload?.requestedDietary)
        ? (culinaryPayload.requestedDietary as string[])
        : ["veg"],
      amenities: [],
      pace:
        isRecord(complete.itinerary) &&
        (complete.itinerary.pace === "relaxed" ||
          complete.itinerary.pace === "balanced" ||
          complete.itinerary.pace === "packed")
          ? complete.itinerary.pace
          : "balanced",
    },
    responses,
    conflicts: Array.isArray(complete.unresolvedConflicts)
      ? (complete.unresolvedConflicts as Conflict[])
      : [],
    reconciledBudget,
  };

  return stripUnexpectedCredentials(result);
}

export default function PlanDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id: rawId } = use(params);
  const decodedId = safeDecodeId(rawId);
  const [loadState, setLoadState] = useState<LoadState>({ status: "loading" });
  const [reconciling, setReconciling] = useState(false);
  const [reconcileError, setReconcileError] = useState<string | null>(null);
  const [selectedMapDay, setSelectedMapDay] = useState<number | null>(null);

  useEffect(() => {
    if (!decodedId) {
      setLoadState({
        status: "missing",
        reason: "The requested plan identifier is empty or malformed.",
      });
      return;
    }

    let rawStored: string | null = null;
    try {
      if (typeof window !== "undefined" && window.sessionStorage) {
        rawStored = window.sessionStorage.getItem(
          `${PLAN_STORAGE_PREFIX}${decodedId}`,
        );
      }
    } catch {
      rawStored = null;
    }

    if (rawStored) {
      try {
        const parsed: unknown = JSON.parse(rawStored);
        if (isRecord(parsed) && "result" in parsed) {
          const candidateResult = parsed.result;
          if (
            isPlanGenerateResult(candidateResult) &&
            candidateResult.planId === decodedId
          ) {
            setLoadState({
              status: "ready",
              result: stripUnexpectedCredentials(candidateResult),
            });
            return;
          }
        }

        if (isPlanGenerateResult(parsed) && parsed.planId === decodedId) {
          setLoadState({
            status: "ready",
            result: stripUnexpectedCredentials(parsed),
          });
          return;
        }

        setLoadState({
          status: "corrupt",
          reason: "The saved data for this travel plan is invalid or incomplete.",
        });
        return;
      } catch {
        setLoadState({
          status: "corrupt",
          reason: "The saved data for this travel plan could not be read.",
        });
        return;
      }
    }

    // Fallback: replay/stream from GET /api/plans/[id]/stream (supports Last-Event-ID).
    const controller = new AbortController();
    let lastSeq: string | null = null;

    async function hydrateFromPlanStream(planId: string) {
      try {
        const res = await fetch(
          `/api/plans/${encodeURIComponent(planId)}/stream${
            lastSeq ? `?lastEventId=${encodeURIComponent(lastSeq)}` : ""
          }`,
          {
            headers: {
              Accept: "text/event-stream",
              ...(lastSeq ? { "Last-Event-ID": lastSeq } : {}),
            },
            signal: controller.signal,
            cache: "no-store",
          }
        );

        if (!res.ok || !res.body) {
          setLoadState({
            status: "missing",
            reason:
              "We could not find this travel plan in your browser session or active server stream.",
          });
          return;
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder("utf-8");
        let buffer = "";
        let hydrated: PlanGenerateResult | null = null;

        const processBlock = (block: string) => {
          const lines = block.split("\n");
          let frameId: string | null = null;
          const dataLines: string[] = [];
          for (const rawLine of lines) {
            const line = rawLine.trimEnd();
            if (!line || line.startsWith(":")) continue;
            if (line.startsWith("id:")) frameId = line.slice(3).trim();
            else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
          }
          if (frameId) lastSeq = frameId;
          if (dataLines.length === 0) return;

          try {
            const env = JSON.parse(dataLines.join("\n")) as {
              type?: string;
              data?: unknown;
            };
            if (env.type === "plan_complete" && isRecord(env.data)) {
              hydrated = adaptBusCompleteToPlanResult(env.data, planId);
            }
          } catch {
            // Ignore malformed frame.
          }
        };

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
          let idx = buffer.indexOf("\n\n");
          while (idx !== -1) {
            const block = buffer.slice(0, idx);
            buffer = buffer.slice(idx + 2);
            if (block.trim()) processBlock(block);
            idx = buffer.indexOf("\n\n");
          }
        }
        if (buffer.trim()) processBlock(buffer);

        if (hydrated) {
          try {
            window.sessionStorage?.setItem(
              `${PLAN_STORAGE_PREFIX}${planId}`,
              JSON.stringify({ result: hydrated })
            );
          } catch {
            // Ignore storage write errors.
          }
          setLoadState({ status: "ready", result: hydrated });
          return;
        }

        setLoadState({
          status: "missing",
          reason:
            "We could not find this travel plan in your current browser session.",
        });
      } catch {
        if (!controller.signal.aborted) {
          setLoadState({
            status: "missing",
            reason:
              "We could not find this travel plan in your current browser session.",
          });
        }
      }
    }

    void hydrateFromPlanStream(decodedId);
    return () => controller.abort();
  }, [decodedId]);

  async function handleSelectBudgetTier(tier: BudgetTierOption) {
    if (loadState.status !== "ready" || reconciling) return;
    setReconciling(true);
    setReconcileError(null);

    try {
      const currentReq = loadState.result.requestEcho;
      const res = await fetch("/api/plans/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          origin: currentReq.origin,
          destination: currentReq.destination,
          days: currentReq.days,
          nights: currentReq.nights,
          guests: currentReq.guests,
          dietary: currentReq.dietary,
          amenities: currentReq.amenities,
          ...(currentReq.pace ? { pace: currentReq.pace } : {}),
          transportMode:
            currentReq.transportMode && currentReq.transportMode !== "any"
              ? currentReq.transportMode
              : tier.transitMode,
          budgetTier: tier.id,
        }),
        cache: "no-store",
      });

      if (!res.ok) {
        throw new Error(`Could not switch tier (HTTP ${res.status}).`);
      }

      const nextResult = stripUnexpectedCredentials(
        (await res.json()) as PlanGenerateResult
      );
      const updatedForView: PlanGenerateResult = {
        ...nextResult,
        planId: loadState.result.planId,
      };
      try {
        window.sessionStorage?.setItem(
          `${PLAN_STORAGE_PREFIX}${updatedForView.planId}`,
          JSON.stringify({ result: updatedForView })
        );
      } catch {
        // Ignore storage write errors.
      }
      setLoadState({ status: "ready", result: updatedForView });
    } catch (err) {
      setReconcileError(
        err instanceof Error ? err.message : "Failed to switch budget tier."
      );
    } finally {
      setReconciling(false);
    }
  }

  async function handleApplyCounterProposal() {
    if (loadState.status !== "ready" || reconciling) return;
    setReconciling(true);
    setReconcileError(null);

    try {
      const currentReq = loadState.result.requestEcho;
      const res = await fetch("/api/plans/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          origin: currentReq.origin,
          destination: currentReq.destination,
          days: currentReq.days,
          nights: currentReq.nights,
          guests: currentReq.guests,
          dietary: currentReq.dietary,
          amenities: currentReq.amenities,
          ...(typeof currentReq.budgetCap === "number"
            ? { budgetCap: currentReq.budgetCap }
            : {}),
          ...(currentReq.pace ? { pace: currentReq.pace } : {}),
          applyCounterProposal: true,
        }),
        cache: "no-store",
      });

      if (!res.ok) {
        throw new Error(`Reconciliation failed (HTTP ${res.status}).`);
      }

      const nextResult = stripUnexpectedCredentials(
        (await res.json()) as PlanGenerateResult
      );
      const updatedForView: PlanGenerateResult = {
        ...nextResult,
        planId: loadState.result.planId,
      };
      try {
        window.sessionStorage?.setItem(
          `${PLAN_STORAGE_PREFIX}${updatedForView.planId}`,
          JSON.stringify({ result: updatedForView })
        );
      } catch {
        // Ignore storage write errors.
      }
      setLoadState({ status: "ready", result: updatedForView });
    } catch (err) {
      setReconcileError(
        err instanceof Error
          ? err.message
          : "Failed to apply budget counter-proposal."
      );
    } finally {
      setReconciling(false);
    }
  }

  if (loadState.status === "loading") {
    return (
      <main className="mx-auto max-w-5xl px-4 py-14 sm:px-6 lg:px-8">
        <div
          role="status"
          className="tw-surface-card rounded-2xl p-8 text-center"
        >
          <p className="font-serif text-2xl font-semibold text-ink">
            Loading your travel plan…
          </p>
          <p className="mt-2 text-sm text-ink-secondary">
            Preparing your itinerary and travel details.
          </p>
        </div>
      </main>
    );
  }

  if (loadState.status !== "ready") {
    const title =
      loadState.status === "corrupt"
        ? "Saved plan data is invalid"
        : loadState.status === "unavailable"
          ? "Browser storage is unavailable"
          : "Travel plan not found in this session";

    return (
      <main className="mx-auto max-w-3xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="tw-surface-card rounded-2xl p-7 text-center sm:p-10">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-border-warm bg-linen text-accent-ink">
            <svg
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M12 9v4M12 17h.01" />
              <path d="M10.3 3.9 2.2 18a2 2 0 0 0 1.7 3h16.2a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
            </svg>
          </div>

          <h1 className="mt-5 font-serif text-3xl font-semibold tracking-tight text-ink">
            {title}
          </h1>
          <p className="mx-auto mt-3 max-w-xl text-sm leading-relaxed text-ink-secondary">
            {loadState.reason}
          </p>

          <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
            <Link
              href="/"
              className="inline-flex items-center justify-center rounded-xl bg-espresso px-5 py-2.5 text-sm font-semibold text-ivory transition-colors hover:bg-espresso-hover"
            >
              Plan Another Trip
            </Link>
            <Link
              href="/destinations"
              className="inline-flex items-center justify-center rounded-xl border border-border-strong bg-surface px-4 py-2.5 text-sm font-medium text-ink transition-colors hover:bg-linen"
            >
              Explore Destinations
            </Link>
          </div>
        </div>
      </main>
    );
  }

  const { result } = loadState;
  const req = result.requestEcho;

  const destinationResponse = result.responses.find(
    (r) => r.agentId === "destination",
  );
  const staysResponse = result.responses.find((r) => r.agentId === "stays");
  const culinaryResponse = result.responses.find(
    (r) => r.agentId === "culinary",
  );
  const mobilityResponse = result.responses.find(
    (r) => r.agentId === "mobility",
  );
  const itineraryResponse = result.responses.find(
    (r) => r.agentId === "itinerary",
  );

  const destinationPayload = isDestinationPayload(destinationResponse?.payload)
    ? destinationResponse.payload
    : undefined;
  const staysPayload = isStaysPayload(staysResponse?.payload)
    ? staysResponse.payload
    : undefined;
  const culinaryPayload = isCulinaryPayload(culinaryResponse?.payload)
    ? culinaryResponse.payload
    : undefined;
  const mobilityPayload = isMobilityPayload(mobilityResponse?.payload)
    ? mobilityResponse.payload
    : undefined;
  const itineraryPayload = isItineraryPayload(itineraryResponse?.payload)
    ? itineraryResponse.payload
    : undefined;
  const budgetPayload = isBudgetPayload(result.reconciledBudget)
    ? result.reconciledBudget
    : undefined;

  const dietaryList = Array.isArray(req.dietary)
    ? req.dietary
    : req.dietary
      ? [req.dietary]
      : [];

  const hasBudgetCap = typeof req.budgetCap === "number";
  const breakdownItems = budgetPayload
    ? [
        { label: "Stays", amount: budgetPayload.breakdown.stays },
        { label: "Dining", amount: budgetPayload.breakdown.culinary },
        { label: "Transport", amount: budgetPayload.breakdown.mobility },
        { label: "Activities", amount: budgetPayload.breakdown.itinerary },
        ...(typeof budgetPayload.breakdown.buffer === "number"
          ? [{ label: "Buffer", amount: budgetPayload.breakdown.buffer }]
          : []),
      ]
    : [];

  return (
    <main className="bg-ivory pb-16 pt-8 sm:pt-10">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        {/* Top Action Row */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded-xl border border-border-strong bg-surface px-4 py-2 text-sm font-medium text-ink transition-colors hover:bg-linen"
          >
            <span aria-hidden="true">←</span>
            Plan Another Trip
          </Link>
        </div>

        {/* Overview Header */}
        <header className="tw-surface-card mt-5 rounded-2xl p-5 sm:p-8">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent-ink">
                Your Travel Plan
              </p>
              <h1 className="mt-2 font-serif text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
                {req.origin
                  ? `${req.origin} → ${req.destination}`
                  : req.destination}
              </h1>
              <p className="mt-2 text-xs text-ink-muted">
                Prepared {formatReadableDate(result.generatedAt)}
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              {dietaryList.map((diet) => (
                <span
                  key={diet}
                  className="rounded-full border border-accent/35 bg-accent-soft px-3 py-1 text-xs font-semibold text-accent-ink"
                >
                  {diet}
                </span>
              ))}
              {req.amenities.map((amenity) => (
                <span
                  key={amenity}
                  className="rounded-full border border-border-warm bg-linen px-3 py-1 text-xs font-medium text-ink-secondary"
                >
                  {formatAmenityLabel(amenity)}
                </span>
              ))}
            </div>
          </div>

          {/* KPI Strip */}
          <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-border-warm bg-ivory p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
                Duration &amp; Pace
              </p>
              <p className="mt-1 text-xl font-semibold text-ink">
                {req.days}d / {req.nights}n
              </p>
              <p className="mt-0.5 text-xs capitalize text-ink-secondary">
                {req.pace ?? "balanced"} pace
              </p>
            </div>

            <div className="rounded-xl border border-border-warm bg-ivory p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
                Origin &amp; Party
              </p>
              <p className="mt-1 text-xl font-semibold text-ink">
                {req.guests} guest{req.guests === 1 ? "" : "s"}
              </p>
              <p className="mt-0.5 text-xs text-ink-secondary">
                From: {req.origin || "Not specified"}
                {staysPayload
                  ? ` · ${staysPayload.roomsNeeded} room${
                      staysPayload.roomsNeeded === 1 ? "" : "s"
                    }`
                  : ""}
              </p>
            </div>

            <div className="rounded-xl border border-border-warm bg-ivory p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
                Estimated Budget
              </p>
              <p className="mt-1 text-xl font-semibold text-ink">
                {budgetPayload
                  ? formatInr(budgetPayload.total, budgetPayload.currency)
                  : "—"}
              </p>
              <p className="mt-0.5 text-xs text-ink-secondary">
                {budgetPayload
                  ? `${formatInr(
                      budgetPayload.perPerson,
                      budgetPayload.currency,
                    )} / guest`
                  : "Unavailable"}
              </p>
            </div>

            <div className="rounded-xl border border-border-warm bg-ivory p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
                Budget Status
              </p>
              {hasBudgetCap && budgetPayload ? (
                <>
                  <p
                    className={`mt-1 text-xl font-semibold ${
                      budgetPayload.overCap ? "text-danger" : "text-emerald-900"
                    }`}
                  >
                    {budgetPayload.overCap ? "Over Budget" : "Within Budget"}
                  </p>
                  <p className="mt-0.5 text-xs text-ink-secondary">
                    Budget cap:{" "}
                    {formatInr(
                      req.budgetCap as number,
                      budgetPayload.currency,
                    )}{" "}
                    ({formatVariance(budgetPayload.variance, budgetPayload.currency)})
                  </p>
                </>
              ) : (
                <>
                  <p className="mt-1 text-xl font-semibold text-ink">
                    Flexible Budget
                  </p>
                  <p className="mt-0.5 text-xs text-ink-secondary">
                    Add a budget cap to track spending
                  </p>
                </>
              )}
            </div>
          </div>
        </header>

        {/* Budget Breakdown & Counter-Proposal */}
        {budgetPayload && (
          <section className="tw-surface-card mt-6 rounded-2xl p-5 sm:p-7">
            <h2 className="font-serif text-2xl font-semibold text-ink">
              Budget Overview &amp; Breakdown
            </h2>

            <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {breakdownItems.map((item) => {
                const share =
                  budgetPayload.total > 0
                    ? Math.round((item.amount / budgetPayload.total) * 100)
                    : 0;
                return (
                  <div
                    key={item.label}
                    className="rounded-xl border border-border-warm bg-ivory p-4"
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                        {item.label}
                      </p>
                      <span className="text-[11px] text-ink-muted">
                        {share}%
                      </span>
                    </div>
                    <p className="mt-1 text-lg font-semibold text-ink">
                      {formatInr(item.amount, budgetPayload.currency)}
                    </p>
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-linen">
                      <div
                        className="h-full rounded-full bg-accent"
                        style={{ width: `${share}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            {budgetPayload.tierOptions &&
              budgetPayload.tierOptions.length > 0 &&
              !hasBudgetCap && (
                <div className="mt-5 rounded-xl border border-border-warm bg-ivory/75 p-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-ink">
                        Suggested Budget Tiers
                      </h3>
                      <p className="mt-0.5 text-xs text-ink-secondary">
                        Compare transit classes and room tiers or pick one below.
                      </p>
                    </div>
                  </div>
                  <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
                    {budgetPayload.tierOptions.map((tier) => (
                      <button
                        key={tier.id}
                        type="button"
                        disabled={reconciling}
                        onClick={() => void handleSelectBudgetTier(tier)}
                        className={`flex h-full cursor-pointer flex-col rounded-xl border p-4 text-left transition-all hover:border-accent disabled:opacity-60 ${
                          tier.recommended
                            ? "border-accent/55 bg-accent-soft/45"
                            : "border-border-warm bg-surface"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold uppercase tracking-wide text-accent-ink">
                            {tier.label}
                          </span>
                          {tier.recommended && (
                            <span className="rounded-full bg-accent px-2 py-0.5 text-[10px] font-semibold text-ivory">
                              Recommended
                            </span>
                          )}
                        </div>
                        <p className="mt-1.5 font-serif text-2xl font-semibold text-ink">
                          {formatInr(tier.total, budgetPayload.currency)}
                        </p>
                        <p className="text-xs text-ink-secondary">
                          {formatInr(tier.perPerson, budgetPayload.currency)} /
                          guest
                        </p>
                        <p className="mt-2 text-xs font-medium text-ink">
                          {tier.transitModeLabel} · {tier.stayLabel}
                        </p>
                        <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                          {tier.tagline}
                        </p>
                      </button>
                    ))}
                  </div>
                </div>
              )}

            {budgetPayload.counterProposal && (
              <div className="mt-5 rounded-xl border border-accent/40 bg-accent-soft/65 p-4 sm:p-5">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <h3 className="text-sm font-semibold text-accent-ink">
                    Suggested Budget Adjustments
                  </h3>
                  <p className="text-xs font-semibold text-ink">
                    Adjusted Total:{" "}
                    {formatInr(
                      budgetPayload.counterProposal.adjustedTotal,
                      budgetPayload.currency,
                    )}{" "}
                    (
                    {formatInr(
                      budgetPayload.counterProposal.adjustedPerPerson,
                      budgetPayload.currency,
                    )}
                    /guest)
                  </p>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-ink-secondary">
                  {budgetPayload.counterProposal.rationale}
                </p>
                {budgetPayload.counterProposal.changes.length > 0 && (
                  <ul className="mt-2.5 list-disc space-y-1 pl-4 text-xs text-ink">
                    {budgetPayload.counterProposal.changes.map(
                      (change, idx) => (
                        <li key={idx}>{change}</li>
                      ),
                    )}
                  </ul>
                )}
                {budgetPayload.overCap && (
                  <div className="mt-3.5 flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      disabled={reconciling}
                      onClick={() => void handleApplyCounterProposal()}
                      className="cursor-pointer rounded-xl bg-espresso px-4 py-2 text-xs font-semibold text-ivory transition-colors hover:bg-espresso-hover disabled:opacity-60"
                    >
                      {reconciling
                        ? "Reconciling…"
                        : "Apply Counter-Proposal & Reconcile"}
                    </button>
                    {reconcileError && (
                      <span className="text-xs font-medium text-danger">
                        {reconcileError}
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {/* Planning Notes */}
        {result.conflicts.length > 0 && (
          <section className="mt-6 rounded-2xl border border-amber-700/30 bg-amber-50/75 p-5 sm:p-6">
            <h2 className="font-serif text-2xl font-semibold text-amber-950">
              Planning Notes ({result.conflicts.length})
            </h2>
            <ul className="mt-4 space-y-2.5 text-sm">
              {result.conflicts.map((conflict) => (
                <li
                  key={conflict.id}
                  className="rounded-xl border border-amber-700/20 bg-surface p-4"
                >
                  <span className="inline-flex rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-semibold text-amber-950">
                    {TOPIC_LABELS[conflict.agentId] ?? "Trip Note"}
                  </span>
                  <p className="mt-2 text-xs leading-relaxed text-ink-secondary">
                    {conflict.message}
                  </p>
                  {conflict.resolution && (
                    <p className="mt-1.5 text-xs text-ink-muted">
                      <span className="font-semibold text-ink-secondary">
                        Recommendation:
                      </span>{" "}
                      {conflict.resolution}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* Day-Wise Itinerary */}
        {itineraryPayload && (
          <section className="tw-surface-card mt-6 rounded-2xl p-5 sm:p-7">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <h2 className="font-serif text-2xl font-semibold text-ink">
                  Day-Wise Itinerary
                </h2>
                <p className="mt-0.5 text-xs text-ink-muted">
                  Estimated activity cost:{" "}
                  {formatInr(itineraryPayload.estimatedCost)} (
                  {formatInr(itineraryPayload.activityDaily)}/day) · Pace:{" "}
                  <span className="capitalize">{itineraryPayload.pace}</span>
                </p>
                {itineraryPayload.weatherAdvisory && (
                  <p className="mt-1 text-xs text-ink-secondary">
                    Weather outlook: {itineraryPayload.weatherAdvisory}
                  </p>
                )}
              </div>
              <p className="text-[11px] font-medium text-ink-muted">
                Select a day to focus the route map below
              </p>
            </div>

            <div className="mt-5 space-y-3">
              {itineraryPayload.days.map((day) => {
                const isSelected = selectedMapDay === day.day;
                return (
                  <article
                    key={day.day}
                    className={`rounded-xl border p-4 transition-colors ${
                      isSelected
                        ? "border-accent bg-accent-soft/35"
                        : "border-border-warm bg-ivory/75"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-ink">
                        Day {day.day}: {day.title}
                      </h3>
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedMapDay((prev) =>
                            prev === day.day ? null : day.day
                          )
                        }
                        className="cursor-pointer rounded-full border border-border-warm bg-surface px-2.5 py-0.5 text-[11px] font-medium text-ink-secondary hover:bg-linen"
                      >
                        {isSelected ? "Showing on Map" : "Focus Map"}
                      </button>
                    </div>
                    {day.weatherNote && (
                      <p className="mt-1 text-[11px] text-ink-muted">
                        {day.weatherNote}
                      </p>
                    )}
                    <ul className="mt-2 list-disc space-y-1 pl-5 text-xs leading-relaxed text-ink-secondary">
                      {day.activities.map((activity, idx) => (
                        <li key={idx}>{activity}</li>
                      ))}
                    </ul>
                  </article>
                );
              })}
            </div>
          </section>
        )}

        {/* Interactive Route & Area Map synced to Selected Day */}
        {(destinationPayload || mobilityPayload || itineraryPayload) && (() => {
          const attractionCoordMap = new Map<
            string,
            { lat: number; lng: number }
          >();
          for (const cluster of destinationPayload?.clusters ?? []) {
            if (cluster.center) {
              attractionCoordMap.set(
                cluster.name.toLowerCase(),
                cluster.center
              );
            }
            for (const attr of cluster.attractions ?? []) {
              if (attr.coordinates) {
                attractionCoordMap.set(
                  attr.name.toLowerCase(),
                  attr.coordinates
                );
              }
            }
          }

          const dayStops: TripMapStop[] = [];
          for (const day of itineraryPayload?.days ?? []) {
            if (Array.isArray(day.blocks) && day.blocks.length > 0) {
              for (const block of day.blocks) {
                const label = block.location || block.title;
                const lowerLabel = label.toLowerCase();
                let coords: { lat: number; lng: number } | undefined;
                for (const [k, v] of attractionCoordMap.entries()) {
                  if (lowerLabel.includes(k) || k.includes(lowerLabel)) {
                    coords = v;
                    break;
                  }
                }
                dayStops.push({
                  name: block.title,
                  day: day.day,
                  timeWindow: `${block.startTime}–${block.endTime}`,
                  ...(coords ? { coordinates: coords } : {}),
                });
              }
            } else {
              for (const act of day.activities) {
                dayStops.push({ name: act, day: day.day });
              }
            }
          }

          const outboundWindow = mobilityPayload?.transitWindows?.find(
            (w) => w.legType === "outbound"
          );

          return (
            <div className="mt-6">
              <TripMap
                origin={mobilityPayload?.origin || req.origin || "Solapur"}
                destination={req.destination}
                destinationCoordinates={
                  destinationPayload?.coordinates ??
                  mobilityPayload?.destinationCoordinates
                }
                distanceKm={mobilityPayload?.distanceFromOriginKm}
                durationMinutes={outboundWindow?.durationMinutes}
                stops={dayStops}
                selectedDay={selectedMapDay}
                onSelectDay={setSelectedMapDay}
                dayNumbers={itineraryPayload?.days.map((d) => d.day) ?? []}
              />
            </div>
          );
        })()}

        {/* Stays */}
        {staysPayload && (
          <section className="tw-surface-card mt-6 rounded-2xl p-5 sm:p-7">
            <div>
              <h2 className="font-serif text-2xl font-semibold text-ink">
                Accommodation Recommendations
              </h2>
              <p className="mt-0.5 text-xs text-ink-secondary">
                {staysPayload.familySplitNote}
              </p>
            </div>

            <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
              {staysPayload.options.map((stay: StayOption, index) => (
                <article
                  key={stay.id}
                  className="flex flex-col rounded-xl border border-border-warm bg-ivory/75 p-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-semibold text-ink">
                          {stay.name}
                        </h3>
                        {index === 0 && (
                          <span className="rounded bg-accent-soft px-1.5 py-0.5 text-[10px] font-semibold text-accent-ink">
                            Top match
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs text-ink-muted">
                        {stay.location}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-sm font-semibold text-ink">
                        {formatInr(stay.pricePerNight)}
                      </p>
                      <p className="text-[11px] text-ink-muted">per night</p>
                    </div>
                  </div>

                  <p className="mt-2.5 text-xs text-ink-secondary">
                    Total ({req.nights}n × {staysPayload.roomsNeeded} room
                    {staysPayload.roomsNeeded === 1 ? "" : "s"}):{" "}
                    <span className="font-semibold text-ink">
                      {formatInr(stay.totalStayCost)}
                    </span>{" "}
                    · Up to {stay.maxGuestsPerRoom} guests/room
                  </p>

                  {stay.notes && (
                    <p className="mt-1.5 text-xs leading-relaxed text-ink-muted">
                      {stay.notes}
                    </p>
                  )}

                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {stay.amenities.map((amenity) => (
                      <span
                        key={amenity}
                        className="rounded-md border border-border-warm bg-surface px-2 py-0.5 text-[10px] font-medium text-ink-secondary"
                      >
                        {formatAmenityLabel(amenity)}
                      </span>
                    ))}
                  </div>
                </article>
              ))}
            </div>
          </section>
        )}

        {/* Dining, Transportation & Attractions */}
        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
          {culinaryPayload && (
            <section className="tw-surface-card flex flex-col rounded-2xl p-5">
              <h2 className="font-serif text-xl font-semibold text-ink">
                Dining
              </h2>
              <p className="mt-2 text-xs text-ink-secondary">
                Dietary:{" "}
                <span className="font-medium text-ink">
                  {culinaryPayload.dietary.join(", ")}
                </span>
              </p>
              <p className="mt-0.5 text-xs text-ink-muted">
                Estimated: {formatInr(culinaryPayload.estimatedCost)} (
                {formatInr(culinaryPayload.dailyCost)}/day)
              </p>
              <ul className="mt-3 list-disc space-y-1.5 pl-4 text-xs text-ink-secondary">
                {culinaryPayload.venues.map((venue, idx) => (
                  <li key={idx}>{venue}</li>
                ))}
              </ul>
            </section>
          )}

          {mobilityPayload && (
            <section className="tw-surface-card flex flex-col rounded-2xl p-5">
              <h2 className="font-serif text-xl font-semibold text-ink">
                Transportation
              </h2>
              <p className="mt-2 text-sm font-semibold text-ink">
                {mobilityPayload.recommendedMode}
              </p>
              <p className="mt-1 text-xs text-ink-secondary">
                Estimated: {formatInr(mobilityPayload.estimatedCost)} (
                {formatInr(mobilityPayload.dailyCost)}/day)
              </p>
              <p className="mt-2 text-xs text-ink-muted">
                Route: {mobilityPayload.origin || "Origin unset"} →{" "}
                {mobilityPayload.destination}
              </p>
              {mobilityPayload.transitOptions &&
                mobilityPayload.transitOptions.length > 0 && (
                  <ul className="mt-3 space-y-2 border-t border-border-warm pt-3 text-xs">
                    {mobilityPayload.transitOptions.map((opt) => (
                      <li
                        key={opt.mode}
                        className="rounded-lg border border-border-warm bg-ivory p-2.5"
                      >
                        <div className="flex items-center justify-between gap-2 font-semibold text-ink">
                          <span>{opt.label}</span>
                          <span>
                            {formatInr(opt.totalTransitCost, opt.currency)}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[11px] text-ink-secondary">
                          {opt.serviceClass} ·{" "}
                          {formatInr(opt.farePerGuestRoundTrip, opt.currency)}
                          /guest RT
                        </p>
                        <p className="text-[11px] text-ink-muted">
                          {opt.departureWindow} → {opt.arrivalWindow} (
                          {Math.round(opt.durationMinutes / 60)}h{" "}
                          {opt.durationMinutes % 60}m)
                        </p>
                        {!opt.directAvailable && opt.hubTransferNote && (
                          <p className="mt-1 text-[11px] font-medium text-accent-ink">
                            {opt.hubTransferNote}
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
            </section>
          )}

          {destinationPayload && (
            <section className="tw-surface-card flex flex-col rounded-2xl p-5">
              <h2 className="font-serif text-xl font-semibold text-ink">
                Attractions
              </h2>
              <p className="mt-2 text-xs leading-relaxed text-ink-secondary">
                {destinationPayload.suitabilityNote}
              </p>
              <ul className="mt-3 list-disc space-y-1.5 pl-4 text-xs text-ink-secondary">
                {destinationPayload.highlights.map((highlight, idx) => (
                  <li key={idx}>{highlight}</li>
                ))}
              </ul>
            </section>
          )}
        </div>

        {/* Bottom CTA */}
        <div className="mt-8 flex justify-center">
          <Link
            href="/"
            className="inline-flex items-center justify-center rounded-xl bg-espresso px-6 py-3 text-sm font-semibold text-ivory shadow-sm transition-colors hover:bg-espresso-hover"
          >
            Plan Another Trip
          </Link>
        </div>
      </div>
    </main>
  );
}
