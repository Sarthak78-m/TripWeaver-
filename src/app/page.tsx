"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  FeaturedDestinationsSection,
  FinalCtaBanner,
  HeroSection,
  PersonalizedTravelSection,
  SampleItinerarySection,
  SiteFooter,
  WhyChooseSection,
} from "@/components/LandingSections";
import { TravelDatePicker } from "@/components/TravelDatePicker";
import type {
  AgentId,
  BudgetPayload,
  BudgetTierId,
  BudgetTierOption,
  Conflict,
  PlanGenerateResult,
  SSEEvent,
  StayOption,
  StaysPayload,
  TransitFareOption,
  TransportModePreference,
  TripPace,
} from "@/lib/types";

const PREFERENCE_CHIPS = [
  "Beachside",
  "Swimming Pool",
  "Pure Vegetarian",
  "Vegan",
  "Jain Friendly",
  "Minimal Travel",
] as const;

type PreferenceChip = (typeof PREFERENCE_CHIPS)[number];

const TRAVEL_PACES = ["Relaxed", "Balanced", "Active"] as const;
type TravelPaceLabel = (typeof TRAVEL_PACES)[number];

const TRANSPORT_MODE_OPTIONS: ReadonlyArray<{
  id: TransportModePreference;
  label: string;
}> = [
  { id: "any", label: "Any Mode" },
  { id: "bus", label: "Bus / Travels" },
  { id: "train", label: "Train" },
  { id: "flight", label: "Flight" },
];

const PACE_TO_API: Record<TravelPaceLabel, TripPace> = {
  Relaxed: "relaxed",
  Balanced: "balanced",
  Active: "packed",
};

const DIETARY_MAP: Partial<Record<PreferenceChip, string>> = {
  "Pure Vegetarian": "pure-veg",
  Vegan: "vegan",
  "Jain Friendly": "jain",
};

const AMENITY_MAP: Partial<Record<PreferenceChip, string>> = {
  Beachside: "beachside",
  "Swimming Pool": "pool",
};

const DESTINATION_SUGGESTIONS = [
  "Tarkarli",
  "Rishikesh",
  "Manali",
  "Coorg",
  "Ooty",
  "Ladakh",
  "Kutch",
] as const;

const AGENT_ORDER: AgentId[] = [
  "destination",
  "stays",
  "culinary",
  "mobility",
  "itinerary",
  "budget",
];

