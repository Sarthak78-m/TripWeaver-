"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type {
  AssistantHoldDraft,
  AssistantSuggestedOption,
} from "@/app/api/assistant/chat/route";
import type { DestinationListResult, KitchenType } from "@/data/types";
import type {
  BudgetTierId,
  BudgetTierOption,
  PlanGenerateResult,
  StayOption,
  StaysPayload,
  TransitFareOption,
  TransportModePreference,
  TripPace,
} from "@/lib/types";

interface ParsedConstraints {
  origin: string;
  originExplicit: boolean;
  destination: string;
  destinationExplicit: boolean;
  days: number;
  nights: number;
  guests: number;
  budgetCap?: number;
  budgetTier?: BudgetTierId;
  transportMode?: TransportModePreference;
  pace: TripPace;
  dietary: string[];
  amenities: string[];
}

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  summaryMeta?: string;
  suggestedOptions?: AssistantSuggestedOption[];
}

interface ConfirmedHoldReceipt {
  holdId: string;
  planId: string;
  destination: string;
  stayName: string;
  roomsNeeded: number;
  guests: number;
  leadGuestName: string;
  contact: string;
  arrivalDate: string;
  pickupSlot: string;
  dietaryNotes: string;
  totalAmount: number;
  currency: string;
  confirmedAt: string;
}

type ProviderChoice = "openai" | "gemini" | "openrouter" | "groq" | "custom";

const PROVIDER_LABELS: Record<ProviderChoice, string> = {
  openai: "OpenAI",
  gemini: "Gemini",
  openrouter: "OpenRouter",
  groq: "Groq",
  custom: "Custom Endpoint",
};

const KNOWN_DESTINATIONS = [
  "Tarkarli",
  "Rishikesh",
  "Manali",
  "Coorg",
  "Ooty",
  "Ladakh",
  "Kutch",
  "Alibaug",
  "Ganpatipule",
  "Goa",
  "Lonavala",
  "Mahabaleshwar",
  "Jaipur",
] as const;

const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  twelve: 12,
};

const PICKUP_SLOTS = [
  "06:30 – Morning Highway Pickup",
  "09:30 – Mid-Morning Transfer",
  "14:00 – Standard Check-In Window",
  "18:00 – Evening Arrival Transfer",
] as const;

function parseCountToken(token: string | undefined): number | null {
  if (!token) return null;
  const cleaned = token.trim().toLowerCase();
  if (/^\d+$/.test(cleaned)) return Number.parseInt(cleaned, 10);
  return NUMBER_WORDS[cleaned] ?? null;
}

