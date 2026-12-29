"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import type {
  AgentId,
  AgentResponse,
  BudgetPayload,
  PlanGenerateResult,
  StayOption,
  StaysPayload,
  TripPace,
} from "@/lib/types";

const PLAN_STORAGE_PREFIX = "tripweaver:plan:";

const AGENT_LABELS: Record<AgentId, { title: string; role: string }> = {
  destination: {
    title: "Destination Agent",
    role: "Attractions & regional suitability",
  },
  stays: {
    title: "Stays Agent",
    role: "Rooms, amenities & dietary fit",
  },
  culinary: {
    title: "Culinary Agent",
    role: "Dietary-aligned dining venues",
  },
  mobility: {
    title: "Mobility Agent",
    role: "Intercity & local transfers",
  },
  itinerary: {
    title: "Itinerary Agent",
    role: "Day-wise schedule sequencing",
  },
  budget: {
    title: "Budget Agent",
    role: "Cost reconciliation & cap check",
  },
};

interface StoredContext {
  hadPromptText?: boolean;
  hadMinimalTravel?: boolean;
}

type LoadState =
  | { status: "loading" }
  | {
      status: "ready";
      result: PlanGenerateResult;
      context?: StoredContext;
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
  dailyCost: number;
  estimatedCost: number;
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
}

