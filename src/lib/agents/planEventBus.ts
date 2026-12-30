import type { AgentId, AgentStatus, Conflict } from "../types";
import type { DestinationSource } from "./schemas";

export type PlanEventType =
  | "agent_update"
  | "negotiation_round"
  | "conflict_resolved"
  | "plan_complete"
  | "plan_error";

export interface PlanEventEnvelope<T = unknown> {
  eventId: string;
  seq: number;
  planId: string;
  type: PlanEventType;
  timestamp: string;
  data: T;
}

export interface AgentUpdatePayload {
  agentId: AgentId;
  status: AgentStatus;
  summary: string;
  confidence?: number;
  conflictCount: number;
  source?: DestinationSource;
  durationMs?: number;
  mode?: string;
  conflicts?: Conflict[];
}

export interface NegotiationRoundPayload {
  round: number;
  participants: AgentId[];
  openConflicts: Conflict[];
  summary: string;
}

export interface ConflictResolvedPayload {
  conflictId: string;
  code: string;
  resolution: string;
  winningAgent: AgentId;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
}

export interface PlanCompletePayload {
  planId: string;
  destination: string;
  slug: string;
  destinationSource: DestinationSource;
  fallbackApplied: boolean;
  itinerary: unknown;
  agents: Record<string, unknown>;
  provenance: Array<{
    agentId: AgentId;
    source: string;
    timestamp: string;
    confidence?: number;
    durationMs?: number;
    version?: string;
    mode?: string;
  }>;
  resolvedConflicts: ConflictResolvedPayload[];
  unresolvedConflicts: Conflict[];
  negotiationRounds: number;
  summary: string;
}

export interface PlanErrorPayload {
  planId: string;
  message: string;
  code?: string;
}

export type PlanEventPayloadMap = {
  agent_update: AgentUpdatePayload;
  negotiation_round: NegotiationRoundPayload;
  conflict_resolved: ConflictResolvedPayload;
  plan_complete: PlanCompletePayload;
  plan_error: PlanErrorPayload;
};

export type PlanEventListener = (event: PlanEventEnvelope) => void;
export type PlanChannelStatus = "active" | "complete" | "error";

interface PlanChannel {
  planId: string;
  status: PlanChannelStatus;
  nextSeq: number;
  buffer: PlanEventEnvelope[];
  listeners: Set<PlanEventListener>;
  createdAt: number;
  updatedAt: number;
}

const DEFAULT_BUFFER_SIZE = 200;
const DEFAULT_MAX_PLANS = 100;

export class PlanEventBus {
  private readonly channels = new Map<string, PlanChannel>();
  private readonly bufferSize: number;
  private readonly maxPlans: number;

  constructor(
    options: { bufferSize?: number; maxPlans?: number } = {}
  ) {
    this.bufferSize = Math.max(10, options.bufferSize ?? DEFAULT_BUFFER_SIZE);
    this.maxPlans = Math.max(10, options.maxPlans ?? DEFAULT_MAX_PLANS);
  }

  private getOrCreateChannel(planId: string): PlanChannel {
    const existing = this.channels.get(planId);
    if (existing) {
      return existing;
    }

    this.evictIfNeeded();
    const now = Date.now();
    const channel: PlanChannel = {
      planId,
      status: "active",
      nextSeq: 1,
      buffer: [],
      listeners: new Set(),
      createdAt: now,
      updatedAt: now,
    };
    this.channels.set(planId, channel);
    return channel;
  }

  private evictIfNeeded(): void {
    if (this.channels.size < this.maxPlans) return;

    // Prefer evicting oldest terminal channel with no active subscribers.
    let candidateId: string | null = null;
    let candidateUpdatedAt = Infinity;

    for (const [id, channel] of this.channels.entries()) {
      const isIdleTerminal =
        channel.status !== "active" && channel.listeners.size === 0;
      if (isIdleTerminal && channel.updatedAt < candidateUpdatedAt) {
        candidateId = id;
        candidateUpdatedAt = channel.updatedAt;
      }
    }

    if (candidateId === null) {
      for (const [id, channel] of this.channels.entries()) {
        if (channel.listeners.size === 0 && channel.updatedAt < candidateUpdatedAt) {
          candidateId = id;
          candidateUpdatedAt = channel.updatedAt;
        }
      }
    }

    if (candidateId !== null) {
      this.channels.delete(candidateId);
    }
  }

  createPlan(planId: string): void {
    this.getOrCreateChannel(planId);
  }

