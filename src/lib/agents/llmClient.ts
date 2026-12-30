import type { z } from "zod";
import {
  getDestinationBySlug,
  getTarkarliSeed,
} from "../../data/destinationRepo";
import type {
  DestinationRecord,
  DestinationSource,
  DestinationWithSource,
} from "../../data/types";
import type { ByokProviderRef } from "../types";
import { formatZodIssues } from "./schemas";

const DEFAULT_LLM_TIMEOUT_MS = 6000;

export interface LlmMessage {
  role: "system" | "user";
  content: string;
}

export interface LlmCompletionRequest {
  messages: LlmMessage[];
  model?: string;
  provider?: string;
  signal?: AbortSignal;
  temperature?: number;
}

/**
 * Injectable LLM transport for testing or custom provider wiring.
 * Returns raw text content from the model.
 */
export type LlmTransport = (req: LlmCompletionRequest) => Promise<string>;

export interface AgentRuntimeOptions {
  /** Strictly scoped to this single execution — never log, cache, or persist. */
  byokKey?: string;
  byokProvider?: ByokProviderRef;
  model?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  allowLiveLlm?: boolean;
  transport?: LlmTransport;
}

export interface ResolvedDestinationContext {
  destination: DestinationWithSource;
  source: DestinationSource;
  requestedDestination: string;
  matchedBy: "slug" | "alias" | "seed-fallback";
  fallbackApplied: boolean;
}

export interface StructuredLlmCallOptions<T> {
  agentName: string;
  destinationQuery: string;
  schema: z.ZodType<T>;
  schemaHint: string;
  systemPrompt: string;
  userPrompt: string;
  buildFallback: (ctx: ResolvedDestinationContext) => NoInfer<T>;
  runtime?: AgentRuntimeOptions;
}

export type LlmExecutionMode =
  | "live-llm"
  | "live-llm-repaired"
  | "deterministic-fallback";

export interface StructuredLlmResult<T> {
  data: T;
  mode: LlmExecutionMode;
  usedFallback: boolean;
  repairAttempted: boolean;
  destinationContext: ResolvedDestinationContext;
  validationErrors: string[];
  providerLabel: string;
}

/**
 * Resolves destination via 3-tier repository (DB -> JSON -> Tarkarli seed fallback).
 */
export async function resolveDestinationContext(
  destinationQuery: string
): Promise<ResolvedDestinationContext> {
  const cleaned = destinationQuery.trim() || "Tarkarli";
  try {
    const result = await getDestinationBySlug(cleaned, {
      fallbackToSeed: true,
    });
    if (result) {
      return {
        destination: result.destination,
        source: result.source,
        requestedDestination: cleaned,
        matchedBy: result.matchedBy,
        fallbackApplied: result.fallbackApplied,
      };
    }
  } catch {
    // Fall through to deterministic Tarkarli seed.
  }

  const seed: DestinationRecord = getTarkarliSeed();
  return {
    destination: { ...seed, source: "seed" },
    source: "seed",
    requestedDestination: cleaned,
    matchedBy: "seed-fallback",
    fallbackApplied: true,
  };
}

/**
 * Strips markdown fences and extracts the first balanced JSON object or array.
 */
export function extractJsonFromText(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error("Empty model output");
  }

  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;

  try {
    return JSON.parse(candidate);
  } catch {
    // Continue to balanced delimiter extraction
  }

  const startObj = candidate.indexOf("{");
  const startArr = candidate.indexOf("[");
  let start = -1;
  let openChar = "{";
  let closeChar = "}";

  if (startObj !== -1 && (startArr === -1 || startObj < startArr)) {
    start = startObj;
  } else if (startArr !== -1) {
    start = startArr;
    openChar = "[";
    closeChar = "]";
  }

  if (start === -1) {
    throw new Error("No JSON object or array found in model output");
  }

  let depth = 0;
  let inString = false;
  let escape = false;

  for (let i = start; i < candidate.length; i++) {
    const ch = candidate[i];
    if (inString) {
      if (escape) {
        escape = false;
      } else if (ch === "\\") {
        escape = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === openChar) {
      depth++;
    } else if (ch === closeChar) {
      depth--;
      if (depth === 0) {
        return JSON.parse(candidate.slice(start, i + 1));
      }
    }
  }

  throw new Error("Unterminated JSON payload in model output");
}