interface ItineraryPayloadShape {
  pace: TripPace;
  days: ItineraryDayShape[];
  activityDaily: number;
  estimatedCost: number;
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

function classifyProvenance(
  agentId: AgentId,
  response?: AgentResponse<unknown>,
): { label: string; tone: "mock" | "catalog" | "calculated" | "other" } {
  const firstEntry = response?.provenance?.[0] as
    | { source?: string; mode?: string }
    | undefined;
  const mode = firstEntry?.mode ?? "";
  const source = firstEntry?.source ?? "";

  if (mode === "dynamic-mock" || source.includes("mock")) {
    return { label: "Mock / simulated data", tone: "mock" };
  }
  if (agentId === "stays") {
    return { label: "Static catalog data", tone: "catalog" };
  }
  if (agentId === "budget") {
    return { label: "Calculated results", tone: "calculated" };
  }
  return { label: "Simulated backend output", tone: "other" };
}

function provenanceBadgeClass(
  tone: "mock" | "catalog" | "calculated" | "other",
): string {
  if (tone === "catalog") {
    return "border-border-strong bg-linen text-ink-secondary";
  }
  if (tone === "calculated") {
    return "border-accent/35 bg-accent-soft text-accent-ink";
  }
  return "border-border-warm bg-ivory text-ink-muted";
}

function statusBadgeClass(status: string): string {
  switch (status) {
    case "success":
      return "border-emerald-700/25 bg-emerald-50 text-emerald-900";
    case "conflict":
    case "degraded":
      return "border-amber-700/30 bg-amber-50 text-amber-900";
    case "error":
      return "border-danger/35 bg-danger-soft text-danger";
    default:
      return "border-border-warm bg-ivory text-ink-muted";
  }
}

export default function PlanDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id: rawId } = use(params);
  const decodedId = safeDecodeId(rawId);
  const [loadState, setLoadState] = useState<LoadState>({ status: "loading" });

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
      if (typeof window === "undefined" || !window.sessionStorage) {
        setLoadState({
          status: "unavailable",
          reason:
            "Browser sessionStorage is unavailable in this environment, so previously generated plans cannot be loaded.",
        });
        return;
      }
      rawStored = window.sessionStorage.getItem(
        `${PLAN_STORAGE_PREFIX}${decodedId}`,
      );
    } catch {
      setLoadState({
        status: "unavailable",
        reason:
          "Access to browser sessionStorage was blocked. Enable session storage and generate a new trip plan.",
      });
      return;
    }

    if (!rawStored) {
      setLoadState({
        status: "missing",
        reason:
          "No plan with this ID was found in this browser tab's sessionStorage. Plans are not yet saved on the server and cannot be opened across tabs or devices.",
      });
      return;
    }

    try {
      const parsed: unknown = JSON.parse(rawStored);
      if (isRecord(parsed) && "result" in parsed) {
        const candidateResult = parsed.result;
        if (
          isPlanGenerateResult(candidateResult) &&
          candidateResult.planId === decodedId
        ) {
          const context = isRecord(parsed.context)
            ? {
                hadPromptText: Boolean(parsed.context.hadPromptText),
                hadMinimalTravel: Boolean(parsed.context.hadMinimalTravel),
              }
            : undefined;
          setLoadState({
            status: "ready",
            result: stripUnexpectedCredentials(candidateResult),
            context,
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
        reason:
          "The stored entry for this plan ID does not match the expected PlanGenerateResult schema.",
      });
    } catch {
      setLoadState({
        status: "corrupt",
        reason:
          "The stored sessionStorage entry contains invalid JSON and could not be parsed.",
      });
    }
  }, [decodedId]);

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
            Reading plan data from this browser tab&apos;s sessionStorage.
          </p>
        </div>
      </main>
    );
  }

  if (loadState.status !== "ready") {
    const title =
      loadState.status === "corrupt"
        ? "Stored plan data is invalid"
        : loadState.status === "unavailable"
          ? "Session storage is unavailable"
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
          <p className="mt-3 text-xs text-ink-muted">
            Requested Plan ID: <code>{decodedId ?? rawId}</code>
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

          <p className="mt-6 rounded-xl border border-border-warm bg-linen/55 px-4 py-3 text-xs leading-relaxed text-ink-muted">
            Note: TripWeaver currently uses browser <code>sessionStorage</code>{" "}
            only. Permanent server-side persistence and cross-device shareable
            links are not yet implemented.
          </p>
        </div>
      </main>
    );
  }

  const { result, context } = loadState;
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
        { label: "Culinary", amount: budgetPayload.breakdown.culinary },
        { label: "Mobility", amount: budgetPayload.breakdown.mobility },
        { label: "Itinerary", amount: budgetPayload.breakdown.itinerary },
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

          <span className="inline-flex items-center rounded-full border border-border-strong bg-linen px-3 py-1 text-xs font-medium text-ink-secondary">
            Saved in sessionStorage (this tab only)
          </span>
        </div>

        {/* Overview Header */}
        <header className="tw-surface-card mt-5 rounded-2xl p-5 sm:p-8">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent-ink">
                Coordinated Travel Plan
              </p>
              <h1 className="mt-2 font-serif text-3xl font-semibold tracking-tight text-ink sm:text-4xl">
                {req.origin
                  ? `${req.origin} → ${req.destination}`
                  : req.destination}
              </h1>
              <p className="mt-2 text-xs text-ink-muted">
                Plan ID: <code>{result.planId}</code> · Generated:{" "}
                {result.generatedAt}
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
                  {amenity}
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
                Reconciled Budget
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
                    )} / guest · Calculated`
                  : "Unavailable"}
              </p>
            </div>

            <div className="rounded-xl border border-border-warm bg-ivory p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
                Budget Cap Check
              </p>
              {hasBudgetCap && budgetPayload ? (
                <>
                  <p
                    className={`mt-1 text-xl font-semibold ${
                      budgetPayload.overCap ? "text-danger" : "text-emerald-900"
                    }`}
                  >
                    {budgetPayload.overCap ? "Over Cap" : "Within Cap"}
                  </p>
                  <p className="mt-0.5 text-xs text-ink-secondary">
                    Cap:{" "}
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
                    No Cap Set
                  </p>
                  <p className="mt-0.5 text-xs text-ink-secondary">
                    Submit with an INR cap to check variance
                  </p>
                </>
              )}
            </div>
          </div>

          {/* Honest Disclosures */}
          <div className="mt-5 space-y-2 text-xs leading-relaxed text-ink-secondary">
            <p className="rounded-xl border border-border-warm bg-linen/55 px-4 py-2.5">
              <span className="font-semibold text-ink">Persistence note:</span>{" "}
              This plan is stored only in this browser tab&apos;s{" "}
              <code>sessionStorage</code>. Refreshing recovers it in the same
              tab, but it is not permanent server-side storage or cross-device
              sharing.
            </p>
            <p className="rounded-xl border border-border-warm bg-ivory px-4 py-2.5">
              <span className="font-semibold text-ink">Data provenance:</span>{" "}
              Outputs come from mock/simulated generators, a static stay
              catalog, and deterministic budget calculations — not live external
              travel APIs, real-time availability, weather, or ratings.
            </p>
            {(context?.hadPromptText || context?.hadMinimalTravel) && (
              <p className="rounded-xl border border-border-strong bg-surface px-4 py-2.5">
                <span className="font-semibold text-ink">
                  Input scope note:
                </span>{" "}
                {context.hadPromptText &&
                  "Natural-language prompt text was not parsed by the backend. "}
                {context.hadMinimalTravel &&
                  "Minimal Travel is not yet supported or enforced by the backend."}
              </p>
            )}
          </div>
        </header>

        {/* Budget Breakdown & Counter-Proposal */}
        {budgetPayload && (
          <section className="tw-surface-card mt-6 rounded-2xl p-5 sm:p-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-serif text-2xl font-semibold text-ink">
                Budget Overview &amp; Breakdown
              </h2>
              <span className="rounded-md border border-accent/35 bg-accent-soft px-2.5 py-0.5 text-[11px] font-medium text-accent-ink">
                Calculated results
              </span>
            </div>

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

            {budgetPayload.counterProposal && (
              <div className="mt-5 rounded-xl border border-accent/40 bg-accent-soft/65 p-4 sm:p-5">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <h3 className="text-sm font-semibold text-accent-ink">
                    Budget Counter-Proposal Returned by Backend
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
              </div>
            )}
          </section>
        )}

        {/* Conflicts */}
        {result.conflicts.length > 0 && (
          <section className="mt-6 rounded-2xl border border-amber-700/30 bg-amber-50/75 p-5 sm:p-6">
            <h2 className="font-serif text-2xl font-semibold text-amber-950">
              Agent Conflicts ({result.conflicts.length})
            </h2>
            <ul className="mt-4 space-y-2.5 text-sm">
              {result.conflicts.map((conflict) => (
                <li
                  key={conflict.id}
                  className="rounded-xl border border-amber-700/20 bg-surface p-4"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-amber-100 px-2 py-0.5 text-[10px] font-semibold uppercase text-amber-950">
                      {conflict.severity}
                    </span>
                    <span className="text-xs font-semibold text-ink">
                      {conflict.agentId} · {conflict.code}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-ink-secondary">
                    {conflict.message}
                  </p>
                  {conflict.resolution && (
                    <p className="mt-1.5 text-xs text-ink-muted">
                      <span className="font-semibold text-ink-secondary">
                        Suggested resolution:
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
            <div className="flex flex-wrap items-center justify-between gap-2">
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
              </div>
              <span className="rounded-md border border-border-warm bg-ivory px-2.5 py-0.5 text-[11px] font-medium text-ink-muted">
                Mock / simulated data
              </span>
            </div>

            <div className="mt-5 space-y-3">
              {itineraryPayload.days.map((day) => (
                <article
                  key={day.day}
                  className="rounded-xl border border-border-warm bg-ivory/75 p-4"
                >
                  <h3 className="text-sm font-semibold text-ink">
                    Day {day.day}: {day.title}
                  </h3>
                  <ul className="mt-2 list-disc space-y-1 pl-5 text-xs leading-relaxed text-ink-secondary">
                    {day.activities.map((activity, idx) => (
                      <li key={idx}>{activity}</li>
                    ))}
                  </ul>
                </article>
              ))}
            </div>
          </section>
        )}

        {/* Stays */}
        {staysPayload && (
          <section className="tw-surface-card mt-6 rounded-2xl p-5 sm:p-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-serif text-2xl font-semibold text-ink">
                  Accommodation Recommendations
                </h2>
                <p className="mt-0.5 text-xs text-ink-secondary">
                  {staysPayload.familySplitNote}
                </p>
              </div>
              <span className="rounded-md border border-border-strong bg-linen px-2.5 py-0.5 text-[11px] font-medium text-ink-secondary">
                Static catalog data
              </span>
            </div>

            {(staysPayload.matchedAmenities.length > 0 ||
              staysPayload.unmatchedAmenities.length > 0) && (
              <div className="mt-3 flex flex-wrap gap-2 text-xs">
                {staysPayload.matchedAmenities.map((amenity) => (
                  <span
                    key={`match-${amenity}`}
                    className="rounded-full border border-emerald-700/25 bg-emerald-50 px-2.5 py-0.5 font-medium text-emerald-900"
                  >
                    Matched: {amenity}
                  </span>
                ))}
                {staysPayload.unmatchedAmenities.map((amenity) => (
                  <span
                    key={`miss-${amenity}`}
                    className="rounded-full border border-amber-700/30 bg-amber-50 px-2.5 py-0.5 font-medium text-amber-900"
                  >
                    Unmatched: {amenity}
                  </span>
                ))}
              </div>
            )}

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
                    · Max {stay.maxGuestsPerRoom}/room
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
                        {amenity}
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
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-serif text-xl font-semibold text-ink">
                  Dining
                </h2>
                <span className="rounded-md border border-border-warm bg-ivory px-2 py-0.5 text-[10px] font-medium text-ink-muted">
                  Mock / simulated data
                </span>
              </div>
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
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-serif text-xl font-semibold text-ink">
                  Transportation
                </h2>
                <span className="rounded-md border border-border-warm bg-ivory px-2 py-0.5 text-[10px] font-medium text-ink-muted">
                  Mock / simulated data
                </span>
              </div>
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
            </section>
          )}

          {destinationPayload && (
            <section className="tw-surface-card flex flex-col rounded-2xl p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-serif text-xl font-semibold text-ink">
                  Attractions
                </h2>
                <span className="rounded-md border border-border-warm bg-ivory px-2 py-0.5 text-[10px] font-medium text-ink-muted">
                  Mock / simulated data
                </span>
              </div>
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

        {/* Agent Coordination Summary & Expandable JSON Handoffs */}
        <section className="tw-surface-card mt-6 rounded-2xl p-5 sm:p-7">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="font-serif text-2xl font-semibold text-ink">
                Agent Coordination Results
              </h2>
              <p className="mt-1 text-xs text-ink-muted">
                Separate Pass 1 / Pass 2 snapshots are not returned by the API;
                showing each agent&apos;s final response record.
              </p>
            </div>
          </div>

          <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {result.responses.map((resp) => {
              const meta = AGENT_LABELS[resp.agentId];
              const prov = classifyProvenance(resp.agentId, resp);
              const firstProv = resp.provenance?.[0] as
                | { durationMs?: number; version?: string }
                | undefined;

              return (
                <article
                  key={resp.agentId}
                  className="rounded-xl border border-border-warm bg-ivory/75 p-4"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-ink">
                        {meta?.title ?? resp.agentId}
                      </h3>
                      <p className="text-[11px] text-ink-muted">
                        {meta?.role ?? "Specialized agent"}
                      </p>
                    </div>
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold capitalize ${statusBadgeClass(
                        String(resp.status),
                      )}`}
                    >
                      {String(resp.status)}
                    </span>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-2 text-[10px]">
                    <span
                      className={`rounded-md border px-2 py-0.5 font-medium ${provenanceBadgeClass(
                        prov.tone,
                      )}`}
                    >
                      {prov.label}
                    </span>
                    {typeof firstProv?.durationMs === "number" && (
                      <span className="text-ink-muted">
                        {firstProv.durationMs}ms
                      </span>
                    )}
                    <span className="text-ink-muted">
                      {resp.constraintsApplied.length} constraint
                      {resp.constraintsApplied.length === 1 ? "" : "s"}
                    </span>
                  </div>
                </article>
              );
            })}
          </div>

          <div className="mt-6 border-t border-border-warm pt-5">
            <h3 className="text-sm font-semibold text-ink">
              Expandable JSON Agent Handoffs
            </h3>
            <div className="mt-3 space-y-2">
              {result.responses.map((resp) => {
                const prov = classifyProvenance(resp.agentId, resp);
                return (
                  <details
                    key={resp.agentId}
                    className="rounded-xl border border-border-warm bg-ivory"
                  >
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-xs font-semibold text-ink">
                      <span>
                        {AGENT_LABELS[resp.agentId]?.title ?? resp.agentId}{" "}
                        <span className="font-normal text-ink-muted">
                          ({String(resp.status)})
                        </span>
                      </span>
                      <span
                        className={`rounded-md border px-2 py-0.5 text-[10px] font-medium ${provenanceBadgeClass(
                          prov.tone,
                        )}`}
                      >
                        {prov.label}
                      </span>
                    </summary>
                    <pre className="max-h-80 overflow-auto border-t border-border-warm bg-surface p-4 text-[11px] leading-relaxed text-ink-secondary">
                      {JSON.stringify(resp, null, 2)}
                    </pre>
                  </details>
                );
              })}
            </div>
          </div>
        </section>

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