  hasPlan(planId: string): boolean {
    return this.channels.has(planId);
  }

  getStatus(planId: string): PlanChannelStatus | "missing" {
    return this.channels.get(planId)?.status ?? "missing";
  }

  publish<K extends PlanEventType>(
    planId: string,
    type: K,
    data: PlanEventPayloadMap[K]
  ): PlanEventEnvelope<PlanEventPayloadMap[K]> {
    const channel = this.getOrCreateChannel(planId);
    const seq = channel.nextSeq++;
    const envelope: PlanEventEnvelope<PlanEventPayloadMap[K]> = {
      eventId: String(seq),
      seq,
      planId,
      type,
      timestamp: new Date().toISOString(),
      data,
    };

    channel.buffer.push(envelope);
    if (channel.buffer.length > this.bufferSize) {
      channel.buffer.splice(0, channel.buffer.length - this.bufferSize);
    }

    channel.updatedAt = Date.now();
    if (type === "plan_complete") {
      channel.status = "complete";
    } else if (type === "plan_error") {
      channel.status = "error";
    }

    for (const listener of Array.from(channel.listeners)) {
      try {
        listener(envelope);
      } catch {
        // Isolate failing subscribers so other listeners continue receiving events.
      }
    }

    return envelope;
  }

  getEventsSince(
    planId: string,
    lastEventId?: string | null
  ): PlanEventEnvelope[] {
    const channel = this.channels.get(planId);
    if (!channel) return [];

    const lastSeq = parseLastEventId(lastEventId);
    if (lastSeq === null) {
      return [...channel.buffer];
    }
    return channel.buffer.filter((event) => event.seq > lastSeq);
  }

  subscribe(
    planId: string,
    listener: PlanEventListener,
    options: { lastEventId?: string | null; replay?: boolean } = {}
  ): () => void {
    const channel = this.getOrCreateChannel(planId);
    const shouldReplay = options.replay !== false;
    let highestReplayedSeq = 0;

    if (shouldReplay) {
      const missed = this.getEventsSince(planId, options.lastEventId);
      for (const event of missed) {
        highestReplayedSeq = Math.max(highestReplayedSeq, event.seq);
        try {
          listener(event);
        } catch {
          // Ignore subscriber error during replay
        }
      }
    }

    const guardedListener: PlanEventListener = (event) => {
      if (event.seq <= highestReplayedSeq) return;
      listener(event);
    };

    channel.listeners.add(guardedListener);

    let unsubscribed = false;
    return () => {
      if (unsubscribed) return;
      unsubscribed = true;
      channel.listeners.delete(guardedListener);
      channel.updatedAt = Date.now();
    };
  }

  deletePlan(planId: string): void {
    const channel = this.channels.get(planId);
    if (!channel) return;
    channel.listeners.clear();
    this.channels.delete(planId);
  }
}

export function parseLastEventId(value?: string | null): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const tail = trimmed.includes(":")
    ? trimmed.slice(trimmed.lastIndexOf(":") + 1)
    : trimmed;
  if (!/^\d+$/.test(tail)) return null;
  const parsed = Number.parseInt(tail, 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

const GLOBAL_BUS_KEY = "__tripweaverPlanEventBus__";

type GlobalWithBus = typeof globalThis & {
  [GLOBAL_BUS_KEY]?: PlanEventBus;
};

export function getPlanEventBus(): PlanEventBus {
  const g = globalThis as GlobalWithBus;
  if (!g[GLOBAL_BUS_KEY]) {
    g[GLOBAL_BUS_KEY] = new PlanEventBus();
  }
  return g[GLOBAL_BUS_KEY];
}

export function createPlanChannel(planId: string): void {
  getPlanEventBus().createPlan(planId);
}

export function publishPlanEvent<K extends PlanEventType>(
  planId: string,
  type: K,
  data: PlanEventPayloadMap[K]
): PlanEventEnvelope<PlanEventPayloadMap[K]> {
  return getPlanEventBus().publish(planId, type, data);
}

export function getPlanEventsSince(
  planId: string,
  lastEventId?: string | null
): PlanEventEnvelope[] {
  return getPlanEventBus().getEventsSince(planId, lastEventId);
}

export function subscribeToPlan(
  planId: string,
  listener: PlanEventListener,
  options?: { lastEventId?: string | null; replay?: boolean }
): () => void {
  return getPlanEventBus().subscribe(planId, listener, options);
}