function resolveProviderEndpoint(provider: string): {
  url: string;
  defaultModel: string;
} | null {
  const customBase = process.env.LLM_BASE_URL?.trim();
  const customModel = process.env.LLM_MODEL?.trim();
  const normalized = provider.trim().toLowerCase();

  if (customBase) {
    const base = customBase.replace(/\/+$/, "");
    return {
      url: base.endsWith("/chat/completions")
        ? base
        : `${base}/chat/completions`,
      defaultModel: customModel || "gpt-4o-mini",
    };
  }

  switch (normalized) {
    case "openai":
      return {
        url: "https://api.openai.com/v1/chat/completions",
        defaultModel: customModel || "gpt-4o-mini",
      };
    case "openrouter":
      return {
        url: "https://openrouter.ai/api/v1/chat/completions",
        defaultModel: customModel || "openai/gpt-4o-mini",
      };
    case "groq":
      return {
        url: "https://api.groq.com/openai/v1/chat/completions",
        defaultModel: customModel || "llama-3.3-70b-versatile",
      };
    case "gemini":
      return {
        url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
        defaultModel: customModel || "gemini-2.5-flash",
      };
    default:
      return null;
  }
}

function createDefaultHttpTransport(runtime?: AgentRuntimeOptions): {
  transport: LlmTransport;
  providerLabel: string;
  model: string;
} | null {
  if (runtime?.allowLiveLlm === false) {
    return null;
  }

  // Strictly isolated in local execution scope — never logged or returned.
  const serverEnvKey = process.env.LLM_API_KEY?.trim();
  const apiKey = runtime?.byokKey?.trim() || serverEnvKey || "";
  if (!apiKey) {
    return null;
  }

  const provider =
    runtime?.byokProvider?.provider?.trim() ||
    process.env.LLM_PROVIDER?.trim() ||
    "openai";
  const endpoint = resolveProviderEndpoint(provider);
  if (!endpoint) {
    return null;
  }

  const model =
    runtime?.model?.trim() ||
    runtime?.byokProvider?.model?.trim() ||
    endpoint.defaultModel;
  const timeoutMs =
    typeof runtime?.timeoutMs === "number" &&
    Number.isFinite(runtime.timeoutMs) &&
    runtime.timeoutMs > 0
      ? runtime.timeoutMs
      : DEFAULT_LLM_TIMEOUT_MS;

  const transport: LlmTransport = async (req) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onExternalAbort = () => controller.abort();
    if (req.signal) {
      if (req.signal.aborted) {
        controller.abort();
      } else {
        req.signal.addEventListener("abort", onExternalAbort, { once: true });
      }
    }

    try {
      const response = await fetch(endpoint.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: req.model || model,
          messages: req.messages,
          temperature: req.temperature ?? 0.2,
          response_format: { type: "json_object" },
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`LLM HTTP ${response.status}`);
      }

      const body = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const content = body.choices?.[0]?.message?.content;
      if (typeof content !== "string" || !content.trim()) {
        throw new Error("LLM response missing content");
      }
      return content;
    } finally {
      clearTimeout(timer);
      if (req.signal) {
        req.signal.removeEventListener("abort", onExternalAbort);
      }
    }
  };

  return {
    transport,
    providerLabel: `llm:${provider.toLowerCase()}`,
    model,
  };
}

function buildRepairPrompt(
  schemaHint: string,
  validationErrors: string[],
  previousOutput: string
): string {
  const truncated = previousOutput.slice(0, 1200);
  return [
    "Your previous output failed strict JSON/schema validation.",
    "Return ONLY a single valid JSON object matching the schema below, with no prose or markdown fences.",
    `Schema hint: ${schemaHint}`,
    `Validation errors:\n- ${validationErrors.join("\n- ")}`,
    `Previous output:\n${truncated}`,
  ].join("\n\n");
}

function parseAndValidate<T>(
  rawText: string,
  schema: z.ZodType<T>
):
  | { ok: true; data: T }
  | { ok: false; errors: string[] } {
  let parsedJson: unknown;
  try {
    parsedJson = extractJsonFromText(rawText);
  } catch (err) {
    return {
      ok: false,
      errors: [err instanceof Error ? err.message : "Invalid JSON output"],
    };
  }

  const checked = schema.safeParse(parsedJson);
  if (!checked.success) {
    return { ok: false, errors: formatZodIssues(checked.error) };
  }
  return { ok: true, data: checked.data };
}

