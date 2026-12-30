import { NextRequest, NextResponse } from "next/server";
import {
  runTripOrchestrator,
  streamTripOrchestrator,
} from "../../../../lib/coordinator";
import type {
  BudgetTierId,
  ByokProviderRef,
  SSEEvent,
  TransportModePreference,
  TripPace,
  TripRequest,
} from "../../../../lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

const VALID_PACES = new Set<TripPace>(["relaxed", "balanced", "packed"]);
const VALID_TRANSPORT_MODES = new Set<TransportModePreference>([
  "any",
  "bus",
  "travels",
  "train",
  "flight",
  "car",
]);
const VALID_BUDGET_TIERS = new Set<BudgetTierId>([
  "budget",
  "comfort",
  "premium",
]);

interface ValidationResult {
  valid: boolean;
  fieldErrors: Record<string, string>;
  tripRequest?: TripRequest;
  byokKey?: string;
  applyCounterProposal?: boolean;
}

function sanitizeByokProvider(raw: unknown): ByokProviderRef | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const record = raw as Record<string, unknown>;
  if (typeof record.provider !== "string" || !record.provider.trim()) {
    return undefined;
  }
  return {
    provider: record.provider.trim(),
    ...(typeof record.model === "string" && record.model.trim()
      ? { model: record.model.trim() }
      : {}),
  };
}

function validateAndExtract(
  body: unknown,
  headerByokKey: string | null
): ValidationResult {
  const fieldErrors: Record<string, string> = {};

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return {
      valid: false,
      fieldErrors: { body: "Request body must be a JSON object." },
    };
  }

  const raw = body as Record<string, unknown>;

  const destination =
    typeof raw.destination === "string" ? raw.destination.trim() : "";
  if (!destination) {
    fieldErrors.destination = "Destination must be a non-empty string.";
  }

  const origin = typeof raw.origin === "string" ? raw.origin.trim() : "";
  if (raw.origin !== undefined && typeof raw.origin !== "string") {
    fieldErrors.origin = "Origin must be a string.";
  }

  const guests = raw.guests;
  if (typeof guests !== "number" || !Number.isFinite(guests) || guests < 1) {
    fieldErrors.guests = "Guests must be a number >= 1.";
  }

  const hasDays = raw.days !== undefined;
  const hasNights = raw.nights !== undefined;
  const validDays =
    typeof raw.days === "number" && Number.isFinite(raw.days) && raw.days >= 1;
  const validNightsStandalone =
    typeof raw.nights === "number" &&
    Number.isFinite(raw.nights) &&
    raw.nights >= 1;
  const validNights =
    typeof raw.nights === "number" &&
    Number.isFinite(raw.nights) &&
    raw.nights >= (validDays ? 0 : 1);

  if (hasDays && !validDays) {
    fieldErrors.days = "Days must be a number >= 1.";
  }
  if (hasNights && !validNights) {
    fieldErrors.nights = validDays
      ? "Nights must be a number >= 0."
      : "Nights must be a number >= 1.";
  }
  if (!validDays && !validNightsStandalone) {
    fieldErrors.duration = "Provide days >= 1 or nights >= 1.";
  }

  if (
    raw.budgetCap !== undefined &&
    (typeof raw.budgetCap !== "number" ||
      !Number.isFinite(raw.budgetCap) ||
      raw.budgetCap < 0)
  ) {
    fieldErrors.budgetCap = "budgetCap must be a non-negative number.";
  }

  if (
    raw.pace !== undefined &&
    (typeof raw.pace !== "string" || !VALID_PACES.has(raw.pace as TripPace))
  ) {
    fieldErrors.pace = "pace must be one of: relaxed, balanced, packed.";
  }

  if (
    raw.transportMode !== undefined &&
    (typeof raw.transportMode !== "string" ||
      !VALID_TRANSPORT_MODES.has(raw.transportMode as TransportModePreference))
  ) {
    fieldErrors.transportMode =
      "transportMode must be one of: any, bus, travels, train, flight, car.";
  }

  if (
    raw.budgetTier !== undefined &&
    (typeof raw.budgetTier !== "string" ||
      !VALID_BUDGET_TIERS.has(raw.budgetTier as BudgetTierId))
  ) {
    fieldErrors.budgetTier =
      "budgetTier must be one of: budget, comfort, premium.";
  }

  if (
    raw.amenities !== undefined &&
    (!Array.isArray(raw.amenities) ||
      raw.amenities.some((item) => typeof item !== "string"))
  ) {
    fieldErrors.amenities = "amenities must be an array of strings.";
  }

  if (
    raw.dietary !== undefined &&
    typeof raw.dietary !== "string" &&
    (!Array.isArray(raw.dietary) ||
      raw.dietary.some((item) => typeof item !== "string"))
  ) {
    fieldErrors.dietary = "dietary must be a string or an array of strings.";
  }

  if (Object.keys(fieldErrors).length > 0) {
    return { valid: false, fieldErrors };
  }

  const normalizedNights = validNights
    ? Math.floor(raw.nights as number)
    : Math.max(1, Math.floor(raw.days as number) - 1);
  const normalizedDays = validDays
    ? Math.floor(raw.days as number)
    : normalizedNights + 1;

  const byokKeyCandidate =
    headerByokKey?.trim() ||
    (typeof raw.byokKey === "string" ? raw.byokKey.trim() : "") ||
    (typeof raw.apiKey === "string" ? raw.apiKey.trim() : "") ||
    undefined;

  const byokProvider = sanitizeByokProvider(raw.byokProvider);
  const applyCounterProposal =
    typeof raw.applyCounterProposal === "boolean"
      ? raw.applyCounterProposal
      : undefined;

  const tripRequest: TripRequest = {
    origin,
    destination,
    days: normalizedDays,
    nights: normalizedNights,
    guests: Math.floor(guests as number),
    dietary:
      (raw.dietary as string | string[] | undefined) ?? ["veg"],
    amenities: (raw.amenities as string[] | undefined) ?? [],
    ...(typeof raw.budgetCap === "number"
      ? { budgetCap: raw.budgetCap }
      : {}),
    ...(typeof raw.pace === "string" ? { pace: raw.pace as TripPace } : {}),
    ...(typeof raw.transportMode === "string"
      ? { transportMode: raw.transportMode as TransportModePreference }
      : {}),
    ...(typeof raw.budgetTier === "string"
      ? { budgetTier: raw.budgetTier as BudgetTierId }
      : {}),
    ...(byokProvider ? { byokProvider } : {}),
  };

  return {
    valid: true,
    fieldErrors: {},
    tripRequest,
    byokKey: byokKeyCandidate,
    ...(applyCounterProposal !== undefined ? { applyCounterProposal } : {}),
  };
}