const AGENT_LABELS: Record<AgentId, { title: string; role: string }> = {
  destination: {
    title: "Destination",
    role: "Highlights & suitability",
  },
  stays: {
    title: "Stays",
    role: "Rooms & amenities",
  },
  culinary: {
    title: "Dining",
    role: "Local & dietary options",
  },
  mobility: {
    title: "Transport",
    role: "Routes & transfers",
  },
  itinerary: {
    title: "Itinerary",
    role: "Day-by-day schedule",
  },
  budget: {
    title: "Budget",
    role: "Cost estimate & fit",
  },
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

type RuntimeAgentStatus =
  | "pending"
  | "running"
  | "success"
  | "conflict"
  | "error"
  | "degraded";

interface AgentLiveState {
  status: RuntimeAgentStatus;
  progress: number;
  message: string;
  timestamp: string | null;
  conflicts: Conflict[];
}

type StreamLifecycle =
  | "idle"
  | "streaming"
  | "complete"
  | "cancelled"
  | "error";

interface TripFormState {
  prompt: string;
  origin: string;
  destination: string;
  travelDate: string;
  days: string;
  guests: string;
  budgetInr: string;
  budgetPreset: string;
  pace: TravelPaceLabel;
  transportMode: TransportModePreference;
  budgetTier?: BudgetTierId;
  preferences: PreferenceChip[];
  applyCounterProposal: boolean;
}

const BUDGET_PRESETS = [
  { id: "5k-10k", label: "₹5k – ₹10k", cap: "10000" },
  { id: "10k-25k", label: "₹10k – ₹25k", cap: "25000" },
  { id: "25k-50k", label: "₹25k – ₹50k", cap: "50000" },
  { id: "50k-1l", label: "₹50k – ₹1L", cap: "100000" },
  { id: "custom", label: "Custom / Flexible", cap: "" },
] as const;

interface FormErrors {
  destination?: string;
  days?: string;
  guests?: string;
  budgetInr?: string;
}

interface ApiGenerateRequestBody {
  origin: string;
  destination: string;
  days: number;
  guests: number;
  pace: TripPace;
  transportMode?: TransportModePreference;
  budgetTier?: BudgetTierId;
  dietary?: string[];
  amenities?: string[];
  budgetCap?: number;
  applyCounterProposal?: boolean;
  byokProvider?: { provider: string; model?: string };
}

interface ParsedSseFrame {
  eventType: string;
  data: string;
}

const EMPTY_FORM: TripFormState = {
  prompt: "",
  origin: "",
  destination: "",
  travelDate: "",
  days: "3",
  guests: "2",
  budgetInr: "",
  budgetPreset: "5k-10k",
  pace: "Balanced",
  transportMode: "any",
  preferences: [],
  applyCounterProposal: false,
};

const TARKARLI_EXAMPLE: TripFormState = {
  prompt:
    "Plan a relaxed 3-day family trip to Tarkarli for five people from Solapur. We prefer beachside accommodation, pure vegetarian food, a swimming pool, and minimal travelling.",
  origin: "Solapur",
  destination: "Tarkarli",
  travelDate: "",
  days: "3",
  guests: "5",
  budgetInr: "60000",
  budgetPreset: "custom",
  pace: "Relaxed",
  transportMode: "any",
  preferences: [
    "Beachside",
    "Swimming Pool",
    "Pure Vegetarian",
    "Minimal Travel",
  ],
  applyCounterProposal: false,
};

const INITIAL_FORM: TripFormState = EMPTY_FORM;

function createInitialAgentStates(): Record<AgentId, AgentLiveState> {
  return {
    destination: {
      status: "pending",
      progress: 0,
      message: "Waiting to start.",
      timestamp: null,
      conflicts: [],
    },
    stays: {
      status: "pending",
      progress: 0,
      message: "Waiting to start.",
      timestamp: null,
      conflicts: [],
    },
    culinary: {
      status: "pending",
      progress: 0,
      message: "Waiting to start.",
      timestamp: null,
      conflicts: [],
    },
    mobility: {
      status: "pending",
      progress: 0,
      message: "Waiting to start.",
      timestamp: null,
      conflicts: [],
    },
    itinerary: {
      status: "pending",
      progress: 0,
      message: "Waiting to start.",
      timestamp: null,
      conflicts: [],
    },
    budget: {
      status: "pending",
      progress: 0,
      message: "Waiting to start.",
      timestamp: null,
      conflicts: [],
    },
  };
}

function mapFormToApiPayload(form: TripFormState): ApiGenerateRequestBody {
  const dietary: string[] = [];
  const amenities: string[] = [];

  for (const chip of form.preferences) {
    const mappedDietary = DIETARY_MAP[chip];
    if (mappedDietary) dietary.push(mappedDietary);
    const mappedAmenity = AMENITY_MAP[chip];
    if (mappedAmenity) amenities.push(mappedAmenity);
  }

  const body: ApiGenerateRequestBody = {
    origin: form.origin.trim(),
    destination: form.destination.trim(),
    days: Math.floor(Number(form.days)),
    guests: Math.floor(Number(form.guests)),
    pace: PACE_TO_API[form.pace],
  };

  if (dietary.length > 0) body.dietary = dietary;
  if (amenities.length > 0) body.amenities = amenities;
  if (form.transportMode && form.transportMode !== "any") {
    body.transportMode = form.transportMode;
  }
  if (form.budgetInr.trim()) {
    body.budgetCap = Number(form.budgetInr);
  } else if (form.budgetTier) {
    body.budgetTier = form.budgetTier;
  }
  if (form.applyCounterProposal) body.applyCounterProposal = true;

  return body;
}

function parseSseFrame(rawBlock: string): ParsedSseFrame | null {
  const lines = rawBlock.split("\n");
  let eventType = "message";
  const dataLines: string[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (!line || line.startsWith(":")) continue;

    const colonIdx = line.indexOf(":");
    const field = colonIdx === -1 ? line : line.slice(0, colonIdx);
    let value = colonIdx === -1 ? "" : line.slice(colonIdx + 1);
    if (value.startsWith(" ")) value = value.slice(1);

    if (field === "event") {
      eventType = value || "message";
    } else if (field === "data") {
      dataLines.push(value);
    }
  }

  if (dataLines.length === 0) return null;
  return { eventType, data: dataLines.join("\n") };
}

function formatInr(amount: number, currency = "INR"): string {
  const rounded = Number.isInteger(amount) ? amount : Math.round(amount);
  if (currency === "INR") {
    return `₹${rounded.toLocaleString("en-IN")}`;
  }
  return `${currency} ${rounded.toLocaleString("en-IN")}`;
}

function statusBadgeMeta(status: RuntimeAgentStatus): {
  label: string;
  classes: string;
  barClass: string;
} {
  switch (status) {
    case "running":
      return {
        label: "In Progress",
        classes: "border-accent/40 bg-accent-soft text-accent-ink",
        barClass: "bg-accent",
      };
    case "success":
      return {
        label: "Ready",
        classes: "border-emerald-700/25 bg-emerald-50 text-emerald-900",
        barClass: "bg-emerald-700",
      };
    case "conflict":
    case "degraded":
      return {
        label: "Needs Attention",
        classes: "border-amber-700/30 bg-amber-50 text-amber-900",
        barClass: "bg-amber-600",
      };
    case "error":
      return {
        label: "Unavailable",
        classes: "border-danger/35 bg-danger-soft text-danger",
        barClass: "bg-danger",
      };
    default:
      return {
        label: "Pending",
        classes: "border-border-warm bg-ivory text-ink-muted",
        barClass: "bg-border-strong",
      };
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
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
  requestedMode?: TransportModePreference;
  selectedFareMode?: string;
  transitOptions?: TransitFareOption[];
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

function isBudgetPayload(value: unknown): value is BudgetPayload {
  return (
    isRecord(value) &&
    typeof value.total === "number" &&
    isRecord(value.breakdown)
  );
}

function validateForm(form: TripFormState): FormErrors {
  const errors: FormErrors = {};

  if (!form.destination.trim()) {
    errors.destination = "Destination is required by the planning API.";
  }

  const daysNum = Number(form.days);
  if (
    !form.days.trim() ||
    !Number.isInteger(daysNum) ||
    daysNum < 1 ||
    daysNum > 30
  ) {
    errors.days = "Enter a whole number between 1 and 30.";
  }

  const guestsNum = Number(form.guests);
  if (
    !form.guests.trim() ||
    !Number.isInteger(guestsNum) ||
    guestsNum < 1 ||
    guestsNum > 20
  ) {
    errors.guests = "Enter a whole number between 1 and 20.";
  }

  if (form.budgetInr.trim()) {
    const budgetNum = Number(form.budgetInr);
    if (!Number.isFinite(budgetNum) || budgetNum < 0) {
      errors.budgetInr = "Enter a valid non-negative INR budget cap.";
    }
  }

  return errors;
}

function isSseEvent(value: unknown): value is SSEEvent {
  if (!isRecord(value) || typeof value.type !== "string") return false;
  return (
    value.type === "agent:progress" ||
    value.type === "agent:conflict" ||
    value.type === "agent:complete"
  );
}

function isAgentId(value: unknown): value is AgentId {
  return typeof value === "string" && AGENT_ORDER.includes(value as AgentId);
}

const PLAN_STORAGE_PREFIX = "tripweaver:plan:";

function savePlanToSessionStorage(
  result: PlanGenerateResult,
): { saved: boolean; error?: string } {
  try {
    if (typeof window === "undefined" || !window.sessionStorage) {
      return {
        saved: false,
        error: "Browser storage is unavailable.",
      };
    }
    const sanitizedResult: PlanGenerateResult = {
      ...result,
      requestEcho: { ...result.requestEcho },
    };
    // Defense-in-depth: never persist raw API keys or credentials.
    delete (sanitizedResult.requestEcho as unknown as Record<string, unknown>)
      .byokKey;

    window.sessionStorage.setItem(
      `${PLAN_STORAGE_PREFIX}${result.planId}`,
      JSON.stringify({
        result: sanitizedResult,
      }),
    );
    return { saved: true };
  } catch (err) {
    return {
      saved: false,
      error:
        err instanceof Error
          ? `Could not save plan locally: ${err.message}`
          : "Could not save plan locally.",
    };
  }
}

export default function HomePage() {
  const router = useRouter();
  const [form, setForm] = useState<TripFormState>(INITIAL_FORM);
  const [errors, setErrors] = useState<FormErrors>({});

  const [streamStatus, setStreamStatus] = useState<StreamLifecycle>("idle");
  const [showMorePrefs, setShowMorePrefs] = useState(false);
  const [agentStates, setAgentStates] = useState<
    Record<AgentId, AgentLiveState>
  >(createInitialAgentStates);
  const [streamConflicts, setStreamConflicts] = useState<Conflict[]>([]);
  const [frameWarnings, setFrameWarnings] = useState<string[]>([]);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [result, setResult] = useState<PlanGenerateResult | null>(null);
  const [storageNotice, setStorageNotice] = useState<string | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef(0);
  const coordinationSectionRef = useRef<HTMLElement | null>(null);
  const destinationInputRef = useRef<HTMLInputElement | null>(null);
  const paceButtonRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const isStreaming = streamStatus === "streaming";

  useEffect(() => {
    if (typeof window !== "undefined" && window.location.search) {
      const sp = new URLSearchParams(window.location.search);
      const destParam = sp.get("destination")?.trim();
      if (destParam) {
        const daysParam = sp.get("days")?.trim();
        const guestsParam = sp.get("guests")?.trim();
        const amenitiesParam = sp.get("amenities")?.toLowerCase() ?? "";
        const dietaryParam = sp.get("dietary")?.toLowerCase() ?? "";

        const nextPrefs: PreferenceChip[] = [];
        if (amenitiesParam.includes("beach")) nextPrefs.push("Beachside");
        if (amenitiesParam.includes("pool")) nextPrefs.push("Swimming Pool");
        if (
          dietaryParam.includes("pure-veg") ||
          dietaryParam.includes("vegetarian")
        ) {
          nextPrefs.push("Pure Vegetarian");
        }
        if (dietaryParam.includes("vegan")) nextPrefs.push("Vegan");
        if (dietaryParam.includes("jain")) nextPrefs.push("Jain Friendly");

        setForm((current) => ({
          ...current,
          destination: destParam,
          ...(daysParam ? { days: daysParam } : {}),
          ...(guestsParam ? { guests: guestsParam } : {}),
          ...(nextPrefs.length > 0 ? { preferences: nextPrefs } : {}),
        }));
      }
    }

    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  function resetRunState() {
    setStreamStatus("idle");
    setAgentStates(createInitialAgentStates());
    setStreamConflicts([]);
    setFrameWarnings([]);
    setStreamError(null);
    setResult(null);
    setStorageNotice(null);
  }

  function togglePreference(chip: PreferenceChip) {
    setForm((current) => {
      const exists = current.preferences.includes(chip);
      return {
        ...current,
        preferences: exists
          ? current.preferences.filter((item) => item !== chip)
          : [...current.preferences, chip],
      };
    });
  }

  function handleTryExample() {
    if (isStreaming) return;
    setForm(TARKARLI_EXAMPLE);
    setErrors({});
    resetRunState();
  }

  function handleDestinationPick(destination: string) {
    setForm((current) => ({ ...current, destination }));
    if (errors.destination) {
      setErrors((current) => ({ ...current, destination: undefined }));
    }
  }

  function handleClear() {
    if (isStreaming) {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      requestIdRef.current += 1;
    }
    setForm(EMPTY_FORM);
    setErrors({});
    resetRunState();
  }

  function handleCancel() {
    if (!abortControllerRef.current) return;
    const activeId = requestIdRef.current;
    abortControllerRef.current.abort();
    abortControllerRef.current = null;
    if (requestIdRef.current !== activeId) return;
    setStreamStatus("cancelled");
    setStreamError(
      "Generation cancelled. Adjust inputs or submit again to retry.",
    );
  }

  function handlePaceKeyDown(
    event: React.KeyboardEvent<HTMLButtonElement>,
    currentIndex: number,
  ) {
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      nextIndex = (currentIndex + 1) % TRAVEL_PACES.length;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      nextIndex = (currentIndex - 1 + TRAVEL_PACES.length) % TRAVEL_PACES.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = TRAVEL_PACES.length - 1;
    }

    if (nextIndex === null) return;
    event.preventDefault();
    const nextPace = TRAVEL_PACES[nextIndex];
    setForm((current) => ({ ...current, pace: nextPace }));
    paceButtonRefs.current[nextIndex]?.focus();
  }

  function applySseEvent(event: SSEEvent, activeReqId: number) {
    if (requestIdRef.current !== activeReqId) return;

    if (event.type === "agent:progress" && isAgentId(event.agentId)) {
      const nextProgress = Math.max(
        0,
        Math.min(100, Math.round(event.progress)),
      );
      setAgentStates((prev) => ({
        ...prev,
        [event.agentId]: {
          ...prev[event.agentId],
          status: event.status,
          progress: nextProgress,
          message: event.message,
          timestamp: event.timestamp,
        },
      }));
      return;
    }

    if (event.type === "agent:conflict" && isAgentId(event.agentId)) {
      setStreamConflicts((prev) =>
        prev.some((c) => c.id === event.conflict.id)
          ? prev
          : [...prev, event.conflict],
      );
      setAgentStates((prev) => {
        const existing = prev[event.agentId];
        const hasConflict = existing.conflicts.some(
          (c) => c.id === event.conflict.id,
        );
        return {
          ...prev,
          [event.agentId]: {
            ...existing,
            status:
              existing.status === "error" || existing.status === "degraded"
                ? existing.status
                : "conflict",
            conflicts: hasConflict
              ? existing.conflicts
              : [...existing.conflicts, event.conflict],
            timestamp: event.timestamp,
          },
        };
      });
      return;
    }

    if (event.type === "agent:complete") {
      setResult(event.result);
      setStreamStatus("complete");
      setAgentStates((prev) => {
        const next = { ...prev };
        for (const resp of event.result.responses) {
          if (!isAgentId(resp.agentId)) continue;
          const rawStatus = resp.status as RuntimeAgentStatus;
          next[resp.agentId] = {
            ...next[resp.agentId],
            status: rawStatus,
            progress: 100,
            conflicts: resp.conflicts,
            message: next[resp.agentId].message || "Ready.",
            timestamp: event.timestamp,
          };
        }
        return next;
      });
      setStreamConflicts(event.result.conflicts);

      const persisted = savePlanToSessionStorage(event.result);
      if (persisted.saved) {
        setStorageNotice(null);
      } else {
        setStorageNotice(
          `${persisted.error ?? "Browser storage unavailable."} Showing your full plan below instead.`,
        );
      }
      return persisted.saved ? event.result.planId : null;
    }
    return null;
  }

  async function runPlanGeneration(payload: ApiGenerateRequestBody) {
    const nextReqId = requestIdRef.current + 1;
    requestIdRef.current = nextReqId;
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setAgentStates(createInitialAgentStates());
    setStreamConflicts([]);
    setFrameWarnings([]);
    setStreamError(null);
    setStorageNotice(null);
    setResult(null);
    setStreamStatus("streaming");

    requestAnimationFrame(() => {
      coordinationSectionRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "nearest",
      });
    });

    let sawComplete = false;

    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      };

      const response = await fetch("/api/plans/generate?stream=1", {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (requestIdRef.current !== nextReqId) return;

      if (!response.ok) {
        let errorMessage = `Request failed with HTTP ${response.status}.`;
        try {
          const errBody = (await response.json()) as {
            error?: string;
            fieldErrors?: Record<string, string>;
          };
          if (errBody.error) errorMessage = errBody.error;
          if (errBody.fieldErrors) {
            const mappedErrors: FormErrors = {};
            if (errBody.fieldErrors.destination) {
              mappedErrors.destination = errBody.fieldErrors.destination;
            }
            if (errBody.fieldErrors.days || errBody.fieldErrors.duration) {
              mappedErrors.days =
                errBody.fieldErrors.days ?? errBody.fieldErrors.duration;
            }
            if (errBody.fieldErrors.guests) {
              mappedErrors.guests = errBody.fieldErrors.guests;
            }
            if (errBody.fieldErrors.budgetCap) {
              mappedErrors.budgetInr = errBody.fieldErrors.budgetCap;
            }
            if (Object.keys(mappedErrors).length > 0) {
              setErrors(mappedErrors);
            }
          }
        } catch {
          // Keep HTTP status fallback message when body is not JSON.
        }
        setStreamStatus("error");
        setStreamError(errorMessage);
        return;
      }

      if (!response.body) {
        setStreamStatus("error");
        setStreamError("Streaming response body is unavailable.");
        return;
      }

      const contentType = response.headers.get("content-type") ?? "";
      if (!contentType.includes("text/event-stream")) {
        setStreamStatus("error");
        setStreamError(
          `Unexpected response content type: ${contentType || "unknown"}.`,
        );
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buffer = "";
      let sawStreamError = false;
      let pendingNavigatePlanId: string | null = null;

      const processBlock = (rawBlock: string) => {
        const frame = parseSseFrame(rawBlock);
        if (!frame) return;

        if (frame.eventType === "error") {
          sawStreamError = true;
          let message = "Stream reported a server error.";
          try {
            const parsedErr = JSON.parse(frame.data) as { error?: string };
            if (parsedErr.error) message = parsedErr.error;
          } catch {
            if (frame.data.trim()) message = frame.data.trim();
          }
          setStreamError(message);
          setStreamStatus("error");
          return;
        }

        try {
          const parsed: unknown = JSON.parse(frame.data);
          if (!isSseEvent(parsed)) {
            setFrameWarnings((prev) => [
              ...prev,
              "Received an unexpected update from the server.",
            ]);
            return;
          }
          if (parsed.type === "agent:complete") {
            sawComplete = true;
          }
          const planIdToNavigate = applySseEvent(parsed, nextReqId);
          if (planIdToNavigate) {
            pendingNavigatePlanId = planIdToNavigate;
          }
        } catch {
          setFrameWarnings((prev) => [
            ...prev,
            "Skipped an unreadable update frame.",
          ]);
        }
      };

      while (true) {
        const { value, done } = await reader.read();
        if (requestIdRef.current !== nextReqId) {
          await reader.cancel().catch(() => undefined);
          return;
        }
        if (done) break;

        buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
        let boundary = buffer.indexOf("\n\n");
        while (boundary !== -1) {
          const block = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          if (block.trim()) processBlock(block);
          boundary = buffer.indexOf("\n\n");
        }
      }

      buffer += decoder.decode().replace(/\r\n/g, "\n");
      if (buffer.trim()) {
        processBlock(buffer);
      }

      if (requestIdRef.current !== nextReqId) return;

      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }

      if (sawComplete) {
        if (pendingNavigatePlanId && !sawStreamError) {
          router.push(`/plans/${encodeURIComponent(pendingNavigatePlanId)}`);
        }
        return;
      }

      if (!sawStreamError) {
        setStreamStatus("error");
        setStreamError(
          "Connection ended before your travel plan finished generating.",
        );
      }
    } catch (err) {
      if (requestIdRef.current !== nextReqId) return;
      if (sawComplete) return;
      if (controller.signal.aborted) {
        setStreamStatus("cancelled");
        setStreamError(
          "Generation cancelled. Adjust inputs or submit again to retry.",
        );
        return;
      }
      const message =
        err instanceof Error
          ? `Connection interrupted: ${err.message}`
          : "Network error while generating your trip plan.";
      setStreamStatus("error");
      setStreamError(message);
    } finally {
      if (
        requestIdRef.current === nextReqId &&
        abortControllerRef.current === controller
      ) {
        abortControllerRef.current = null;
      }
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isStreaming) return;

    const validationErrors = validateForm(form);
    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors);
      return;
    }

    setErrors({});
    const payload = mapFormToApiPayload(form);
    await runPlanGeneration(payload);
  }

  async function handleSelectBudgetTier(tier: BudgetTierOption) {
    if (isStreaming) return;
    const nextTransportMode =
      form.transportMode === "any" ? tier.transitMode : form.transportMode;
    const nextForm: TripFormState = {
      ...form,
      budgetInr: "",
      budgetTier: tier.id,
      transportMode: nextTransportMode,
    };
    setForm(nextForm);
    setErrors({});
    const payload = mapFormToApiPayload(nextForm);
    await runPlanGeneration(payload);
  }

  const destinationResponse = result?.responses.find(
    (r) => r.agentId === "destination",
  );
  const staysResponse = result?.responses.find((r) => r.agentId === "stays");
  const culinaryResponse = result?.responses.find(
    (r) => r.agentId === "culinary",
  );
  const mobilityResponse = result?.responses.find(
    (r) => r.agentId === "mobility",
  );
  const itineraryResponse = result?.responses.find(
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
  const budgetPayload = isBudgetPayload(result?.reconciledBudget)
    ? result.reconciledBudget
    : undefined;

  const hasBudgetCap = typeof result?.requestEcho.budgetCap === "number";

  function scrollToPlanner(focusDestination = true) {
    const el = document.getElementById("plan-trip");
    el?.scrollIntoView({ behavior: "smooth", block: "start" });
    if (focusDestination) {
      window.setTimeout(() => destinationInputRef.current?.focus(), 420);
    }
  }

  function handleLoadSampleItinerary() {
    if (isStreaming) return;
    setForm(TARKARLI_EXAMPLE);
    setErrors({});
    resetRunState();
    setShowMorePrefs(true);
    scrollToPlanner(false);
  }

  return (
    <main className="relative overflow-x-clip">
      {/* 2. Hero Section */}
      <HeroSection onStartPlanning={() => scrollToPlanner(true)} />

      {/* 3. Floating Trip Planning Form (overlapping hero) */}
      <section
        id="plan-trip"
        className="relative z-20 mx-auto -mt-20 max-w-6xl scroll-mt-24 px-4 pb-8 sm:-mt-24 sm:px-6 lg:px-8"
      >
        <form
          onSubmit={handleSubmit}
          noValidate
          className="tw-surface-card rounded-3xl p-5 sm:p-7"
          aria-label="Trip planning request"
        >
          {/* Card Header */}
          <div>
            <h2 className="font-serif text-[1.5rem] font-semibold tracking-tight text-ink sm:text-[1.75rem]">
              Plan Your Dream Trip
            </h2>
            <p className="mt-0.5 text-[13.5px] text-ink-secondary">
              Tell us your travel preferences and let TripWeaver do the rest!
            </p>
          </div>

          {/* Compact Horizontal Desktop Form Row */}
          <div className="mt-5 grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-[1fr_1.1fr_1.1fr_0.95fr_1.05fr_auto] lg:items-end lg:gap-3">
            <div className="flex min-w-0 flex-col">
              <label
                htmlFor="trip-origin"
                className="mb-1.5 block text-[11px] font-semibold uppercase leading-none tracking-[0.12em] text-ink-secondary"
              >
                From
              </label>
              <input
                id="trip-origin"
                name="origin"
                type="text"
                value={form.origin}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    origin: event.target.value,
                  }))
                }
                placeholder="Your City"
                className="block h-[46px] w-full rounded-xl border border-border-strong bg-ivory/45 px-3.5 text-[14px] text-ink placeholder:text-ink-muted/75 transition-colors focus:border-accent focus:bg-surface focus:outline-none focus:ring-2 focus:ring-accent/20"
              />
            </div>

            <div className="flex min-w-0 flex-col">
              <label
                htmlFor="trip-destination"
                className="mb-1.5 block text-[11px] font-semibold uppercase leading-none tracking-[0.12em] text-ink-secondary"
              >
                To <span className="text-accent">*</span>
              </label>
              <input
                ref={destinationInputRef}
                id="trip-destination"
                name="destination"
                type="text"
                required
                list="destination-suggestions"
                value={form.destination}
                aria-invalid={Boolean(errors.destination)}
                aria-describedby={
                  errors.destination ? "trip-destination-error" : undefined
                }
                onChange={(event) => {
                  const value = event.target.value;
                  setForm((current) => ({ ...current, destination: value }));
                  if (errors.destination) {
                    setErrors((current) => ({
                      ...current,
                      destination: undefined,
                    }));
                  }
                }}
                placeholder="Destination"
                className={`block h-[46px] w-full rounded-xl border bg-ivory/45 px-3.5 text-[14px] text-ink placeholder:text-ink-muted/75 transition-colors focus:bg-surface focus:outline-none focus:ring-2 ${
                  errors.destination
                    ? "border-danger focus:border-danger focus:ring-danger/20"
                    : "border-border-strong focus:border-accent focus:ring-accent/20"
                }`}
              />
              <datalist id="destination-suggestions">
                {DESTINATION_SUGGESTIONS.map((place) => (
                  <option key={place} value={place} />
                ))}
              </datalist>
            </div>

            <div className="flex min-w-0 flex-col">
              <label
                htmlFor="trip-date"
                className="mb-1.5 block text-[11px] font-semibold uppercase leading-none tracking-[0.12em] text-ink-secondary"
              >
                Travel Dates
              </label>
              <TravelDatePicker
                id="trip-date"
                name="travelDate"
                value={form.travelDate}
                onChange={(isoDate) =>
                  setForm((current) => ({
                    ...current,
                    travelDate: isoDate,
                  }))
                }
              />
            </div>

            <div className="flex min-w-0 flex-col">
              <label
                htmlFor="trip-guests"
                className="mb-1.5 block text-[11px] font-semibold uppercase leading-none tracking-[0.12em] text-ink-secondary"
              >
                Travellers
              </label>
              <div className="relative">
                <select
                  id="trip-guests"
                  name="guests"
                  value={form.guests}
                  aria-invalid={Boolean(errors.guests)}
                  aria-describedby={
                    errors.guests ? "trip-guests-error" : undefined
                  }
                  onChange={(event) => {
                    setForm((current) => ({
                      ...current,
                      guests: event.target.value,
                    }));
                    if (errors.guests) {
                      setErrors((current) => ({
                        ...current,
                        guests: undefined,
                      }));
                    }
                  }}
                  className={`tw-select h-[46px] w-full cursor-pointer whitespace-nowrap rounded-xl border bg-ivory/45 pl-3.5 pr-9 text-[14px] leading-none text-ink transition-colors focus:bg-surface focus:outline-none focus:ring-2 ${
                    errors.guests
                      ? "border-danger focus:border-danger focus:ring-danger/20"
                      : "border-border-strong focus:border-accent focus:ring-accent/20"
                  }`}
                >
                  <option value="1">1 Adult</option>
                  <option value="2">2 Adults</option>
                  <option value="3">3 Travellers</option>
                  <option value="4">4 Travellers</option>
                  <option value="5">5 Travellers</option>
                  <option value="6">6 Travellers</option>
                  <option value="8">8 Travellers</option>
                  <option value="10">10 Travellers</option>
                  {![
                    "1",
                    "2",
                    "3",
                    "4",
                    "5",
                    "6",
                    "8",
                    "10",
                  ].includes(form.guests) && (
                    <option value={form.guests}>
                      {form.guests} Travellers
                    </option>
                  )}
                </select>
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-ink-secondary"
                >
                  <path d="M6 9l6 6 6-6" />
                </svg>
              </div>
            </div>

            <div className="flex min-w-0 flex-col">
              <label
                htmlFor="trip-budget-preset"
                className="mb-1.5 block text-[11px] font-semibold uppercase leading-none tracking-[0.12em] text-ink-secondary"
              >
                Budget (INR)
              </label>
              <div className="relative">
                <select
                  id="trip-budget-preset"
                  name="budgetPreset"
                  value={form.budgetPreset}
                  onChange={(event) => {
                    const presetId = event.target.value;
                    const preset = BUDGET_PRESETS.find((p) => p.id === presetId);
                    setForm((current) => ({
                      ...current,
                      budgetPreset: presetId,
                      budgetInr:
                        presetId === "custom"
                          ? current.budgetInr
                          : (preset?.cap ?? ""),
                      budgetTier: undefined,
                    }));
                    if (errors.budgetInr) {
                      setErrors((current) => ({
                        ...current,
                        budgetInr: undefined,
                      }));
                    }
                  }}
                  className="tw-select h-[46px] w-full cursor-pointer whitespace-nowrap rounded-xl border border-border-strong bg-ivory/45 pl-3.5 pr-9 text-[14px] leading-none text-ink transition-colors focus:border-accent focus:bg-surface focus:outline-none focus:ring-2 focus:ring-accent/20"
                >
                  {BUDGET_PRESETS.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.label}
                    </option>
                  ))}
                </select>
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-ink-secondary"
                >
                  <path d="M6 9l6 6 6-6" />
                </svg>
              </div>
            </div>

            <button
              type="submit"
              disabled={isStreaming}
              className="inline-flex h-[46px] cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-accent px-6 text-[14px] font-semibold text-ivory shadow-xs transition-all hover:bg-accent-hover hover:shadow-md disabled:cursor-not-allowed disabled:opacity-60 sm:col-span-2 lg:col-span-1"
            >
              <span>{isStreaming ? "Planning..." : "Plan My Journey"}</span>
              {!isStreaming && <span aria-hidden="true">→</span>}
            </button>
          </div>

          {/* Inline Field Errors */}
          {(errors.destination || errors.guests || errors.days || errors.budgetInr) && (
            <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-xs font-medium text-danger" role="alert">
              {errors.destination && (
                <p id="trip-destination-error">{errors.destination}</p>
              )}
              {errors.guests && <p id="trip-guests-error">{errors.guests}</p>}
              {errors.days && <p id="trip-days-error">{errors.days}</p>}
              {errors.budgetInr && (
                <p id="trip-budget-error">{errors.budgetInr}</p>
              )}
            </div>
          )}

          {/* Quick Actions & Expandable Detailed Preferences */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border-warm/80 pt-3.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs text-ink-muted">
              <span className="font-medium text-ink-secondary">Popular:</span>
              {DESTINATION_SUGGESTIONS.slice(0, 5).map((place) => (
                <button
                  key={place}
                  type="button"
                  onClick={() => handleDestinationPick(place)}
                  className={
                    form.destination.toLowerCase() === place.toLowerCase()
                      ? "cursor-pointer rounded-full bg-accent-soft px-2.5 py-0.5 font-semibold text-accent-ink transition-colors"
                      : "cursor-pointer rounded-full px-2.5 py-0.5 text-ink-secondary transition-colors hover:bg-linen hover:text-ink"
                  }
                >
                  {place}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {isStreaming && (
                <button
                  type="button"
                  onClick={handleCancel}
                  className="inline-flex cursor-pointer items-center justify-center rounded-full border border-danger/40 bg-danger-soft px-3.5 py-1.5 text-xs font-semibold text-danger transition-colors hover:bg-danger/10"
                >
                  Cancel Generation
                </button>
              )}

              <button
                type="button"
                disabled={isStreaming}
                onClick={handleTryExample}
                className="cursor-pointer rounded-full border border-border-strong bg-ivory/70 px-3 py-1.5 text-xs font-medium text-ink transition-colors hover:bg-linen disabled:cursor-not-allowed disabled:opacity-60"
              >
                Try Tarkarli Example
              </button>

              <button
                type="button"
                aria-expanded={showMorePrefs}
                aria-controls="detailed-trip-preferences"
                onClick={() => setShowMorePrefs((prev) => !prev)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border-warm bg-surface px-3 py-1.5 text-xs font-semibold text-accent-ink transition-colors hover:border-accent hover:bg-accent-soft/50"
              >
                <span>{showMorePrefs ? "Fewer Preferences" : "More Preferences"}</span>
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  className={`transition-transform duration-200 ${showMorePrefs ? "rotate-180" : ""}`}
                >
                  <path d="M6 9l6 6 6-6" />
                </svg>
              </button>
            </div>
          </div>

          {/* Expandable Detailed Planning Preferences (preserves all existing fields) */}
          {showMorePrefs && (
            <div
              id="detailed-trip-preferences"
              className="mt-4 space-y-4 rounded-2xl border border-border-warm bg-linen/35 p-4 sm:p-5"
            >
              <div>
                <label
                  htmlFor="trip-prompt"
                  className="block text-xs font-semibold uppercase tracking-wide text-ink-secondary"
                >
                  Detailed travel request
                </label>
                <textarea
                  id="trip-prompt"
                  name="prompt"
                  rows={2}
                  value={form.prompt}
                  onChange={(event) => {
                    const value = event.target.value;
                    setForm((current) => ({ ...current, prompt: value }));
                  }}
                  placeholder="Describe your ideal trip — e.g. beachside stay, pure vegetarian dining, relaxed pace."
                  className="mt-1.5 block w-full resize-y rounded-xl border border-border-strong bg-surface px-3.5 py-2.5 text-sm leading-relaxed text-ink placeholder:text-ink-muted/75 transition-colors focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label
                    htmlFor="trip-days"
                    className="block text-xs font-semibold uppercase tracking-wide text-ink-secondary"
                  >
                    Number of days
                  </label>
                  <input
                    id="trip-days"
                    name="days"
                    type="number"
                    min={1}
                    max={30}
                    step={1}
                    inputMode="numeric"
                    value={form.days}
                    aria-invalid={Boolean(errors.days)}
                    onChange={(event) => {
                      setForm((current) => ({
                        ...current,
                        days: event.target.value,
                      }));
                      if (errors.days) {
                        setErrors((current) => ({
                          ...current,
                          days: undefined,
                        }));
                      }
                    }}
                    className="mt-1.5 block h-[42px] w-full rounded-xl border border-border-strong bg-surface px-3.5 text-sm text-ink focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
                  />
                </div>

                <div>
                  <label
                    htmlFor="trip-budget"
                    className="block text-xs font-semibold uppercase tracking-wide text-ink-secondary"
                  >
                    Exact budget cap (INR)
                  </label>
                  <div className="relative mt-1.5">
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-sm font-medium text-ink-muted"
                    >
                      ₹
                    </span>
                    <input
                      id="trip-budget"
                      name="budgetInr"
                      type="number"
                      min={0}
                      step={500}
                      inputMode="numeric"
                      value={form.budgetInr}
                      aria-invalid={Boolean(errors.budgetInr)}
                      onChange={(event) => {
                        setForm((current) => ({
                          ...current,
                          budgetInr: event.target.value,
                          budgetPreset: "custom",
                          budgetTier: undefined,
                        }));
                        if (errors.budgetInr) {
                          setErrors((current) => ({
                            ...current,
                            budgetInr: undefined,
                          }));
                        }
                      }}
                      placeholder="e.g. 60000"
                      className="block h-[42px] w-full rounded-xl border border-border-strong bg-surface pl-8 pr-3.5 text-sm text-ink placeholder:text-ink-muted/75 focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
                    />
                  </div>
                </div>

                <div>
                  <span
                    id="trip-pace-label"
                    className="block text-xs font-semibold uppercase tracking-wide text-ink-secondary"
                  >
                    Travel pace
                  </span>
                  <div
                    role="radiogroup"
                    aria-labelledby="trip-pace-label"
                    className="mt-1.5 grid h-[42px] grid-cols-3 gap-1 rounded-xl border border-border-strong bg-ivory p-1"
                  >
                    {TRAVEL_PACES.map((pace, index) => {
                      const selected = form.pace === pace;
                      return (
                        <button
                          key={pace}
                          ref={(el) => {
                            paceButtonRefs.current[index] = el;
                          }}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          tabIndex={selected ? 0 : -1}
                          onKeyDown={(event) => handlePaceKeyDown(event, index)}
                          onClick={() =>
                            setForm((current) => ({ ...current, pace }))
                          }
                          className={
                            selected
                              ? "cursor-pointer rounded-lg bg-surface text-xs font-semibold text-ink shadow-xs transition-colors"
                              : "cursor-pointer rounded-lg text-xs font-medium text-ink-secondary transition-colors hover:text-ink"
                          }
                        >
                          {pace}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Transport Mode Selector */}
              <fieldset>
                <legend className="text-xs font-semibold uppercase tracking-wide text-ink-secondary">
                  Preferred transport
                </legend>
                <div className="mt-2 flex flex-wrap gap-2">
                  {TRANSPORT_MODE_OPTIONS.map((modeOpt) => {
                    const selected = form.transportMode === modeOpt.id;
                    return (
                      <button
                        key={modeOpt.id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() =>
                          setForm((current) => ({
                            ...current,
                            transportMode: modeOpt.id,
                          }))
                        }
                        className={
                          selected
                            ? "cursor-pointer rounded-full border border-accent bg-accent-soft px-3.5 py-1.5 text-xs font-semibold text-accent-ink transition-colors"
                            : "cursor-pointer rounded-full border border-border-warm bg-surface px-3.5 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:border-border-strong hover:text-ink"
                        }
                      >
                        {modeOpt.label}
                      </button>
                    );
                  })}
                </div>
              </fieldset>

              {/* Preference Chips */}
              <fieldset>
                <legend className="text-xs font-semibold uppercase tracking-wide text-ink-secondary">
                  Amenities &amp; Dietary Preferences
                </legend>
                <div className="mt-2 flex flex-wrap gap-2">
                  {PREFERENCE_CHIPS.map((chip) => {
                    const selected = form.preferences.includes(chip);
                    return (
                      <button
                        key={chip}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => togglePreference(chip)}
                        className={
                          selected
                            ? "inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-accent bg-accent-soft px-3.5 py-1.5 text-xs font-semibold text-accent-ink transition-colors"
                            : "inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border-warm bg-surface px-3.5 py-1.5 text-xs font-medium text-ink-secondary transition-colors hover:border-border-strong hover:text-ink"
                        }
                      >
                        {selected && (
                          <svg
                            width="12"
                            height="12"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2.5"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                          >
                            <path d="M20 6L9 17l-5-5" />
                          </svg>
                        )}
                        {chip}
                      </button>
                    );
                  })}
                </div>
              </fieldset>

              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border-warm/80 pt-3">
                <button
                  type="button"
                  onClick={handleClear}
                  className="cursor-pointer rounded-full px-3.5 py-1.5 text-xs font-medium text-ink-muted transition-colors hover:bg-surface hover:text-ink"
                >
                  Clear All Fields
                </button>
              </div>
            </div>
          )}
        </form>
      </section>

      {/* Real SSE Coordination & Inline Result Preview */}
      {streamStatus !== "idle" && (
        <section
          ref={coordinationSectionRef}
          id="coordination"
          aria-live="polite"
          className="border-b border-border-warm bg-linen/35 py-12 sm:py-14"
        >
          <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-accent-ink">
                  Preparing Your Trip
                </p>
                <h2 className="mt-1.5 font-serif text-2xl font-semibold tracking-tight text-ink sm:text-3xl">
                  Building Your Travel Plan
                </h2>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {isStreaming && (
                  <button
                    type="button"
                    onClick={handleCancel}
                    className="inline-flex cursor-pointer items-center justify-center rounded-lg border border-danger/40 bg-danger-soft px-3.5 py-2 text-xs font-semibold text-danger transition-colors hover:bg-danger/10"
                  >
                    Cancel
                  </button>
                )}
                <span className="inline-flex items-center rounded-full border border-border-strong bg-surface px-3 py-1 text-xs font-semibold text-ink">
                  {streamStatus === "streaming" && "Planning…"}
                  {streamStatus === "complete" && "Ready"}
                  {streamStatus === "cancelled" && "Cancelled"}
                  {streamStatus === "error" && "Error"}
                </span>
              </div>
            </div>

            {/* Stream Error / Cancellation Banner */}
            {streamError && (
              <div
                role="alert"
                className={`mt-5 rounded-xl border p-4 text-sm ${
                  streamStatus === "cancelled"
                    ? "border-border-strong bg-surface text-ink"
                    : "border-danger/35 bg-danger-soft text-danger"
                }`}
              >
                <p className="font-semibold">
                  {streamStatus === "cancelled"
                    ? "Generation cancelled"
                    : "Unable to complete generation"}
                </p>
                <p className="mt-1 text-xs leading-relaxed">{streamError}</p>
              </div>
            )}

            {/* Frame Warnings */}
            {frameWarnings.length > 0 && (
              <div
                role="status"
                className="mt-4 rounded-xl border border-amber-700/30 bg-amber-50 p-3.5 text-xs text-amber-900"
              >
                <p className="font-semibold">Stream warnings</p>
                <ul className="mt-1 list-disc pl-4">
                  {frameWarnings.map((warning, idx) => (
                    <li key={idx}>{warning}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* 6 Agent Live Cards */}
            <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {AGENT_ORDER.map((agentId) => {
                const state = agentStates[agentId];
                const meta = AGENT_LABELS[agentId];
                const badge = statusBadgeMeta(state.status);

                return (
                  <article
                    key={agentId}
                    className="tw-agent-card flex flex-col rounded-2xl p-4"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold text-ink">
                          {meta.title}
                        </h3>
                        <p className="text-[11px] text-ink-muted">
                          {meta.role}
                        </p>
                      </div>
                      <span
                        className={`inline-flex shrink-0 items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${badge.classes}`}
                      >
                        {badge.label}
                      </span>
                    </div>

                    <div className="mt-3">
                      <div className="flex items-center justify-between text-[11px] text-ink-muted">
                        <span>Progress</span>
                        <span className="font-medium text-ink-secondary">
                          {state.progress}%
                        </span>
                      </div>
                      <div
                        role="progressbar"
                        aria-valuenow={state.progress}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-label={`${meta.title} progress`}
                        className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-linen"
                      >
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${badge.barClass}`}
                          style={{ width: `${state.progress}%` }}
                        />
                      </div>
                    </div>

                    <p className="mt-3 flex-1 text-xs leading-relaxed text-ink-secondary">
                      {state.message}
                    </p>

                    {state.conflicts.length > 0 && (
                      <div className="mt-3 flex items-center justify-end border-t border-border-warm pt-2.5">
                        <span className="text-[10px] font-semibold text-amber-900">
                          Needs attention
                        </span>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>

            {/* Streamed Planning Notes (before complete) */}
            {streamConflicts.length > 0 && !result && (
              <div className="mt-6 rounded-2xl border border-amber-700/30 bg-amber-50/70 p-4">
                <h3 className="text-sm font-semibold text-amber-950">
                  Planning Notes ({streamConflicts.length})
                </h3>
                <ul className="mt-2 space-y-2 text-xs text-amber-950">
                  {streamConflicts.map((conflict) => (
                    <li
                      key={conflict.id}
                      className="rounded-lg border border-amber-700/20 bg-surface p-3"
                    >
                      <span className="inline-flex rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
                        {AGENT_LABELS[conflict.agentId]?.title ?? "Trip Note"}
                      </span>
                      <p className="mt-1.5 text-ink-secondary">
                        {conflict.message}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Inline Result Preview */}
            {result && (
              <div className="tw-surface-card mt-8 rounded-2xl p-5 sm:p-7">
                <div className="flex flex-col gap-3 border-b border-border-warm pb-5 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-[0.14em] text-accent-ink">
                      Your Travel Plan
                    </p>
                    <h3 className="mt-1 font-serif text-2xl font-semibold text-ink sm:text-3xl">
                      {result.requestEcho.origin
                        ? `${result.requestEcho.origin} → ${result.requestEcho.destination}`
                        : result.requestEcho.destination}
                    </h3>
                    <p className="mt-1 text-xs text-ink-muted">
                      Prepared {formatReadableDate(result.generatedAt)}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {!storageNotice && (
                      <Link
                        href={`/plans/${encodeURIComponent(result.planId)}`}
                        className="inline-flex shrink-0 items-center rounded-full bg-espresso px-3.5 py-1.5 text-xs font-semibold text-ivory transition-colors hover:bg-espresso-hover"
                      >
                        Open Results Page →
                      </Link>
                    )}
                  </div>
                </div>

                {storageNotice && (
                  <div
                    role="status"
                    className="mt-4 rounded-xl border border-amber-700/30 bg-amber-50 p-3 text-xs text-amber-950"
                  >
                    {storageNotice}
                  </div>
                )}

                {/* Top Summary KPIs */}
                <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="rounded-xl border border-border-warm bg-ivory p-3.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
                      Duration
                    </p>
                    <p className="mt-1 text-lg font-semibold text-ink">
                      {result.requestEcho.days}d / {result.requestEcho.nights}n
                    </p>
                    <p className="text-xs capitalize text-ink-secondary">
                      Pace: {result.requestEcho.pace ?? "balanced"}
                    </p>
                  </div>

                  <div className="rounded-xl border border-border-warm bg-ivory p-3.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
                      Party
                    </p>
                    <p className="mt-1 text-lg font-semibold text-ink">
                      {result.requestEcho.guests} guest
                      {result.requestEcho.guests === 1 ? "" : "s"}
                    </p>
                    {staysPayload && (
                      <p className="text-xs text-ink-secondary">
                        {staysPayload.roomsNeeded} room
                        {staysPayload.roomsNeeded === 1 ? "" : "s"} required
                      </p>
                    )}
                  </div>

                  <div className="rounded-xl border border-border-warm bg-ivory p-3.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
                      Estimated Budget
                    </p>
                    <p className="mt-1 text-lg font-semibold text-ink">
                      {budgetPayload
                        ? formatInr(budgetPayload.total, budgetPayload.currency)
                        : "—"}
                    </p>
                    {budgetPayload && (
                      <p className="text-xs text-ink-secondary">
                        {formatInr(
                          budgetPayload.perPerson,
                          budgetPayload.currency,
                        )}{" "}
                        / guest
                      </p>
                    )}
                  </div>

                  <div className="rounded-xl border border-border-warm bg-ivory p-3.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
                      Budget Status
                    </p>
                    {hasBudgetCap && budgetPayload ? (
                      <>
                        <p
                          className={`mt-1 text-lg font-semibold ${
                            budgetPayload.overCap
                              ? "text-danger"
                              : "text-emerald-900"
                          }`}
                        >
                          {budgetPayload.overCap ? "Over Budget" : "Within Budget"}
                        </p>
                        <p className="text-xs text-ink-secondary">
                          Budget cap:{" "}
                          {formatInr(
                            result.requestEcho.budgetCap as number,
                            budgetPayload.currency,
                          )}{" "}
                          (
                          {budgetPayload.variance > 0
                            ? "+"
                            : budgetPayload.variance < 0
                              ? "-"
                              : ""}
                          {formatInr(
                            Math.abs(budgetPayload.variance),
                            budgetPayload.currency,
                          )}
                          )
                        </p>
                      </>
                    ) : (
                      <>
                        <p className="mt-1 text-lg font-semibold text-ink">
                          Flexible Budget
                        </p>
                        <p className="text-xs text-ink-secondary">
                          Add a budget cap to track spending
                        </p>
                      </>
                    )}
                  </div>
                </div>

                {/* Budget Breakdown */}
                {budgetPayload && (
                  <div className="mt-6 rounded-xl border border-border-warm bg-surface p-4">
                    <h4 className="text-sm font-semibold text-ink">
                      Budget Breakdown
                    </h4>
                    <div className="mt-3 grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                      <div>
                        <p className="text-ink-muted">Stays</p>
                        <p className="mt-0.5 font-semibold text-ink">
                          {formatInr(
                            budgetPayload.breakdown.stays,
                            budgetPayload.currency,
                          )}
                        </p>
                      </div>
                      <div>
                        <p className="text-ink-muted">Dining</p>
                        <p className="mt-0.5 font-semibold text-ink">
                          {formatInr(
                            budgetPayload.breakdown.culinary,
                            budgetPayload.currency,
                          )}
                        </p>
                      </div>
                      <div>
                        <p className="text-ink-muted">Transport</p>
                        <p className="mt-0.5 font-semibold text-ink">
                          {formatInr(
                            budgetPayload.breakdown.mobility,
                            budgetPayload.currency,
                          )}
                        </p>
                      </div>
                      <div>
                        <p className="text-ink-muted">Activities</p>
                        <p className="mt-0.5 font-semibold text-ink">
                          {formatInr(
                            budgetPayload.breakdown.itinerary,
                            budgetPayload.currency,
                          )}
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {/* Suggested Budget Tiers (when no custom cap or tier was requested) */}
                {budgetPayload?.tierOptions &&
                  budgetPayload.tierOptions.length > 0 &&
                  !hasBudgetCap && (
                    <div className="mt-5 rounded-xl border border-border-warm bg-surface p-4">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <div>
                          <h4 className="text-sm font-semibold text-ink">
                            Suggested Budget Tiers
                          </h4>
                          <p className="mt-0.5 text-xs text-ink-secondary">
                            Select a tier to lock its transit class and stay level.
                          </p>
                        </div>
                      </div>
                      <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-3">
                        {budgetPayload.tierOptions.map((tier) => (
                          <button
                            key={tier.id}
                            type="button"
                            disabled={isStreaming}
                            onClick={() => void handleSelectBudgetTier(tier)}
                            className={`flex h-full cursor-pointer flex-col rounded-xl border p-3.5 text-left transition-all hover:border-accent disabled:opacity-60 ${
                              tier.recommended
                                ? "border-accent/55 bg-accent-soft/45"
                                : "border-border-warm bg-ivory"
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
                            <p className="mt-1.5 font-serif text-xl font-semibold text-ink">
                              {formatInr(tier.total, budgetPayload.currency)}
                            </p>
                            <p className="text-[11px] text-ink-secondary">
                              {formatInr(tier.perPerson, budgetPayload.currency)}{" "}
                              / guest
                            </p>
                            <p className="mt-2 text-xs font-medium text-ink">
                              {tier.transitModeLabel} · {tier.stayLabel}
                            </p>
                            <p className="mt-1 text-[11px] leading-relaxed text-ink-muted">
                              {tier.tagline}
                            </p>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                {/* Counter-Proposal (only when returned by backend) */}
                {budgetPayload?.counterProposal && (
                  <div className="mt-5 rounded-xl border border-accent/40 bg-accent-soft/65 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="text-sm font-semibold text-accent-ink">
                        Suggested Budget Adjustments
                      </h4>
                      <span className="text-xs font-semibold text-ink">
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
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-ink-secondary">
                      {budgetPayload.counterProposal.rationale}
                    </p>
                    {budgetPayload.counterProposal.changes.length > 0 && (
                      <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-ink">
                        {budgetPayload.counterProposal.changes.map(
                          (change, idx) => (
                            <li key={idx}>{change}</li>
                          ),
                        )}
                      </ul>
                    )}
                  </div>
                )}

                {/* Planning Notes */}
                {result.conflicts.length > 0 && (
                  <div className="mt-5 rounded-xl border border-amber-700/30 bg-amber-50/70 p-4">
                    <h4 className="text-sm font-semibold text-amber-950">
                      Planning Notes ({result.conflicts.length})
                    </h4>
                    <ul className="mt-2.5 space-y-2 text-xs">
                      {result.conflicts.map((conflict) => (
                        <li
                          key={conflict.id}
                          className="rounded-lg border border-amber-700/20 bg-surface p-3"
                        >
                          <span className="inline-flex rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-950">
                            {AGENT_LABELS[conflict.agentId]?.title ?? "Trip Note"}
                          </span>
                          <p className="mt-1.5 text-ink-secondary">
                            {conflict.message}
                          </p>
                          {conflict.resolution && (
                            <p className="mt-1 text-ink-muted">
                              <span className="font-medium text-ink-secondary">
                                Recommendation:
                              </span>{" "}
                              {conflict.resolution}
                            </p>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Domain Summary Cards (strictly derived from returned payloads) */}
                <div className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-2">
                  {staysPayload && (
                    <div className="rounded-xl border border-border-warm bg-ivory/70 p-4">
                      <h4 className="text-sm font-semibold text-ink">
                        Stays Options ({staysPayload.options.length})
                      </h4>
                      <p className="mt-1 text-xs text-ink-secondary">
                        {staysPayload.familySplitNote}
                      </p>
                      <ul className="mt-3 space-y-2">
                        {staysPayload.options.slice(0, 3).map((stay: StayOption) => (
                          <li
                            key={stay.id}
                            className="rounded-lg border border-border-warm bg-surface p-3 text-xs"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div>
                                <p className="font-semibold text-ink">
                                  {stay.name}
                                </p>
                                <p className="text-ink-muted">{stay.location}</p>
                              </div>
                              <p className="font-semibold text-ink">
                                {formatInr(stay.pricePerNight)}/night
                              </p>
                            </div>
                            <p className="mt-1 text-ink-secondary">
                              Total stay: {formatInr(stay.totalStayCost)} ·{" "}
                              {stay.amenities.map(formatAmenityLabel).join(", ")}
                            </p>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {itineraryPayload && (
                    <div className="rounded-xl border border-border-warm bg-ivory/70 p-4">
                      <h4 className="text-sm font-semibold text-ink">
                        Itinerary ({itineraryPayload.days.length} days)
                      </h4>
                      <ul className="mt-3 space-y-2.5 text-xs">
                        {itineraryPayload.days.map((day) => (
                          <li
                            key={day.day}
                            className="rounded-lg border border-border-warm bg-surface p-3"
                          >
                            <p className="font-semibold text-ink">
                              Day {day.day}: {day.title}
                            </p>
                            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-ink-secondary">
                              {day.activities.map((activity, idx) => (
                                <li key={idx}>{activity}</li>
                              ))}
                            </ul>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {(destinationPayload || culinaryPayload || mobilityPayload) && (
                    <div className="rounded-xl border border-border-warm bg-ivory/70 p-4 lg:col-span-2">
                      <h4 className="text-sm font-semibold text-ink">
                        Destination, Dining &amp; Transport
                      </h4>
                      <div className="mt-3 grid grid-cols-1 gap-3 text-xs md:grid-cols-3">
                        {destinationPayload && (
                          <div className="rounded-lg border border-border-warm bg-surface p-3">
                            <p className="font-semibold text-ink">
                              Destination
                            </p>
                            <p className="mt-1 text-ink-secondary">
                              {destinationPayload.suitabilityNote}
                            </p>
                            <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-ink-muted">
                              {destinationPayload.highlights.map((h, i) => (
                                <li key={i}>{h}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {culinaryPayload && (
                          <div className="rounded-lg border border-border-warm bg-surface p-3">
                            <p className="font-semibold text-ink">Dining</p>
                            <p className="mt-1 text-ink-secondary">
                              Estimated:{" "}
                              {formatInr(culinaryPayload.estimatedCost)} (
                              {formatInr(culinaryPayload.dailyCost)}/day)
                            </p>
                            <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-ink-muted">
                              {culinaryPayload.venues.map((v, i) => (
                                <li key={i}>{v}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {mobilityPayload && (
                          <div className="rounded-lg border border-border-warm bg-surface p-3">
                            <p className="font-semibold text-ink">Transport</p>
                            <p className="mt-1 text-ink-secondary">
                              {mobilityPayload.recommendedMode}
                            </p>
                            <p className="mt-1.5 text-ink-muted">
                              Estimated:{" "}
                              {formatInr(mobilityPayload.estimatedCost)} (
                              {formatInr(mobilityPayload.dailyCost)}/day)
                            </p>
                            {mobilityPayload.transitOptions &&
                              mobilityPayload.transitOptions.length > 0 && (
                                <ul className="mt-2.5 space-y-1.5 border-t border-border-warm pt-2 text-[11px]">
                                  {mobilityPayload.transitOptions.map((opt) => (
                                    <li
                                      key={opt.mode}
                                      className="rounded-md border border-border-warm bg-ivory px-2.5 py-1.5"
                                    >
                                      <div className="flex items-center justify-between gap-2 font-semibold text-ink">
                                        <span>{opt.label}</span>
                                        <span>
                                          {formatInr(
                                            opt.totalTransitCost,
                                            opt.currency,
                                          )}
                                        </span>
                                      </div>
                                      <p className="text-ink-muted">
                                        {opt.serviceClass} · {opt.departureWindow}{" "}
                                        ({Math.round(opt.durationMinutes / 60)}h{" "}
                                        {opt.durationMinutes % 60}m)
                                      </p>
                                      {!opt.directAvailable &&
                                        opt.hubTransferNote && (
                                          <p className="mt-0.5 text-accent-ink">
                                            {opt.hubTransferNote}
                                          </p>
                                        )}
                                    </li>
                                  ))}
                                </ul>
                              )}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {/* 4. Featured Destinations Section */}
      <FeaturedDestinationsSection />

      {/* 6. Personalized Travel Planning Section */}
      <PersonalizedTravelSection
        onStartPlanning={() => scrollToPlanner(true)}
      />

      {/* 7. Sample Itinerary Section */}
      <SampleItinerarySection onViewFullItinerary={handleLoadSampleItinerary} />

      {/* 8. Why Choose TripWeaver Section */}
      <WhyChooseSection />

      {/* 9. Final Call To Action */}
      <FinalCtaBanner onStartPlanning={() => scrollToPlanner(true)} />

      {/* 10. Footer */}
      <SiteFooter />
    </main>
  );
}
