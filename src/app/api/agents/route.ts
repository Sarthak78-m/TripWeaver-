import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { runCulinaryAgent } from "@/lib/agents/culinaryAgent";
import { runDestinationAgent } from "@/lib/agents/destinationAgent";
import {
  resolveItineraryConflictPatch,
  runItineraryAgent,
} from "@/lib/agents/itineraryAgent";
import {
  resolveDestinationContext,
  type AgentRuntimeOptions,
} from "@/lib/agents/llmClient";
import { runMobilityAgent } from "@/lib/agents/mobilityAgent";
import {
  createPlanChannel,
  publishPlanEvent,
  type ConflictResolvedPayload,
  type PlanCompletePayload,
} from "@/lib/agents/planEventBus";
import { TripPaceSchema, type CulinaryPayload, type ItineraryPayload } from "@/lib/agents/schemas";
import type { AgentId, AgentResponse, Conflict, TripRequest } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_NEGOTIATION_ROUNDS = 3;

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
    byokKey: z.string().min(1).optional(),
    apiKey: z.string().min(1).optional(),
    byokProvider: z
      .object({
        provider: z.string().trim().min(1),
        model: z.string().trim().min(1).optional(),
      })
      .strict()
      .optional(),
    sync: z.boolean().optional(),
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

function extractProvenance(
  response: AgentResponse<unknown>
): PlanCompletePayload["provenance"] {
  return response.provenance.map((entry) => {
    const ext = entry as {
      source: string;
      timestamp: string;
      confidence?: number;
      durationMs?: number;
      version?: string;
      mode?: string;
    };
    return {
      agentId: response.agentId,
      source: ext.source,
      timestamp: ext.timestamp,
      ...(typeof ext.confidence === "number"
        ? { confidence: ext.confidence }
        : {}),
      ...(typeof ext.durationMs === "number"
        ? { durationMs: ext.durationMs }
        : {}),
      ...(typeof ext.version === "string" ? { version: ext.version } : {}),
      ...(typeof ext.mode === "string" ? { mode: ext.mode } : {}),
    };
  });
}

function buildAgentSummary(response: AgentResponse<unknown>): string {
  const conflictSuffix =
    response.conflicts.length > 0
      ? ` (${response.conflicts.length} conflict${response.conflicts.length === 1 ? "" : "s"})`
      : "";
  return `${response.agentId} agent completed with status "${response.status}"${conflictSuffix}.`;
}

async function runPlanOrchestration(
  planId: string,
  tripRequest: TripRequest,
  runtimeOpts: AgentRuntimeOptions
): Promise<PlanCompletePayload> {
  try {
    const destCtx = await resolveDestinationContext(tripRequest.destination);
    const peerResponses: AgentResponse<unknown>[] = [];
    const provenance: PlanCompletePayload["provenance"] = [];

    const emitUpdate = (response: AgentResponse<unknown>) => {
      peerResponses.push(response);
      provenance.push(...extractProvenance(response));
      const firstProv = response.provenance[0] as
        | { confidence?: number; durationMs?: number; mode?: string }
        | undefined;
      publishPlanEvent(planId, "agent_update", {
        agentId: response.agentId,
        status: response.status,
        summary: buildAgentSummary(response),
        confidence: firstProv?.confidence,
        conflictCount: response.conflicts.length,
        source: destCtx.source,
        durationMs: firstProv?.durationMs,
        mode: firstProv?.mode,
        conflicts: response.conflicts,
      });
    };

    // Run independent specialist agents in parallel, emitting as each completes.
    const specialistTasks = [
      runDestinationAgent(tripRequest, runtimeOpts).then((res) => {
        emitUpdate(res);
        return res;
      }),
      runCulinaryAgent(tripRequest, runtimeOpts).then((res) => {
        emitUpdate(res);
        return res;
      }),
      runMobilityAgent(tripRequest, runtimeOpts).then((res) => {
        emitUpdate(res);
        return res;
      }),
    ];

    const settled = await Promise.allSettled(specialistTasks);
    const failed = settled.filter(
      (s): s is PromiseRejectedResult => s.status === "rejected"
    );
    if (failed.length === settled.length) {
      throw new Error("All specialist agents failed to produce output.");
    }

    const itineraryResp = await runItineraryAgent(
      tripRequest,
      peerResponses,
      runtimeOpts
    );
    emitUpdate(itineraryResp);

    const culinaryResp = peerResponses.find((r) => r.agentId === "culinary") as
      | AgentResponse<CulinaryPayload>
      | undefined;

    let currentItinerary: ItineraryPayload = itineraryResp.payload;
    let openConflicts: Conflict[] = [...itineraryResp.conflicts];
    const resolvedConflicts: ConflictResolvedPayload[] = [];
    const participants: AgentId[] = [
      "destination",
      "culinary",
      "mobility",
      "itinerary",
    ];
    let roundsExecuted = 0;

    for (let round = 1; round <= MAX_NEGOTIATION_ROUNDS; round++) {
      roundsExecuted = round;
      const roundOpenSnapshot = [...openConflicts];

      publishPlanEvent(planId, "negotiation_round", {
        round,
        participants,
        openConflicts: roundOpenSnapshot,
        summary:
          roundOpenSnapshot.length === 0
            ? `Round ${round}: no open itinerary conflicts; peer outputs aligned.`
            : `Round ${round}: reviewing ${roundOpenSnapshot.length} open conflict(s) across specialist agents.`,
      });

      if (roundOpenSnapshot.length === 0) {
        break;
      }

      const nextOpen: Conflict[] = [];
      let patchedThisRound = 0;

      for (const conflict of roundOpenSnapshot) {
        const patchResult = resolveItineraryConflictPatch(
          currentItinerary,
          conflict,
          {
            culinaryVenues: culinaryResp?.payload?.venues,
            pace: tripRequest.pace,
          }
        );

        if (patchResult.patched) {
          currentItinerary = patchResult.itinerary;
          patchedThisRound++;
          const resolvedPayload: ConflictResolvedPayload = {
            conflictId: conflict.id,
            code: conflict.code,
            resolution: patchResult.resolution,
            winningAgent: patchResult.winningAgent,
            before: patchResult.before,
            after: patchResult.after,
          };
          resolvedConflicts.push(resolvedPayload);
          publishPlanEvent(planId, "conflict_resolved", resolvedPayload);
        } else {
          nextOpen.push(conflict);
        }
      }

      openConflicts = nextOpen;
      if (openConflicts.length === 0 || patchedThisRound === 0) {
        break;
      }
    }

    // Include unresolved peer warnings/blocking conflicts alongside open itinerary conflicts.
    const seenConflictIds = new Set(openConflicts.map((c) => c.id));
    const unresolvedConflicts: Conflict[] = [...openConflicts];
    for (const resp of peerResponses) {
      if (resp.agentId === "itinerary") continue;
      for (const conflict of resp.conflicts) {
        if (!seenConflictIds.has(conflict.id)) {
          seenConflictIds.add(conflict.id);
          unresolvedConflicts.push(conflict);
        }
      }
    }

    const agentsMap: Record<string, unknown> = {};
    for (const resp of peerResponses) {
      agentsMap[resp.agentId] = {
        status: resp.status,
        constraintsApplied: resp.constraintsApplied,
        payload:
          resp.agentId === "itinerary" ? currentItinerary : resp.payload,
        conflicts: resp.agentId === "itinerary" ? openConflicts : resp.conflicts,
      };
    }

    const completePayload: PlanCompletePayload = {
      planId,
      destination: destCtx.destination.name,
      slug: destCtx.destination.slug,
      destinationSource: destCtx.source,
      fallbackApplied: destCtx.fallbackApplied,
      itinerary: currentItinerary,
      agents: agentsMap,
      provenance,
      resolvedConflicts,
      unresolvedConflicts,
      negotiationRounds: roundsExecuted,
      summary: `Plan ${planId} completed for ${destCtx.destination.name} (source: ${destCtx.source}) after ${roundsExecuted} negotiation round(s): ${resolvedConflicts.length} resolved, ${unresolvedConflicts.length} remaining warning/conflict(s).`,
    };

    publishPlanEvent(planId, "plan_complete", completePayload);
    return completePayload;
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Plan orchestration failed.";
    publishPlanEvent(planId, "plan_error", {
      planId,
      message,
      code: "ORCHESTRATION_FAILED",
    });
    throw err;
  }
}