function wantsEventStream(request: NextRequest): boolean {
  const streamParam = request.nextUrl.searchParams.get("stream");
  if (streamParam === "1" || streamParam === "true") return true;
  const accept = request.headers.get("accept") ?? "";
  return accept.includes("text/event-stream");
}

export async function POST(request: NextRequest) {
  try {
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return NextResponse.json(
        {
          error: "Invalid JSON payload.",
          fieldErrors: { body: "Malformed JSON body." },
        },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    // Keep BYOK key strictly in-memory for this request lifecycle only.
    const headerByokKey =
      request.headers.get("x-byok-key")?.trim() ||
      request.headers.get("x-api-key")?.trim() ||
      null;
    const rawObj =
      rawBody && typeof rawBody === "object" && !Array.isArray(rawBody)
        ? (rawBody as Record<string, unknown>)
        : undefined;
    const bodyByokKey =
      (typeof rawObj?.byokKey === "string" ? rawObj.byokKey.trim() : "") ||
      (typeof rawObj?.apiKey === "string" ? rawObj.apiKey.trim() : "");
    const requireByokHeader =
      request.headers.get("x-byok-required")?.trim().toLowerCase() ??
      request.headers.get("x-assistant-mode")?.trim().toLowerCase() ??
      "";
    const byokRequiredMode =
      requireByokHeader === "1" ||
      requireByokHeader === "true" ||
      rawObj?.requireByok === true ||
      rawObj?.assistantMode === true ||
      rawObj?.mode === "assistant";

    if (byokRequiredMode && !(headerByokKey || bodyByokKey)) {
      return NextResponse.json(
        { error: "API key is required." },
        { status: 401, headers: NO_STORE_HEADERS }
      );
    }

    const validation = validateAndExtract(rawBody, headerByokKey);

    if (!validation.valid || !validation.tripRequest) {
      return NextResponse.json(
        {
          error: "Invalid trip request.",
          fieldErrors: validation.fieldErrors,
        },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const { tripRequest, byokKey, applyCounterProposal } = validation;
    const runtimeOpts = {
      ...(byokKey ? { byokKey } : {}),
      ...(applyCounterProposal !== undefined ? { applyCounterProposal } : {}),
      ...(request.signal ? { signal: request.signal } : {}),
    };

    if (wantsEventStream(request)) {
      const encoder = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          let closed = false;
          const send = (event: SSEEvent) => {
            if (closed || request.signal.aborted) return;
            controller.enqueue(
              encoder.encode(`data: ${JSON.stringify(event)}\n\n`)
            );
          };

          try {
            await streamTripOrchestrator(tripRequest, send, runtimeOpts);
          } catch {
            if (!closed && !request.signal.aborted) {
              controller.enqueue(
                encoder.encode(
                  `event: error\ndata: ${JSON.stringify({
                    error: "Failed to generate trip plan.",
                  })}\n\n`
                )
              );
            }
          } finally {
            if (!closed) {
              closed = true;
              controller.close();
            }
          }
        },
      });

      return new Response(stream, {
        status: 200,
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Accel-Buffering": "no",
          Connection: "keep-alive",
        },
      });
    }

    const result = await runTripOrchestrator(tripRequest, runtimeOpts);

    return NextResponse.json(result, {
      status: 200,
      headers: NO_STORE_HEADERS,
    });
  } catch {
    return NextResponse.json(
      { error: "Failed to generate trip plan." },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
