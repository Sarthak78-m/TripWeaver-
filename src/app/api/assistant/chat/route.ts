import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { extractJsonFromText } from "@/lib/agents/llmClient";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

const LLM_TIMEOUT_MS = 18000;
const GEMINI_DEFAULT_MODEL = "gemini-2.5-flash";

type AssistantProvider = z.infer<
  typeof AssistantChatRequestSchema
>["provider"];

const ChatHistoryItemSchema = z
  .object({
    role: z.enum(["user", "assistant"]),
    content: z.string().trim().min(1).max(4000),
  })
  .strict();

const AssistantChatRequestSchema = z
  .object({
    messages: z.array(ChatHistoryItemSchema).min(1).max(30),
    provider: z
      .enum(["openai", "gemini", "openrouter", "groq", "custom"])
      .default("openai"),
    model: z.string().trim().max(120).optional(),
    customBaseUrl: z.string().trim().max(300).optional(),
    context: z
      .object({
        currentDestination: z.string().trim().max(80).optional(),
        pathname: z.string().trim().max(120).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

const SuggestedOptionSchema = z.object({
  destination: z.string().trim().min(1),
  region: z.string().trim().min(1).optional(),
  highlights: z.string().trim().min(1).optional(),
  suggestedDays: z.number().int().min(1).max(30).optional(),
  suggestedGuests: z.number().int().min(1).max(50).optional(),
  estimatedBudgetPerPersonInr: z.number().finite().positive().optional(),
  suggestedTransportMode: z
    .enum(["bus", "travels", "train", "flight", "car"])
    .optional(),
  dietaryNote: z.string().trim().min(1).optional(),
});

const HoldDraftSchema = z.object({
  origin: z.string().trim().min(1).optional(),
  destination: z.string().trim().min(1),
  days: z.number().int().min(1).max(30).optional(),
  guests: z.number().int().min(1).max(50).optional(),
  budgetCap: z.number().finite().positive().optional(),
  transportMode: z
    .enum(["any", "bus", "travels", "train", "flight", "car"])
    .optional(),
  budgetTier: z.enum(["budget", "comfort", "premium"]).optional(),
  dietary: z.array(z.string().trim().min(1)).optional(),
  amenities: z.array(z.string().trim().min(1)).optional(),
});

const ParsedLlmPayloadSchema = z.object({
  reply: z.string().trim().min(1),
  options: z.array(SuggestedOptionSchema).max(6).optional(),
  shouldBuildHold: z.boolean().optional(),
  holdDraft: HoldDraftSchema.optional(),
});

export type AssistantSuggestedOption = z.infer<typeof SuggestedOptionSchema>;
export type AssistantHoldDraft = z.infer<typeof HoldDraftSchema>;

function isAllowedCustomUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    const isLocalHost =
      parsed.hostname === "localhost" ||
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "[::1]";
    if (parsed.protocol === "https:") {
      // ok
    } else if (parsed.protocol === "http:" && isLocalHost) {
      // ok for local Ollama / LM Studio / test servers
    } else {
      return null;
    }
    const clean = parsed.toString().replace(/\/+$/, "");
    return clean.endsWith("/chat/completions")
      ? clean
      : `${clean}/chat/completions`;
  } catch {
    return null;
  }
}

function resolveUpstreamEndpoint(
  provider: AssistantProvider,
  model?: string,
  customBaseUrl?: string
): { url: string; model: string; defaultModel: string } | null {
  const requestedModel = model?.trim();
  switch (provider) {
    case "openai": {
      const defaultModel = "gpt-4o-mini";
      return {
        url: "https://api.openai.com/v1/chat/completions",
        model: requestedModel || defaultModel,
        defaultModel,
      };
    }
    case "gemini": {
      const defaultModel = GEMINI_DEFAULT_MODEL;
      const effectiveModel =
        requestedModel?.replace(/^models\//i, "").trim() || defaultModel;
      return {
        url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(effectiveModel)}:generateContent`,
        model: effectiveModel,
        defaultModel,
      };
    }
    case "openrouter": {
      const defaultModel = "openai/gpt-4o-mini";
      return {
        url: "https://openrouter.ai/api/v1/chat/completions",
        model: requestedModel || defaultModel,
        defaultModel,
      };
    }
    case "groq": {
      const defaultModel = "llama-3.3-70b-versatile";
      return {
        url: "https://api.groq.com/openai/v1/chat/completions",
        model: requestedModel || defaultModel,
        defaultModel,
      };
    }
    case "custom": {
      if (!customBaseUrl) return null;
      const url = isAllowedCustomUrl(customBaseUrl);
      if (!url) return null;
      const defaultModel = "gpt-4o-mini";
      return {
        url,
        model: requestedModel || defaultModel,
        defaultModel,
      };
    }
  }
}

function classifyUpstreamError(
  status: number,
  rawErrorBody: string,
  provider: AssistantProvider,
  defaultModel: string
): { httpStatus: number; message: string } {
  let errorStatus = "";
  let errorReason = "";
  let errorMessage = "";

  try {
    const parsed = JSON.parse(rawErrorBody) as {
      error?: {
        status?: string;
        message?: string;
        details?: Array<{ reason?: string }>;
      };
    };
    errorStatus = String(parsed.error?.status ?? "").toUpperCase();
    errorMessage = String(parsed.error?.message ?? "").toLowerCase();
    errorReason = String(
      parsed.error?.details?.find((d) => typeof d?.reason === "string")
        ?.reason ?? ""
    ).toUpperCase();
  } catch {
    // Non-JSON upstream error body; fall back to HTTP status classification.
  }

  const isKeyError =
    status === 401 ||
    status === 403 ||
    errorStatus === "UNAUTHENTICATED" ||
    errorStatus === "PERMISSION_DENIED" ||
    errorReason === "API_KEY_INVALID" ||
    errorReason === "API_KEY_SERVICE_BLOCKED" ||
    (status === 400 &&
      (errorMessage.includes("api key") || errorMessage.includes("api_key")));

  if (isKeyError) {
    return {
      httpStatus: 401,
      message:
        "Your API key was rejected by the selected provider. Check the key and provider.",
    };
  }

  if (status === 429 || errorStatus === "RESOURCE_EXHAUSTED") {
    return {
      httpStatus: 429,
      message:
        "Rate limit or quota reached for your API key. Try again shortly.",
    };
  }

  const isModelNotFound =
    status === 404 ||
    errorStatus === "NOT_FOUND" ||
    errorMessage.includes("not found") ||
    errorMessage.includes("is not supported");

  if (isModelNotFound) {
    const providerLabel = provider === "gemini" ? "Gemini" : provider;
    return {
      httpStatus: 404,
      message: `Model not found or not supported by ${providerLabel}. Leave Model blank to use the default (${defaultModel}) or enter a supported model ID.`,
    };
  }

  if (status === 400 || errorStatus === "INVALID_ARGUMENT") {
    return {
      httpStatus: 400,
      message: `The model provider rejected the request. Leave Model blank to use the default (${defaultModel}) or check the model name.`,
    };
  }

  return {
    httpStatus: 502,
    message:
      "Could not reach your model provider right now. Check the model name or try again.",
  };
}

function buildGeminiContents(
  messages: z.infer<typeof ChatHistoryItemSchema>[]
): Array<{ role: "user" | "model"; parts: Array<{ text: string }> }> {
  const recent = messages.slice(-16);
  const firstUserIdx = recent.findIndex((m) => m.role === "user");
  const aligned = firstUserIdx >= 0 ? recent.slice(firstUserIdx) : recent;
  return aligned.map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: m.content }],
  }));
}

function extractGeminiText(body: unknown): string {
  const data = body as {
    candidates?: Array<{
      content?: {
        parts?: Array<{ text?: string; thought?: boolean }>;
      };
    }>;
  };
  const parts = data.candidates?.[0]?.content?.parts ?? [];
  return parts
    .filter((part) => !part.thought && typeof part.text === "string")
    .map((part) => part.text ?? "")
    .join("")
    .trim();
}

function buildSystemPrompt(currentDestination?: string): string {
  return [
    "You are TripWeaver Assistant, a helpful, concise, real-world travel concierge.",
    "Respond naturally to what the user actually asked, using the full chat history.",
    "When the user asks open-ended or seasonal questions (for example 'March to May', summer hill escapes, coast vs mountains, or budget ideas), give varied, tailored destination ideas beyond a fixed list, explaining season fit, vibe, ideal duration, and rough per-person cost.",
    "Do NOT invent booking reference codes or mention internal technical details, agent names, or API routes.",
    currentDestination
      ? `The user is currently viewing the destination page for ${currentDestination}; reference it only when relevant to their question.`
      : "",
    "Set shouldBuildHold=true ONLY if the user explicitly asks to check availability, price a specific trip, or plan/book/hold stays for a named destination. For greetings, general chat, or broad discovery questions (like 'Just give for march to may'), keep shouldBuildHold=false and provide varied options[] if recommending places.",
    "Return JSON only matching this shape:",
    '{"reply": "friendly natural response", "options": [{"destination": "Name", "region": "Region", "highlights": "short 1-line why it fits", "suggestedDays": 4, "suggestedGuests": 2, "estimatedBudgetPerPersonInr": 14000, "suggestedTransportMode": "train"}], "shouldBuildHold": false, "holdDraft": {"origin": "City", "destination": "Name", "days": 3, "guests": 2, "budgetCap": 45000, "transportMode": "train", "budgetTier": "comfort", "dietary": ["pure-veg"], "amenities": ["pool"]}}',
    "Only include options[] when suggesting destinations, and only include holdDraft when shouldBuildHold is true.",
  ]
    .filter(Boolean)
    .join(" ");
}

export async function POST(request: NextRequest) {
  // Strictly isolated in request scope; never read server env keys for assistant chat.
  const userApiKey =
    request.headers.get("x-byok-key")?.trim() ||
    request.headers.get("x-api-key")?.trim() ||
    "";

  if (!userApiKey) {
    return NextResponse.json(
      { error: "API key is required." },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request payload." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const parsedReq = AssistantChatRequestSchema.safeParse(rawBody);
  if (!parsedReq.success) {
    return NextResponse.json(
      { error: "Please enter a valid chat message and provider configuration." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const { provider, model, customBaseUrl, messages, context } = parsedReq.data;
  const endpoint = resolveUpstreamEndpoint(provider, model, customBaseUrl);
  if (!endpoint) {
    return NextResponse.json(
      { error: "Provide a valid provider or HTTPS custom endpoint URL." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const systemPrompt = buildSystemPrompt(context?.currentDestination);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LLM_TIMEOUT_MS);
  const onAbort = () => controller.abort();
  request.signal.addEventListener("abort", onAbort, { once: true });

  try {
    const isGemini = provider === "gemini";
    const upstreamRes = await fetch(endpoint.url, {
      method: "POST",
      headers: isGemini
        ? {
            "Content-Type": "application/json",
            "x-goog-api-key": userApiKey,
          }
        : {
            "Content-Type": "application/json",
            Authorization: `Bearer ${userApiKey}`,
          },
      body: JSON.stringify(
        isGemini
          ? {
              systemInstruction: {
                parts: [{ text: systemPrompt }],
              },
              contents: buildGeminiContents(messages),
              generationConfig: {
                temperature: 0.75,
              },
            }
          : {
              model: endpoint.model,
              temperature: 0.75,
              messages: [
                {
                  role: "system",
                  content: systemPrompt,
                },
                ...messages.slice(-16),
              ],
            }
      ),
      signal: controller.signal,
    });

    if (!upstreamRes.ok) {
      const rawErrorBody = await upstreamRes.text().catch(() => "");
      const classified = classifyUpstreamError(
        upstreamRes.status,
        rawErrorBody,
        provider,
        endpoint.defaultModel
      );
      return NextResponse.json(
        { error: classified.message },
        { status: classified.httpStatus, headers: NO_STORE_HEADERS }
      );
    }

    const body = (await upstreamRes.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const rawContent = isGemini
      ? extractGeminiText(body)
      : body.choices?.[0]?.message?.content?.trim();
    if (!rawContent) {
      return NextResponse.json(
        { error: "No response received from the model." },
        { status: 502, headers: NO_STORE_HEADERS }
      );
    }

    try {
      const json = extractJsonFromText(rawContent);
      const structured = ParsedLlmPayloadSchema.safeParse(json);
      if (structured.success) {
        return NextResponse.json(
          {
            reply: structured.data.reply,
            options: structured.data.options ?? [],
            shouldBuildHold: Boolean(
              structured.data.shouldBuildHold &&
                structured.data.holdDraft?.destination
            ),
            ...(structured.data.shouldBuildHold && structured.data.holdDraft
              ? { holdDraft: structured.data.holdDraft }
              : {}),
          },
          { status: 200, headers: NO_STORE_HEADERS }
        );
      }
    } catch {
      // Model answered in free-form prose; return directly as chat reply.
    }

    return NextResponse.json(
      {
        reply: rawContent,
        options: [],
        shouldBuildHold: false,
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch {
    if (controller.signal.aborted) {
      return NextResponse.json(
        { error: "The model provider timed out. Please try again." },
        { status: 504, headers: NO_STORE_HEADERS }
      );
    }
    return NextResponse.json(
      {
        error:
          "Could not connect to your model provider. Check your network, key, or custom URL.",
      },
      { status: 502, headers: NO_STORE_HEADERS }
    );
  } finally {
    clearTimeout(timer);
    request.signal.removeEventListener("abort", onAbort);
  }
}