export async function POST(request: NextRequest) {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body." },
      { status: 400 }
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
      { status: 400 }
    );
  }

  const body = parsed.data;
  const dateDerived = deriveDaysFromDates(body.startDate, body.endDate);
  if (dateDerived.error) {
    return NextResponse.json({ error: dateDerived.error }, { status: 400 });
  }

  const days = body.days ?? body.durationDays ?? dateDerived.days ?? 3;
  const nights = body.nights ?? dateDerived.nights ?? Math.max(0, days - 1);
  const guests = body.guests ?? body.partySize ?? 2;
  const dietary = normalizeDietary(body.dietary ?? body.dietaryPreferences);

  // Strictly isolated in server execution scope — never logged, cached, persisted, or emitted.
  const headerByokKey = request.headers.get("x-byok-key")?.trim();
  const ephemeralByokKey = headerByokKey || body.byokKey?.trim() || body.apiKey?.trim();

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
    ...(body.byokProvider ? { byokProvider: body.byokProvider } : {}),
  };

  const runtimeOpts: AgentRuntimeOptions = {
    ...(ephemeralByokKey ? { byokKey: ephemeralByokKey } : {}),
    ...(body.byokProvider ? { byokProvider: body.byokProvider } : {}),
  };

  const planId = `plan_${randomUUID().slice(0, 12)}`;
  const streamUrl = `/api/plans/${planId}/stream`;
  createPlanChannel(planId);

  const destCtx = await resolveDestinationContext(tripRequest.destination);

  if (body.sync) {
    try {
      const result = await runPlanOrchestration(planId, tripRequest, runtimeOpts);
      return NextResponse.json(
        {
          planId,
          streamUrl,
          status: "complete",
          destinationSource: result.destinationSource,
          result,
        },
        { status: 200 }
      );
    } catch {
      return NextResponse.json(
        {
          planId,
          streamUrl,
          status: "error",
          destinationSource: destCtx.source,
          error: "Plan orchestration failed.",
        },
        { status: 500 }
      );
    }
  }

  // Non-blocking background orchestration; SSE subscribers replay or stream live via planEventBus.
  void runPlanOrchestration(planId, tripRequest, runtimeOpts).catch(() => {
    // Error already emitted as `plan_error` event on the bus.
  });

  return NextResponse.json(
    {
      planId,
      streamUrl,
      status: "started",
      destinationSource: destCtx.source,
    },
    { status: 202 }
  );
}
