import { NextRequest, NextResponse } from "next/server";
import {
  getPlanEventBus,
  parseLastEventId,
  subscribeToPlan,
  type PlanEventEnvelope,
} from "@/lib/agents/planEventBus";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const KEEP_ALIVE_INTERVAL_MS = 15_000;
const PLAN_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

function formatSseEvent(event: PlanEventEnvelope): string {
  const payload = JSON.stringify({
    eventId: event.eventId,
    planId: event.planId,
    type: event.type,
    timestamp: event.timestamp,
    data: event.data,
  });
  return `id: ${event.eventId}\nevent: ${event.type}\ndata: ${payload}\n\n`;
}

function isTerminalEvent(event: PlanEventEnvelope): boolean {
  return event.type === "plan_complete" || event.type === "plan_error";
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  let planId: string;
  try {
    planId = decodeURIComponent(id ?? "").trim();
  } catch {
    return NextResponse.json(
      { error: "Invalid URL encoding in plan ID." },
      { status: 400 }
    );
  }

  if (!planId || !PLAN_ID_PATTERN.test(planId)) {
    return NextResponse.json(
      { error: "Invalid or missing plan ID." },
      { status: 400 }
    );
  }

  const rawLastEventId =
    request.headers.get("last-event-id") ??
    request.nextUrl.searchParams.get("lastEventId");
  const parsedLastSeq = parseLastEventId(rawLastEventId);
  const normalizedLastEventId =
    parsedLastSeq !== null ? String(parsedLastSeq) : null;

  const encoder = new TextEncoder();
  let cleanup = (_closeStream: boolean) => {};

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      let keepAliveTimer: ReturnType<typeof setInterval> | null = null;
      let unsubscribe = () => {};
      let sawTerminal = false;

      const onAbort = () => {
        cleanup(true);
      };

      cleanup = (closeStream: boolean) => {
        if (closed) return;
        closed = true;
        if (keepAliveTimer !== null) {
          clearInterval(keepAliveTimer);
          keepAliveTimer = null;
        }
        unsubscribe();
        request.signal.removeEventListener("abort", onAbort);
        if (closeStream) {
          try {
            controller.close();
          } catch {
            // Stream may already be closed or cancelled.
          }
        }
      };

      const sendChunk = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          cleanup(false);
        }
      };

      if (request.signal.aborted) {
        cleanup(true);
        return;
      }

      request.signal.addEventListener("abort", onAbort, { once: true });

      unsubscribe = subscribeToPlan(
        planId,
        (event) => {
          sendChunk(formatSseEvent(event));
          if (isTerminalEvent(event)) {
            sawTerminal = true;
            cleanup(true);
          }
        },
        {
          lastEventId: normalizedLastEventId,
          replay: true,
        }
      );

      // If client reconnected past an already-terminal plan, close cleanly.
      const status = getPlanEventBus().getStatus(planId);
      if (
        !closed &&
        !sawTerminal &&
        (status === "complete" || status === "error")
      ) {
        cleanup(true);
        return;
      }

      if (!closed) {
        keepAliveTimer = setInterval(() => {
          sendChunk(": keep-alive\n\n");
        }, KEEP_ALIVE_INTERVAL_MS);
        keepAliveTimer.unref?.();
      }
    },
    cancel() {
      cleanup(false);
    },
  });

  return new NextResponse(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