function defaultArrivalDateIso(): string {
  const d = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

function formatInr(amount: number, currency = "INR"): string {
  const rounded = Number.isFinite(amount) ? Math.round(amount) : 0;
  return currency === "INR"
    ? `₹${rounded.toLocaleString("en-IN")}`
    : `${currency} ${rounded.toLocaleString("en-IN")}`;
}

function formatConstraintTag(tag: string): string {
  return tag
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function sanitizeAndSavePlan(result: PlanGenerateResult): void {
  try {
    if (typeof window === "undefined" || !window.sessionStorage) return;
    const safeEcho = { ...result.requestEcho } as Record<string, unknown>;
    delete safeEcho.byokKey;
    delete safeEcho.apiKey;
    delete safeEcho.token;
    delete safeEcho.secret;
    const safeResult: PlanGenerateResult = {
      ...result,
      requestEcho: safeEcho as unknown as PlanGenerateResult["requestEcho"],
    };
    window.sessionStorage.setItem(
      `tripweaver:plan:${result.planId}`,
      JSON.stringify({ result: safeResult })
    );
  } catch {
    // Ignore storage access errors.
  }
}

function inferDestinationFromPathname(pathname: string): string | undefined {
  if (!pathname.startsWith("/destinations/")) return undefined;
  const slug = pathname.slice("/destinations/".length).split("/")[0]?.trim();
  if (!slug) return undefined;
  const known = KNOWN_DESTINATIONS.find(
    (item) => item.toLowerCase() === slug.toLowerCase()
  );
  if (known) return known;
  return slug
    .split("-")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

const MONTH_NAMES = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
] as const;

const NON_LOCATION_WORDS = new Set<string>([
  ...MONTH_NAMES,
  "jan",
  "feb",
  "mar",
  "apr",
  "jun",
  "jul",
  "aug",
  "sep",
  "sept",
  "oct",
  "nov",
  "dec",
  "today",
  "tomorrow",
  "tonight",
  "weekend",
  "summer",
  "winter",
  "monsoon",
  "spring",
  "stay",
  "eat",
  "visit",
  "see",
  "go",
  "do",
  "plan",
  "book",
  "make",
  "find",
  "check",
  "get",
  "know",
  "you",
  "me",
  "us",
  "here",
  "there",
  "spot",
  "place",
  "destination",
]);

function isCleanLocationCandidate(candidate: string | undefined): boolean {
  if (!candidate) return false;
  const cleaned = candidate.trim().toLowerCase();
  if (!cleaned || cleaned.length < 2) return false;
  const words = cleaned.split(/\s+/);
  return !words.some((w) => NON_LOCATION_WORDS.has(w));
}

function detectChatTransportMode(
  lower: string
): TransportModePreference | undefined {
  if (/\b(?:flight|flights|air|airplane|aeroplane|fly)\b/.test(lower)) {
    return "flight";
  }
  if (/\b(?:train|trains|rail|railway|vande\s+bharat|express)\b/.test(lower)) {
    return "train";
  }
  if (/\b(?:private\s+travels|travels|sleeper\s+bus|volvo)\b/.test(lower)) {
    return "travels";
  }
  if (/\b(?:bus|buses|coach)\b/.test(lower)) {
    return "bus";
  }
  if (/\b(?:self[\s-]?drive|private\s+car|cab|taxi|sedan|suv|innova)\b/.test(lower)) {
    return "car";
  }
  return undefined;
}

function detectChatBudgetTier(lower: string): BudgetTierId | undefined {
  if (/\b(?:luxury|premium|deluxe|upscale)\b/.test(lower)) {
    return "premium";
  }
  if (/\b(?:comfort|balanced|mid[\s-]?range)\b/.test(lower)) {
    return "comfort";
  }
  if (
    /\b(?:economical|value\s+tier|budget[\s-]?friendly|budget\s+tier|shoestring|cheap(?:est)?)\b/.test(
      lower
    )
  ) {
    return "budget";
  }
  return undefined;
}

export function parseTravelConstraints(
  rawPrompt: string,
  defaultDestination?: string
): ParsedConstraints {
  const text = rawPrompt.trim();
  const lower = text.toLowerCase();

  // Strip month-range phrases (e.g. "march to may") before extracting origin/destination.
  const strippedForLocations = text.replace(
    /\b(?:in|from)?\s*(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(?:to|-|through|until)\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/gi,
    " "
  );

  const fromMatch = strippedForLocations.match(
    /\bfrom\s+([A-Za-z][A-Za-z\s]{1,28}?)(?=\s+(?:to|for|with|on|in|under|budget|,|\.)|$)/i
  );
  const rawOrigin = fromMatch?.[1]?.trim();
  const originExplicit = isCleanLocationCandidate(rawOrigin);
  const origin = originExplicit ? rawOrigin! : "";

  const toMatch = strippedForLocations.match(
    /\bto\s+([A-Za-z][A-Za-z\s]{1,28}?)(?=\s+(?:from|for|with|on|in|under|budget|,|\.)|$)/i
  );
  const rawTo = toMatch?.[1]?.trim();
  const cleanTo = isCleanLocationCandidate(rawTo) ? rawTo : undefined;
  const knownMention = KNOWN_DESTINATIONS.find((name) =>
    lower.includes(name.toLowerCase())
  );
  const destinationExplicit = Boolean(cleanTo || knownMention);
  const destination =
    cleanTo || knownMention || defaultDestination || "Tarkarli";

  const daysMatch = lower.match(
    /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s*[-\s]?\s*(?:days?|d)\b/
  );
  const nightsMatch = lower.match(
    /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s*[-\s]?\s*(?:nights?|n)\b/
  );
  const parsedDays =
    parseCountToken(daysMatch?.[1]) ??
    (parseCountToken(nightsMatch?.[1]) !== null
      ? (parseCountToken(nightsMatch?.[1]) as number) + 1
      : 3);
  const days = Math.max(1, Math.min(30, parsedDays));
  const nights =
    parseCountToken(nightsMatch?.[1]) ?? Math.max(0, days - 1);

  const guestsBeforeMatch = lower.match(
    /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|twelve)\s+(?:guests?|people|persons|pax|travelers?|travellers?|adults?|members?)\b/
  );
  const familyOfMatch = lower.match(
    /\b(?:family|group|party)\s+of\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten|twelve)\b/
  );
  const guests = Math.max(
    1,
    Math.min(
      50,
      parseCountToken(guestsBeforeMatch?.[1]) ??
        parseCountToken(familyOfMatch?.[1]) ??
        2
    )
  );

  let budgetCap: number | undefined;
  const budgetMatch = lower.match(
    /(?:under|budget|cap|max|within|₹|rs\.?|inr)\s*(?:of|is|:)?\s*₹?\s*([\d,]+(?:\.\d+)?)\s*(k)?\b/i
  );
  if (budgetMatch) {
    const rawNum = Number.parseFloat(budgetMatch[1].replace(/,/g, ""));
    if (Number.isFinite(rawNum) && rawNum >= 0) {
      budgetCap = Math.round(budgetMatch[2] ? rawNum * 1000 : rawNum);
    }
  }

  const pace: TripPace =
    /\b(relaxed|slow|calm|easy|minimal)\b/.test(lower)
      ? "relaxed"
      : /\b(packed|active|fast|intensive)\b/.test(lower)
        ? "packed"
        : "balanced";

  const dietarySet = new Set<string>();
  if (/\bpure[\s-]?veg(?:etarian)?\b/.test(lower)) dietarySet.add("pure-veg");
  if (/\bjain\b/.test(lower)) dietarySet.add("jain");
  if (/\bvegan\b/.test(lower)) dietarySet.add("vegan");
  if (dietarySet.size === 0 && /\bveg(?:etarian)?\b/.test(lower)) {
    dietarySet.add("veg");
  }
  const dietary = dietarySet.size > 0 ? Array.from(dietarySet) : ["veg"];

  const amenitySet = new Set<string>();
  if (/\bbeach(?:side|front)?\b/.test(lower)) amenitySet.add("beachside");
  if (/\b(?:swimming\s+)?pool\b/.test(lower)) amenitySet.add("pool");
  if (/\b(?:ac|air[\s-]?condition(?:ed|ing)?)\b/.test(lower)) amenitySet.add("ac");
  if (/\bwi-?fi\b/.test(lower)) amenitySet.add("wifi");
  if (/\bparking\b/.test(lower)) amenitySet.add("parking");
  const amenities = Array.from(amenitySet);

  const transportMode = detectChatTransportMode(lower);
  const budgetTier =
    budgetCap === undefined ? detectChatBudgetTier(lower) : undefined;

  return {
    origin,
    originExplicit,
    destination,
    destinationExplicit,
    days,
    nights,
    guests,
    ...(budgetCap !== undefined ? { budgetCap } : {}),
    ...(budgetTier ? { budgetTier } : {}),
    ...(transportMode ? { transportMode } : {}),
    pace,
    dietary,
    amenities,
  };
}

function resolveCorsDirectUrl(
  provider: ProviderChoice,
  customEndpoint: string
): string | null {
  switch (provider) {
    case "openai":
      return "https://api.openai.com/v1/chat/completions";
    case "openrouter":
      return "https://openrouter.ai/api/v1/chat/completions";
    case "groq":
      return "https://api.groq.com/openai/v1/chat/completions";
    case "gemini":
      return "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
    case "custom": {
      const cleaned = customEndpoint.trim().replace(/\/+$/, "");
      if (!cleaned) return null;
      return cleaned.endsWith("/chat/completions")
        ? cleaned
        : `${cleaned}/chat/completions`;
    }
  }
}

export function AgentAssistantDrawer() {
  const pathname = usePathname() ?? "/";
  const routeDestination = useMemo(
    () => inferDestinationFromPathname(pathname),
    [pathname]
  );

  const [open, setOpen] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "welcome",
      role: "assistant",
      text: "Tell me where you're traveling, how many guests, and your dining or stay preferences. I'll check options and prepare a room hold.",
    },
  ]);
  const [parsed, setParsed] = useState<ParsedConstraints | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingPhase, setLoadingPhase] = useState<"chat" | "draft">("chat");
  const [error, setError] = useState<string | null>(null);

  // Ephemeral BYOK state — held strictly in component memory for this tab only.
  const [showKeySetup, setShowKeySetup] = useState(true);
  const [byokProvider, setByokProvider] = useState<ProviderChoice>("openai");
  const [byokModel, setByokModel] = useState("");
  const [customBaseUrl, setCustomBaseUrl] = useState("");
  const [byokKey, setByokKey] = useState("");

  // Grounded destination + orchestrated plan draft
  const [matchedKitchen, setMatchedKitchen] = useState<KitchenType | null>(null);
  const [planResult, setPlanResult] = useState<PlanGenerateResult | null>(null);
  const [selectedStayId, setSelectedStayId] = useState("");

  // Ad-hoc confirmation widget fields (require explicit Confirm & Hold)
  const [leadGuestName, setLeadGuestName] = useState("");
  const [contact, setContact] = useState("");
  const [holdGuests, setHoldGuests] = useState("2");
  const [arrivalDate, setArrivalDate] = useState(defaultArrivalDateIso);
  const [pickupSlot, setPickupSlot] = useState<string>(PICKUP_SLOTS[0]);
  const [dietaryNotes, setDietaryNotes] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);
  const [confirmedHold, setConfirmedHold] =
    useState<ConfirmedHoldReceipt | null>(null);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const inFlightRef = useRef(false);

  useEffect(() => {
    return () => {
      setByokKey("");
    };
  }, []);

  useEffect(() => {
    if (open && scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop =
        scrollContainerRef.current.scrollHeight;
    }
  }, [open, messages.length, loading, planResult, confirmedHold]);

  if (pathname === "/login" || pathname.startsWith("/login/")) {
    return null;
  }

  const staysPayload = planResult?.responses.find((r) => r.agentId === "stays")
    ?.payload as StaysPayload | undefined;
  const mobilityPayload = planResult?.responses.find(
    (r) => r.agentId === "mobility"
  )?.payload as
    | {
        recommendedMode?: string;
        estimatedCost?: number;
        transitOptions?: TransitFareOption[];
      }
    | undefined;
  const stayOptions: StayOption[] = staysPayload?.options ?? [];
  const activeStay =
    stayOptions.find((s) => s.id === selectedStayId) ?? stayOptions[0];

  async function executeDraft(
    userPrompt: string,
    constraints: ParsedConstraints,
    applyCounterProposal = false
  ) {
    const ephemeralKey = byokKey.trim();
    if (!ephemeralKey) {
      setShowKeySetup(true);
      setError("Add your API key to start chatting.");
      return;
    }

    const ownsLock = !inFlightRef.current;
    if (ownsLock) {
      inFlightRef.current = true;
    }
    setLoadingPhase("draft");
    setLoading(true);
    setError(null);
    setValidationError(null);
    setConfirmedHold(null);

    try {
      const destRes = await fetch(
        `/api/destinations?q=${encodeURIComponent(constraints.destination)}`,
        { cache: "no-store" }
      );
      if (destRes.ok) {
        const destData = (await destRes.json()) as DestinationListResult;
        const first = destData.items?.[0];
        if (first) {
          setMatchedKitchen(first.kitchenType);
        }
      }

      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "x-byok-required": "1",
        "x-byok-key": ephemeralKey,
      };

      const planRes = await fetch("/api/plans/generate", {
        method: "POST",
        headers,
        cache: "no-store",
        body: JSON.stringify({
          origin: constraints.origin,
          destination: constraints.destination,
          days: constraints.days,
          nights: constraints.nights,
          guests: constraints.guests,
          dietary: constraints.dietary,
          amenities: constraints.amenities,
          pace: constraints.pace,
          ...(constraints.budgetCap !== undefined
            ? { budgetCap: constraints.budgetCap }
            : {}),
          ...(constraints.budgetTier && constraints.budgetCap === undefined
            ? { budgetTier: constraints.budgetTier }
            : {}),
          ...(constraints.transportMode
            ? { transportMode: constraints.transportMode }
            : {}),
          ...(applyCounterProposal ? { applyCounterProposal: true } : {}),
          requireByok: true,
          ...(byokProvider !== "custom"
            ? {
                byokProvider: {
                  provider: byokProvider,
                  ...(byokModel.trim() ? { model: byokModel.trim() } : {}),
                },
              }
            : {}),
        }),
      });

      if (!planRes.ok) {
        throw new Error("Could not prepare trip options right now.");
      }

      const generated = (await planRes.json()) as PlanGenerateResult;
      sanitizeAndSavePlan(generated);
      setPlanResult(generated);

      const generatedStays = generated.responses.find(
        (r) => r.agentId === "stays"
      )?.payload as StaysPayload | undefined;
      const topStay = generatedStays?.options?.[0];
      setSelectedStayId(topStay?.id ?? "");
      setHoldGuests(String(constraints.guests));
      setDietaryNotes(constraints.dietary.map(formatConstraintTag).join(", "));

      const generatedMobility = generated.responses.find(
        (r) => r.agentId === "mobility"
      )?.payload as
        | { recommendedMode?: string; transitOptions?: TransitFareOption[] }
        | undefined;
      const tierCount = generated.reconciledBudget.tierOptions?.length ?? 0;
      const routeTitle = constraints.origin
        ? `${constraints.origin} → ${constraints.destination}`
        : constraints.destination;
      const replyText = `Hold draft ready for ${routeTitle} (${constraints.days}d/${constraints.nights}n, ${constraints.guests} guests). ${
        topStay ? `Top match: ${topStay.name}. ` : ""
      }${generatedMobility?.recommendedMode ? `Transit: ${generatedMobility.recommendedMode}. ` : ""}${generatedStays?.familySplitNote ?? ""} Estimated total: ${formatInr(
        generated.reconciledBudget.total,
        generated.reconciledBudget.currency
      )}${tierCount > 0 ? ` (${tierCount} budget tiers available below)` : ""}. Review and confirm your hold below.`;

      setMessages((prev) => [
        ...prev,
        {
          id: `assistant-hold-${Date.now()}`,
          role: "assistant",
          text: replyText,
          summaryMeta: `Preferences: ${constraints.dietary.map(formatConstraintTag).join(", ")}${
            constraints.amenities.length > 0
              ? ` · ${constraints.amenities.map(formatConstraintTag).join(", ")}`
              : ""
          }`,
        },
      ]);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to prepare trip options right now."
      );
    } finally {
      if (ownsLock) {
        inFlightRef.current = false;
        setLoading(false);
      }
    }
  }

  function mergeHoldDraft(
    userPrompt: string,
    draft: AssistantHoldDraft
  ): ParsedConstraints {
    const base = parseTravelConstraints(userPrompt, draft.destination);
    const days = Math.max(1, Math.min(30, draft.days ?? base.days));
    const guests = Math.max(1, Math.min(50, draft.guests ?? base.guests));
    return {
      ...base,
      origin: draft.origin?.trim() || base.origin,
      originExplicit: Boolean(draft.origin?.trim()) || base.originExplicit,
      destination: draft.destination.trim(),
      destinationExplicit: true,
      days,
      nights: Math.max(0, days - 1),
      guests,
      ...(draft.budgetCap !== undefined
        ? { budgetCap: draft.budgetCap }
        : base.budgetCap !== undefined
          ? { budgetCap: base.budgetCap }
          : {}),
      ...(draft.budgetTier
        ? { budgetTier: draft.budgetTier }
        : base.budgetTier
          ? { budgetTier: base.budgetTier }
          : {}),
      ...(draft.transportMode
        ? { transportMode: draft.transportMode }
        : base.transportMode
          ? { transportMode: base.transportMode }
          : {}),
      dietary:
        draft.dietary && draft.dietary.length > 0
          ? draft.dietary
          : base.dietary,
      amenities:
        draft.amenities && draft.amenities.length > 0
          ? draft.amenities
          : base.amenities,
    };
  }

  async function handleChatSubmit(event: FormEvent) {
    event.preventDefault();
    if (inFlightRef.current || loading) return;

    const ephemeralKey = byokKey.trim();
    if (!ephemeralKey) {
      setShowKeySetup(true);
      setError("Add your API key to start chatting.");
      return;
    }

    const text = prompt.trim();
    if (!text) {
      setError("Enter a message or trip details to continue.");
      return;
    }

    inFlightRef.current = true;
    setError(null);
    const lastMessage = messages[messages.length - 1];
    const isRetryOfLastUserMsg =
      lastMessage?.role === "user" && lastMessage.text === text;
    const nextHistory: ChatMessage[] = isRetryOfLastUserMsg
      ? messages
      : [
          ...messages,
          {
            id: `user-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            role: "user",
            text,
          },
        ];
    if (!isRetryOfLastUserMsg) {
      setMessages(nextHistory);
    }
    setPrompt("");
    setLoadingPhase("chat");
    setLoading(true);

    try {
      const chatRes = await fetch("/api/assistant/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-byok-key": ephemeralKey,
        },
        cache: "no-store",
        body: JSON.stringify({
          provider: byokProvider,
          ...(byokModel.trim() ? { model: byokModel.trim() } : {}),
          ...(byokProvider === "custom" && customBaseUrl.trim()
            ? { customBaseUrl: customBaseUrl.trim() }
            : {}),
          messages: nextHistory
            .filter((m) => m.id !== "welcome")
            .slice(-16)
            .map((m) => ({
              role: m.role,
              content: m.text,
            })),
          context: {
            pathname,
            ...(routeDestination
              ? { currentDestination: routeDestination }
              : {}),
          },
        }),
      });

      const chatBody = (await chatRes.json()) as {
        reply?: string;
        options?: AssistantSuggestedOption[];
        shouldBuildHold?: boolean;
        holdDraft?: AssistantHoldDraft;
        error?: string;
      };

      if (!chatRes.ok || !chatBody.reply) {
        if (
          chatRes.status === 401 ||
          chatRes.status === 404 ||
          chatRes.status === 400
        ) {
          setShowKeySetup(true);
        }
        setError(
          chatBody.error ||
            "Could not get a response from your model provider. Check your key and try again."
        );
        return;
      }

      const aiOptions = Array.isArray(chatBody.options) ? chatBody.options : [];
      setMessages((prev) => [
        ...prev,
        {
          id: `assistant-${Date.now()}`,
          role: "assistant",
          text: chatBody.reply!,
          ...(aiOptions.length > 0 ? { suggestedOptions: aiOptions } : {}),
        },
      ]);

      if (chatBody.shouldBuildHold && chatBody.holdDraft?.destination) {
        const merged = mergeHoldDraft(text, chatBody.holdDraft);
        setParsed(merged);
        await executeDraft(text, merged, false);
      } else {
        setPlanResult(null);
        setConfirmedHold(null);
        setMatchedKitchen(null);
      }
    } catch {
      setError(
        "Unable to reach your model provider right now. Check your network or API key."
      );
    } finally {
      inFlightRef.current = false;
      setLoading(false);
    }
  }

  async function handleBuildOptionHold(option: AssistantSuggestedOption) {
    if (inFlightRef.current || loading) return;
    if (!byokKey.trim()) {
      setShowKeySetup(true);
      setError("Add your API key to start chatting.");
      return;
    }

    const latestUserPrompt =
      [...messages].reverse().find((m) => m.role === "user")?.text ?? "";
    const constraints = mergeHoldDraft(latestUserPrompt, {
      destination: option.destination,
      days: option.suggestedDays,
      guests: option.suggestedGuests,
      ...(option.suggestedTransportMode
        ? { transportMode: option.suggestedTransportMode }
        : {}),
    });
    const syntheticPrompt = `Check stays, dining, and build a hold for ${constraints.destination} (${constraints.days} days, ${constraints.guests} guests)`;
    setParsed(constraints);
    await executeDraft(syntheticPrompt, constraints, false);
  }

  function handleSamplePrompt() {
    const dest = routeDestination ?? "Tarkarli";
    setPrompt(
      `Plan a relaxed 3-day trip to ${dest} for 5 guests with pure-veg dining, beachside stay, swimming pool, under ₹45,000`
    );
    setError(null);
  }

  function handleConfirmHold(event: FormEvent) {
    event.preventDefault();
    if (!byokKey.trim()) {
      setShowKeySetup(true);
      setError("Add your API key to start chatting.");
      return;
    }
    if (!planResult) return;

    const cleanName = leadGuestName.trim();
    const cleanContact = contact.trim();
    if (!cleanName || !cleanContact) {
      setValidationError(
        "Enter lead guest name and email or phone before confirming hold."
      );
      return;
    }
    setValidationError(null);

    const parsedHoldGuests = Math.max(
      1,
      Math.floor(Number(holdGuests) || planResult.requestEcho.guests)
    );
    const roomsNeeded =
      staysPayload?.roomsNeeded ?? Math.ceil(parsedHoldGuests / 4);
    const holdId = `TW-HOLD-${planResult.planId.slice(0, 8).toUpperCase()}`;

    const receipt: ConfirmedHoldReceipt = {
      holdId,
      planId: planResult.planId,
      destination: planResult.requestEcho.destination,
      stayName: activeStay?.name ?? `${planResult.requestEcho.destination} Stay`,
      roomsNeeded,
      guests: parsedHoldGuests,
      leadGuestName: cleanName,
      contact: cleanContact,
      arrivalDate,
      pickupSlot,
      dietaryNotes: dietaryNotes.trim() || "Standard",
      totalAmount: planResult.reconciledBudget.total,
      currency: planResult.reconciledBudget.currency,
      confirmedAt: new Date().toISOString(),
    };

    try {
      if (typeof window !== "undefined" && window.sessionStorage) {
        window.sessionStorage.setItem(
          `tripweaver:hold:${planResult.planId}`,
          JSON.stringify(receipt)
        );
      }
    } catch {
      // Ignore storage write errors.
    }
    setConfirmedHold(receipt);
  }

  return (
    <div className="pointer-events-none fixed bottom-5 right-5 z-50 flex flex-col items-end gap-3">
      {open && (
        <aside
          aria-label="TripWeaver Travel Assistant"
          className="tw-surface-card pointer-events-auto flex max-h-[min(82vh,calc(100vh-5.5rem))] w-[calc(100vw-2.5rem)] max-w-md flex-col overflow-hidden rounded-2xl border border-border-strong shadow-xl"
        >
          {/* Popover Header */}
          <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border-warm bg-linen/75 px-4 py-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="inline-flex h-2 w-2 rounded-full bg-accent" />
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-accent-ink">
                  TripWeaver Assistant
                  {routeDestination ? ` · ${routeDestination}` : ""}
                </p>
              </div>
              <p className="mt-0.5 text-xs text-ink-secondary">
                {byokKey.trim()
                  ? `Using your ${PROVIDER_LABELS[byokProvider]} key (temporary)`
                  : "Chat to plan stays, dining, and room holds."}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                aria-expanded={showKeySetup}
                onClick={() => setShowKeySetup((v) => !v)}
                className={
                  byokKey.trim()
                    ? "cursor-pointer rounded-lg border border-accent/40 bg-accent-soft px-2.5 py-1 text-[11px] font-semibold text-accent-ink"
                    : "cursor-pointer rounded-lg border border-border-warm bg-surface px-2.5 py-1 text-[11px] font-semibold text-ink-secondary hover:bg-ivory hover:text-ink"
                }
              >
                {byokKey.trim() ? "Key Ready" : "API Key"}
              </button>
              <button
                type="button"
                aria-label="Close TripWeaver Assistant"
                onClick={() => setOpen(false)}
                className="cursor-pointer rounded-lg border border-border-warm bg-surface px-2 py-1 text-xs font-semibold text-ink-secondary hover:bg-ivory hover:text-ink"
              >
                ✕
              </button>
            </div>
          </div>

          {/* Quick Provider / Ephemeral BYOK Setup */}
          {(showKeySetup || !byokKey.trim()) && (
            <div className="max-h-[38vh] shrink-0 overflow-y-auto border-b border-border-warm bg-linen/60 px-4 py-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <p className="font-semibold text-ink">
                  Bring Your Own API Key (Required)
                </p>
                <div className="flex items-center gap-2">
                  {byokKey && (
                    <button
                      type="button"
                      onClick={() => {
                        setByokKey("");
                        setPlanResult(null);
                        setConfirmedHold(null);
                        setMatchedKitchen(null);
                        setParsed(null);
                        setShowKeySetup(true);
                        setError("Add your API key to start chatting.");
                      }}
                      className="cursor-pointer text-[11px] font-semibold text-danger underline"
                    >
                      Clear Key
                    </button>
                  )}
                  {byokKey.trim() && (
                    <button
                      type="button"
                      onClick={() => setShowKeySetup(false)}
                      className="cursor-pointer text-[11px] font-semibold text-ink-muted hover:text-ink"
                    >
                      Hide
                    </button>
                  )}
                </div>
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-ink-muted">
                {byokKey.trim()
                  ? "Kept only in memory for this open tab and cleared on unmount or reset. Never saved or included in trip summaries."
                  : "Add your API key to start chatting. Kept only in memory for this tab and never persisted."}
              </p>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <select
                  value={byokProvider}
                  onChange={(e) =>
                    setByokProvider(e.target.value as ProviderChoice)
                  }
                  aria-label="Model Provider"
                  className="rounded-lg border border-border-strong bg-surface px-2 py-1.5 text-xs text-ink"
                >
                  <option value="openai">OpenAI</option>
                  <option value="gemini">Gemini</option>
                  <option value="openrouter">OpenRouter</option>
                  <option value="groq">Groq</option>
                  <option value="custom">Custom</option>
                </select>
                <input
                  type="text"
                  value={byokModel}
                  onChange={(e) => setByokModel(e.target.value)}
                  placeholder={
                    byokProvider === "gemini"
                      ? "Model (default: gemini-2.5-flash)"
                      : "Model (optional)"
                  }
                  aria-label="Model Name"
                  className="rounded-lg border border-border-strong bg-surface px-2 py-1.5 text-xs text-ink"
                />
              </div>
              {byokProvider === "custom" && (
                <input
                  type="url"
                  value={customBaseUrl}
                  onChange={(e) => setCustomBaseUrl(e.target.value)}
                  placeholder="Custom compatible base URL (https://...)"
                  aria-label="Custom Provider URL"
                  className="mt-2 w-full rounded-lg border border-border-strong bg-surface px-2.5 py-1.5 text-xs text-ink"
                />
              )}
              <input
                type="password"
                autoComplete="off"
                value={byokKey}
                onChange={(e) => {
                  const nextKey = e.target.value;
                  setByokKey(nextKey);
                  if (
                    nextKey.trim() &&
                    error === "Add your API key to start chatting."
                  ) {
                    setError(null);
                  }
                }}
                placeholder="Paste your API key"
                aria-label="Temporary API Key"
                className="mt-2 w-full rounded-lg border border-border-strong bg-surface px-2.5 py-1.5 text-xs text-ink"
              />
            </div>
          )}

          {/* Scrollable Chat + Hold Area */}
          <div
            ref={scrollContainerRef}
            className="min-h-0 flex-1 space-y-3.5 overflow-y-auto p-4"
          >

            {/* Chat Transcript */}
            <div className="space-y-2.5">
              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={
                    msg.role === "user"
                      ? "ml-8 rounded-2xl rounded-br-sm bg-espresso px-3.5 py-2.5 text-xs leading-relaxed text-ivory"
                      : "mr-4 rounded-2xl rounded-bl-sm border border-border-warm bg-ivory px-3.5 py-2.5 text-xs leading-relaxed text-ink"
                  }
                >
                  <p className="whitespace-pre-line">{msg.text}</p>
                  {msg.suggestedOptions && msg.suggestedOptions.length > 0 && (
                    <div className="mt-2.5 space-y-2">
                      {msg.suggestedOptions.map((opt) => (
                        <div
                          key={`${msg.id}-${opt.destination}`}
                          className="rounded-xl border border-border-warm bg-surface p-2.5 text-[11px]"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="font-semibold text-ink">
                                {opt.destination}
                                {opt.region ? ` · ${opt.region}` : ""}
                              </p>
                              {opt.highlights && (
                                <p className="mt-0.5 text-ink-secondary">
                                  {opt.highlights}
                                </p>
                              )}
                              <p className="mt-1 text-[10px] text-ink-muted">
                                {opt.suggestedDays
                                  ? `${opt.suggestedDays} days`
                                  : "Flexible days"}
                                {opt.estimatedBudgetPerPersonInr
                                  ? ` · ~${formatInr(opt.estimatedBudgetPerPersonInr)}/guest`
                                  : ""}
                                {opt.dietaryNote ? ` · ${opt.dietaryNote}` : ""}
                              </p>
                            </div>
                            <button
                              type="button"
                              disabled={loading}
                              onClick={() => void handleBuildOptionHold(opt)}
                              className="shrink-0 cursor-pointer rounded-full border border-accent/40 bg-accent-soft px-2.5 py-1 text-[10px] font-semibold text-accent-ink transition-colors hover:bg-accent hover:text-ivory disabled:opacity-60"
                            >
                              Build Hold
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                  {msg.summaryMeta && (
                    <p className="mt-1.5 text-[10px] font-medium text-ink-muted">
                      {msg.summaryMeta}
                    </p>
                  )}
                </div>
              ))}
              {loading && (
                <div className="mr-4 rounded-2xl rounded-bl-sm border border-border-warm bg-ivory px-3.5 py-2 text-xs text-ink-muted">
                  {loadingPhase === "chat"
                    ? "Thinking…"
                    : "Checking stays, dining, and budget options…"}
                </div>
              )}
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-xl border border-danger/30 bg-danger-soft p-3 text-xs text-danger"
              >
                {error}
              </div>
            )}

            {/* Destination Kitchen Pill */}
            {parsed && matchedKitchen && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-warm bg-ivory px-3 py-2 text-[11px]">
                <span className="font-medium text-ink">
                  {parsed.destination} Dining Profile
                </span>
                <span
                  className={
                    matchedKitchen === "pure-veg"
                      ? "rounded-full border border-emerald-700/30 bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-900"
                      : "rounded-full border border-amber-700/30 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-900"
                  }
                >
                  {matchedKitchen === "pure-veg"
                    ? "Pure Veg Kitchen"
                    : "Mixed Kitchen"}
                </span>
              </div>
            )}

            {/* Confirmation & Hold Widget */}
            {planResult && !confirmedHold && (
              <form
                onSubmit={handleConfirmHold}
                className="space-y-3 rounded-xl border border-accent/35 bg-surface p-3.5"
              >
                <div className="flex items-start justify-between gap-2 border-b border-border-warm pb-2.5">
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-accent-ink">
                      Room Hold Summary
                    </p>
                    <h3 className="text-sm font-semibold text-ink">
                      Review &amp; Confirm Room Hold
                    </h3>
                  </div>
                  <span className="rounded-full bg-linen px-2 py-0.5 text-[10px] font-semibold text-ink-secondary">
                    {staysPayload?.roomsNeeded ?? 1} room(s)
                  </span>
                </div>

                <div className="rounded-lg border border-border-warm bg-ivory p-2.5 text-xs">
                  <p className="font-medium text-ink">
                    {staysPayload?.familySplitNote ??
                      `${planResult.requestEcho.guests} guest(s)`}
                  </p>
                  <div className="mt-1.5 flex items-baseline justify-between gap-2">
                    <span className="text-ink-secondary">Estimated Total:</span>
                    <span className="font-semibold text-ink">
                      {formatInr(
                        planResult.reconciledBudget.total,
                        planResult.reconciledBudget.currency
                      )}{" "}
                      (
                      {formatInr(
                        planResult.reconciledBudget.perPerson,
                        planResult.reconciledBudget.currency
                      )}
                      /guest)
                    </span>
                  </div>
                  {mobilityPayload?.transitOptions &&
                    mobilityPayload.transitOptions.length > 0 && (
                      <div className="mt-2 space-y-1 border-t border-border-warm pt-2 text-[11px]">
                        <p className="font-semibold uppercase tracking-wide text-ink-muted">
                          Transit Options
                        </p>
                        {mobilityPayload.transitOptions.map((opt) => (
                          <div
                            key={opt.mode}
                            className="flex items-center justify-between gap-2 text-ink-secondary"
                          >
                            <span className="truncate">{opt.label}</span>
                            <span className="shrink-0 font-semibold text-ink">
                              {formatInr(opt.totalTransitCost, opt.currency)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  {planResult.reconciledBudget.tierOptions &&
                    planResult.reconciledBudget.tierOptions.length > 0 &&
                    parsed && (
                      <div className="mt-2 space-y-1.5 border-t border-border-warm pt-2">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-ink-muted">
                          Suggested Budget Tiers
                        </p>
                        <div className="grid grid-cols-3 gap-1.5">
                          {planResult.reconciledBudget.tierOptions.map(
                            (tier: BudgetTierOption) => (
                              <button
                                key={tier.id}
                                type="button"
                                disabled={loading}
                                onClick={() => {
                                  if (inFlightRef.current || loading) return;
                                  const nextConstraints: ParsedConstraints = {
                                    ...parsed,
                                    budgetTier: tier.id,
                                    transportMode:
                                      parsed.transportMode ?? tier.transitMode,
                                  };
                                  setParsed(nextConstraints);
                                  void executeDraft(
                                    `Switch to ${tier.label} tier`,
                                    nextConstraints,
                                    false
                                  );
                                }}
                                className="cursor-pointer rounded-lg border border-border-warm bg-surface px-2 py-1.5 text-left transition-colors hover:border-accent disabled:opacity-60"
                              >
                                <span className="block truncate text-[10px] font-semibold text-accent-ink">
                                  {tier.label.split("/")[0].trim()}
                                </span>
                                <span className="block text-[11px] font-bold text-ink">
                                  {formatInr(
                                    tier.total,
                                    planResult.reconciledBudget.currency
                                  )}
                                </span>
                              </button>
                            )
                          )}
                        </div>
                      </div>
                    )}
                  {planResult.reconciledBudget.overCap && parsed && (
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-700/25 bg-amber-50 px-2 py-1.5 text-[11px] text-amber-950">
                      <span>
                        Exceeds budget cap (
                        {formatInr(planResult.reconciledBudget.variance)} over)
                      </span>
                      <button
                        type="button"
                        disabled={loading}
                        onClick={() => {
                          if (inFlightRef.current || loading) return;
                          void executeDraft(
                            "Apply suggested budget adjustments",
                            parsed,
                            true
                          );
                        }}
                        className="cursor-pointer font-semibold text-accent-ink underline"
                      >
                        Apply Suggested Savings
                      </button>
                    </div>
                  )}
                </div>

                {stayOptions.length > 0 && (
                  <div>
                    <label
                      htmlFor="hold-stay-select"
                      className="block text-[11px] font-semibold uppercase tracking-wide text-ink-secondary"
                    >
                      Property
                    </label>
                    <select
                      id="hold-stay-select"
                      value={activeStay?.id ?? ""}
                      onChange={(e) => setSelectedStayId(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-border-strong bg-ivory px-2.5 py-1.5 text-xs text-ink"
                    >
                      {stayOptions.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.name} · {formatInr(opt.totalStayCost)}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label
                      htmlFor="hold-guest-name"
                      className="block text-[11px] font-semibold uppercase tracking-wide text-ink-secondary"
                    >
                      Lead Guest *
                    </label>
                    <input
                      id="hold-guest-name"
                      type="text"
                      required
                      value={leadGuestName}
                      onChange={(e) => setLeadGuestName(e.target.value)}
                      placeholder="Full name"
                      className="mt-1 w-full rounded-lg border border-border-strong bg-ivory px-2.5 py-1.5 text-xs text-ink"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="hold-contact"
                      className="block text-[11px] font-semibold uppercase tracking-wide text-ink-secondary"
                    >
                      Email / Phone *
                    </label>
                    <input
                      id="hold-contact"
                      type="text"
                      required
                      value={contact}
                      onChange={(e) => setContact(e.target.value)}
                      placeholder="+91... or email"
                      className="mt-1 w-full rounded-lg border border-border-strong bg-ivory px-2.5 py-1.5 text-xs text-ink"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="hold-arrival-date"
                      className="block text-[11px] font-semibold uppercase tracking-wide text-ink-secondary"
                    >
                      Arrival Date
                    </label>
                    <input
                      id="hold-arrival-date"
                      type="date"
                      value={arrivalDate}
                      onChange={(e) => setArrivalDate(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-border-strong bg-ivory px-2.5 py-1.5 text-xs text-ink"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="hold-guests-count"
                      className="block text-[11px] font-semibold uppercase tracking-wide text-ink-secondary"
                    >
                      Guests
                    </label>
                    <input
                      id="hold-guests-count"
                      type="number"
                      min={1}
                      max={50}
                      value={holdGuests}
                      onChange={(e) => setHoldGuests(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-border-strong bg-ivory px-2.5 py-1.5 text-xs text-ink"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="hold-pickup-slot"
                    className="block text-[11px] font-semibold uppercase tracking-wide text-ink-secondary"
                  >
                    Arrival / Pickup Slot
                  </label>
                  <select
                    id="hold-pickup-slot"
                    value={pickupSlot}
                    onChange={(e) => setPickupSlot(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-border-strong bg-ivory px-2.5 py-1.5 text-xs text-ink"
                  >
                    {PICKUP_SLOTS.map((slot) => (
                      <option key={slot} value={slot}>
                        {slot}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="hold-dietary-notes"
                    className="block text-[11px] font-semibold uppercase tracking-wide text-ink-secondary"
                  >
                    Kitchen / Dietary Note
                  </label>
                  <input
                    id="hold-dietary-notes"
                    type="text"
                    value={dietaryNotes}
                    onChange={(e) => setDietaryNotes(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-border-strong bg-ivory px-2.5 py-1.5 text-xs text-ink"
                  />
                </div>

                {validationError && (
                  <p role="alert" className="text-xs font-medium text-danger">
                    {validationError}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="submit"
                    className="flex-1 cursor-pointer rounded-xl bg-espresso px-4 py-2.5 text-xs font-semibold text-ivory transition-colors hover:bg-espresso-hover"
                  >
                    Confirm &amp; Hold
                  </button>
                  <Link
                    href={`/plans/${encodeURIComponent(planResult.planId)}`}
                    className="rounded-xl border border-border-strong bg-ivory px-3 py-2 text-xs font-semibold text-ink hover:bg-linen"
                  >
                    View Plan
                  </Link>
                </div>
              </form>
            )}

            {/* Confirmed Hold Receipt */}
            {confirmedHold && (
              <div className="space-y-2.5 rounded-xl border border-emerald-700/35 bg-emerald-50/70 p-3.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-emerald-950">
                    Provisional Hold Confirmed
                  </span>
                  <span className="rounded-full bg-surface px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-900">
                    {confirmedHold.holdId}
                  </span>
                </div>
                <p className="text-emerald-900">
                  <strong>{confirmedHold.stayName}</strong> ·{" "}
                  {confirmedHold.roomsNeeded} room(s) for{" "}
                  {confirmedHold.guests} guest(s)
                </p>
                <p className="text-emerald-900">
                  Guest: {confirmedHold.leadGuestName} ({confirmedHold.contact})
                </p>
                <p className="text-emerald-900">
                  Arrival: {confirmedHold.arrivalDate} ·{" "}
                  {confirmedHold.pickupSlot}
                </p>
                <p className="font-semibold text-emerald-950">
                  Total:{" "}
                  {formatInr(confirmedHold.totalAmount, confirmedHold.currency)}
                </p>
                <div className="flex items-center gap-2 pt-1">
                  <Link
                    href={`/plans/${encodeURIComponent(confirmedHold.planId)}`}
                    className="flex-1 rounded-xl bg-espresso px-3 py-2 text-center font-semibold text-ivory hover:bg-espresso-hover"
                  >
                    Open Full Itinerary →
                  </Link>
                  <button
                    type="button"
                    onClick={() => setConfirmedHold(null)}
                    className="cursor-pointer rounded-xl border border-emerald-800/30 bg-surface px-3 py-2 font-semibold text-emerald-950"
                  >
                    Edit Hold
                  </button>
                </div>
              </div>
            )}

          </div>

          {/* Chat Composer */}
          <form
            onSubmit={handleChatSubmit}
            className="shrink-0 border-t border-border-warm bg-surface p-3"
          >
            <div className="mb-2 flex items-center justify-between text-[11px]">
              <button
                type="button"
                onClick={handleSamplePrompt}
                className="cursor-pointer font-medium text-accent-ink hover:underline"
              >
                Try sample request
              </button>
              {!byokKey.trim() && (
                <button
                  type="button"
                  onClick={() => setShowKeySetup(true)}
                  className="cursor-pointer text-ink-muted hover:text-ink hover:underline"
                >
                  Use your own API key
                </button>
              )}
            </div>
            <div className="flex items-end gap-2">
              <textarea
                rows={2}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (
                    e.key === "Enter" &&
                    !e.shiftKey &&
                    !e.repeat &&
                    !e.nativeEvent.isComposing
                  ) {
                    e.preventDefault();
                    void handleChatSubmit(e);
                  }
                }}
                placeholder={`Ask about ${routeDestination ?? "Tarkarli"}, stays, pure-veg dining, or budget…`}
                aria-label="Message TripWeaver Assistant"
                className="flex-1 resize-none rounded-xl border border-border-strong bg-ivory px-3 py-2 text-xs text-ink placeholder:text-ink-muted/75 focus:border-accent focus:outline-none"
              />
              <button
                type="submit"
                disabled={loading}
                className="shrink-0 cursor-pointer rounded-xl bg-espresso px-3.5 py-2.5 text-xs font-semibold text-ivory transition-colors hover:bg-espresso-hover disabled:opacity-60"
              >
                {loading ? "…" : "Send"}
              </button>
            </div>
          </form>
        </aside>
      )}

      {/* Global Floating Launcher Pill */}
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="pointer-events-auto inline-flex cursor-pointer items-center gap-2 rounded-full border border-border-strong bg-espresso px-4 py-2.5 text-xs font-semibold text-ivory shadow-lg transition-colors hover:bg-espresso-hover"
      >
        <span className="h-2 w-2 rounded-full bg-amber-300" aria-hidden="true" />
        <span>{open ? "Close Assistant" : "TripWeaver Assistant"}</span>
      </button>
    </div>
  );
}
