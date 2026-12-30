import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createPlanChannel } from "@/lib/agents/planEventBus";
import { TripPaceSchema } from "@/lib/agents/schemas";
import {
  runPlanEventBusOrchestrator,
  type OrchestratorRuntimeOpts,
} from "@/lib/coordinator";
import type { TripRequest } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

const AgentsRequestSchema = z
  .object({
    destination: z.string().trim().min(1, "destination is required"),
    origin: z.string().trim().min(1).optional(),
    startDate: z.string().trim().optional(),
    endDate: z.string().trim().optional(),
    days: z.number().int().min(1).max(30).optional(),
    durationDays: z.number().int().min(1).max(30).optional(),
    nights: z.number().int().min(0).max(29).optional(),
    guests: z.number().int().min(1).max(50).optional(),
    partySize: z.number().int().min(1).max(50).optional(),
    dietary: z.union([z.string().min(1), z.array(z.string().min(1))]).optional(),
    dietaryPreferences: z
      .union([z.string().min(1), z.array(z.string().min(1))])
      .optional(),
    amenities: z.array(z.string().min(1)).optional(),
    budgetCap: z.number().finite().positive().optional(),
    pace: TripPaceSchema.optional(),
    transportMode: z
      .enum(["any", "bus", "travels", "train", "flight", "car"])
      .optional(),
    budgetTier: z.enum(["budget", "comfort", "premium"]).optional(),
    byokKey: z.string().min(1).optional(),
    apiKey: z.string().min(1).optional(),
    requireByok: z.boolean().optional(),
    assistantMode: z.boolean().optional(),
    mode: z.enum(["standard", "assistant"]).optional(),
    byokProvider: z
      .object({
        provider: z.string().trim().min(1),
        model: z.string().trim().min(1).optional(),
      })
      .strict()
      .optional(),
    sync: z.boolean().optional(),
    applyCounterProposal: z.boolean().optional(),
  })
  .strict();

function deriveDaysFromDates(
  startDate?: string,
  endDate?: string
): { days?: number; nights?: number; error?: string } {
  if (!startDate && !endDate) return {};
  if (!startDate || !endDate) {
    return { error: "Both startDate and endDate must be supplied together." };
  }
  const startMs = Date.parse(startDate);
  const endMs = Date.parse(endDate);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
    return { error: "startDate and endDate must be valid date strings." };
  }
  const diffDays = Math.round((endMs - startMs) / (1000 * 60 * 60 * 24));
  if (diffDays < 0) {
    return { error: "endDate must be on or after startDate." };
  }
  const days = Math.min(30, Math.max(1, diffDays + 1));
  return { days, nights: Math.max(0, days - 1) };
}

function normalizeDietary(input?: string | string[]): string[] {
  if (!input) return ["veg"];
  const raw = Array.isArray(input) ? input : [input];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const cleaned = item.trim().toLowerCase();
    if (cleaned && !seen.has(cleaned)) {
      seen.add(cleaned);
      out.push(cleaned);
    }
  }
  return out.length > 0 ? out : ["veg"];
}

export async function POST(request: NextRequest) {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const rawObj =
    rawBody && typeof rawBody === "object" && !Array.isArray(rawBody)
      ? (rawBody as Record<string, unknown>)
      : undefined;
  const rawHeaderKey =
    request.headers.get("x-byok-key")?.trim() ||
    request.headers.get("x-api-key")?.trim() ||
    "";
  const rawBodyKey =
    (typeof rawObj?.byokKey === "string" ? rawObj.byokKey.trim() : "") ||
    (typeof rawObj?.apiKey === "string" ? rawObj.apiKey.trim() : "");
  const requireByokHeader =
    request.headers.get("x-byok-required")?.trim().toLowerCase() ??
    request.headers.get("x-assistant-mode")?.trim().toLowerCase() ??
    "";
  const byokRequiredPreCheck =
    requireByokHeader === "1" ||
    requireByokHeader === "true" ||
    rawObj?.requireByok === true ||
    rawObj?.assistantMode === true ||
    rawObj?.mode === "assistant";

  if (byokRequiredPreCheck && !(rawHeaderKey || rawBodyKey)) {
    return NextResponse.json(
      { error: "API key is required." },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  const parsed = AgentsRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Invalid plan request payload.",
        details: parsed.error.issues.map((i) => ({
          path: i.path.join(".") || "<root>",
          message: i.message,
        })),
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const body = parsed.data;
  const dateDerived = deriveDaysFromDates(body.startDate, body.endDate);
  if (dateDerived.error) {
    return NextResponse.json(
      { error: dateDerived.error },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const days = body.days ?? body.durationDays ?? dateDerived.days ?? 3;
  const nights = body.nights ?? dateDerived.nights ?? Math.max(0, days - 1);
  const guests = body.guests ?? body.partySize ?? 2;
  const dietary = normalizeDietary(body.dietary ?? body.dietaryPreferences);

  // Strictly isolated in server execution scope — never logged, cached, persisted, or emitted.
  const headerByokKey =
    request.headers.get("x-byok-key")?.trim() ||
    request.headers.get("x-api-key")?.trim();
  const ephemeralByokKey =
    headerByokKey || body.byokKey?.trim() || body.apiKey?.trim();

  const tripRequest: TripRequest = {
    origin: body.origin ?? "Origin City",
    destination: body.destination,
    days,
    nights,
    guests,
    dietary,
    amenities: body.amenities ?? [],
    ...(body.budgetCap !== undefined ? { budgetCap: body.budgetCap } : {}),
    pace: body.pace ?? "balanced",
    ...(body.transportMode ? { transportMode: body.transportMode } : {}),
    ...(body.budgetTier ? { budgetTier: body.budgetTier } : {}),
    ...(body.byokProvider ? { byokProvider: body.byokProvider } : {}),
  };

  const runtimeOpts: OrchestratorRuntimeOpts = {
    ...(ephemeralByokKey ? { byokKey: ephemeralByokKey } : {}),
    ...(body.applyCounterProposal !== undefined
      ? { applyCounterProposal: body.applyCounterProposal }
      : {}),
  };

  const planId = `plan_${randomUUID().slice(0, 12)}`;
  const streamUrl = `/api/plans/${planId}/stream`;
  createPlanChannel(planId);

  if (body.sync) {
    try {
      const result = await runPlanEventBusOrchestrator(
        planId,
        tripRequest,
        runtimeOpts
      );
      return NextResponse.json(
        {
          planId,
          streamUrl,
          status: "complete",
          result,
        },
        { status: 200, headers: NO_STORE_HEADERS }
      );
    } catch {
      return NextResponse.json(
        {
          planId,
          streamUrl,
          status: "error",
          error: "Plan orchestration failed.",
        },
        { status: 500, headers: NO_STORE_HEADERS }
      );
    }
  }

  // Non-blocking background orchestration; SSE subscribers replay or stream live via planEventBus.
  void runPlanEventBusOrchestrator(planId, tripRequest, runtimeOpts).catch(
    () => {
      // Error already emitted as `plan_error` event on the bus.
    }
  );

  return NextResponse.json(
    {
      planId,
      streamUrl,
      status: "started",
    },
    { status: 202, headers: NO_STORE_HEADERS }
  );
}