/**
 * Executes a structured LLM call with:
 * - Destination repo grounding (3-tier DB -> JSON -> Tarkarli seed fallback)
 * - Strict JSON extraction + Zod validation
 * - Single repair retry on invalid JSON or schema mismatch
 * - Deterministic fallback grounded in resolved destination on offline/error
 */
export async function callStructuredLlm<T>(
  options: StructuredLlmCallOptions<T>
): Promise<StructuredLlmResult<T>> {
  const destinationContext = await resolveDestinationContext(
    options.destinationQuery
  );

  const injectedTransport = options.runtime?.transport;
  const httpConfig = injectedTransport
    ? null
    : createDefaultHttpTransport(options.runtime);
  const transport = injectedTransport ?? httpConfig?.transport ?? null;
  const providerLabel = injectedTransport
    ? `llm:${options.runtime?.byokProvider?.provider?.trim().toLowerCase() || "custom"}`
    : (httpConfig?.providerLabel ?? `tripweaver:${options.agentName}:fallback`);
  const model =
    options.runtime?.model?.trim() ||
    options.runtime?.byokProvider?.model?.trim() ||
    httpConfig?.model;

  if (!transport) {
    return {
      data: options.buildFallback(destinationContext),
      mode: "deterministic-fallback",
      usedFallback: true,
      repairAttempted: false,
      destinationContext,
      validationErrors: [],
      providerLabel: `tripweaver:${options.agentName}:deterministic`,
    };
  }

  const baseMessages: LlmMessage[] = [
    { role: "system", content: options.systemPrompt },
    { role: "user", content: options.userPrompt },
  ];

  let firstRaw = "";
  let firstErrors: string[] = [];

  try {
    firstRaw = await transport({
      messages: baseMessages,
      model,
      provider: options.runtime?.byokProvider?.provider,
      signal: options.runtime?.signal,
      temperature: 0.2,
    });

    const firstCheck = parseAndValidate(firstRaw, options.schema);
    if (firstCheck.ok) {
      return {
        data: firstCheck.data,
        mode: "live-llm",
        usedFallback: false,
        repairAttempted: false,
        destinationContext,
        validationErrors: [],
        providerLabel,
      };
    }
    firstErrors = firstCheck.errors;
  } catch (err) {
    return {
      data: options.buildFallback(destinationContext),
      mode: "deterministic-fallback",
      usedFallback: true,
      repairAttempted: false,
      destinationContext,
      validationErrors: [
        err instanceof Error ? err.message : "LLM transport error",
      ],
      providerLabel: `tripweaver:${options.agentName}:fallback`,
    };
  }

  // Single repair retry on invalid JSON/schema output
  try {
    const repairMessages: LlmMessage[] = [
      ...baseMessages,
      {
        role: "user",
        content: buildRepairPrompt(options.schemaHint, firstErrors, firstRaw),
      },
    ];
    const repairedRaw = await transport({
      messages: repairMessages,
      model,
      provider: options.runtime?.byokProvider?.provider,
      signal: options.runtime?.signal,
      temperature: 0,
    });

    const repairCheck = parseAndValidate(repairedRaw, options.schema);
    if (repairCheck.ok) {
      return {
        data: repairCheck.data,
        mode: "live-llm-repaired",
        usedFallback: false,
        repairAttempted: true,
        destinationContext,
        validationErrors: firstErrors,
        providerLabel,
      };
    }

    return {
      data: options.buildFallback(destinationContext),
      mode: "deterministic-fallback",
      usedFallback: true,
      repairAttempted: true,
      destinationContext,
      validationErrors: [...firstErrors, ...repairCheck.errors],
      providerLabel: `tripweaver:${options.agentName}:fallback`,
    };
  } catch (err) {
    return {
      data: options.buildFallback(destinationContext),
      mode: "deterministic-fallback",
      usedFallback: true,
      repairAttempted: true,
      destinationContext,
      validationErrors: [
        ...firstErrors,
        err instanceof Error ? err.message : "LLM repair error",
      ],
      providerLabel: `tripweaver:${options.agentName}:fallback`,
    };
  }
}
