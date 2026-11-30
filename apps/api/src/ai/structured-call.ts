import {
  ApiError,
  FinishReason,
  ThinkingLevel,
  type Content,
  type GenerateContentResponse,
  type Part,
} from "@google/genai";
import type { FastifyBaseLogger } from "fastify";
import type { AiClient } from "./client";
import { AI_MODEL } from "./config";
import type { AiTokenUsage } from "./usage";

/** Thrown on network errors, timeouts, 429, 5xx and any other API error. */
export class AiUnavailable extends Error {}

export type StructuredResult<T> =
  | { kind: "ok"; value: T; usage: AiTokenUsage }
  | { kind: "invalid"; usage: AiTokenUsage } // MAX_TOKENS, no text, non-JSON, parser returned null
  | { kind: "refused"; usage: AiTokenUsage };

export type AiPart =
  { type: "text"; text: string } | { type: "image"; jpeg: Buffer };

export interface StructuredSpec {
  kind: string;
  system: string;
  schema: object;
  content: string | AiPart[];
  maxTokens: number;
  /** Defaults to "low". */
  effort?: "low" | "medium";
  /** Placed before the current user message; defaults to none. */
  history?: { role: "user" | "assistant"; content: string }[];
  /** Extra log fields; never content. */
  logExtra?: Record<string, number>;
}

const REFUSAL_REASONS: ReadonlySet<string> = new Set([
  FinishReason.SAFETY,
  FinishReason.PROHIBITED_CONTENT,
  FinishReason.BLOCKLIST,
  FinishReason.SPII,
  FinishReason.IMAGE_SAFETY,
  FinishReason.RECITATION,
]);

function toParts(content: StructuredSpec["content"]): Part[] {
  if (typeof content === "string") return [{ text: content }];
  return content.map((part) =>
    part.type === "text"
      ? { text: part.text }
      : {
          inlineData: {
            mimeType: "image/jpeg",
            data: part.jpeg.toString("base64"),
          },
        },
  );
}

function toContents(spec: StructuredSpec): Content[] {
  return [
    ...(spec.history ?? []).map((turn) => ({
      role: turn.role === "assistant" ? "model" : "user",
      parts: [{ text: turn.content }],
    })),
    { role: "user", parts: toParts(spec.content) },
  ];
}

export async function callStructured<T>(
  client: AiClient,
  log: FastifyBaseLogger,
  spec: StructuredSpec,
  parse: (data: unknown) => T | null,
): Promise<StructuredResult<T>> {
  const started = Date.now();
  let response: GenerateContentResponse;
  try {
    response = await client.models.generateContent({
      model: AI_MODEL,
      contents: toContents(spec),
      config: {
        systemInstruction: spec.system,
        responseMimeType: "application/json",
        responseJsonSchema: spec.schema,
        maxOutputTokens: spec.maxTokens,
        thinkingConfig: {
          thinkingLevel:
            spec.effort === "medium" ? ThinkingLevel.MEDIUM : ThinkingLevel.LOW,
        },
      },
    });
  } catch (err) {
    const status = err instanceof ApiError ? err.status : undefined;
    const fields = {
      event: "ai_call",
      provider: "gemini",
      kind: spec.kind,
      ...spec.logExtra,
      ms: Date.now() - started,
      // Only the error class name: the message may echo request content.
      ...(err instanceof ApiError
        ? { status }
        : { errName: err instanceof Error ? err.name : typeof err }),
    };
    // Network errors and timeouts (non-ApiError), 429 and 5xx are expected.
    if (status === undefined || status === 429 || status >= 500)
      log.warn(fields, "ai call unavailable");
    else log.error(fields, "ai call failed");
    throw new AiUnavailable("ai unavailable");
  }

  const meta = response.usageMetadata;
  const cached = meta?.cachedContentTokenCount ?? 0;
  const usage: AiTokenUsage = {
    input: Math.max(0, (meta?.promptTokenCount ?? 0) - cached),
    output: (meta?.candidatesTokenCount ?? 0) + (meta?.thoughtsTokenCount ?? 0),
    cacheRead: cached,
    cacheCreation: 0,
  };
  const finishReason = response.candidates?.[0]?.finishReason;
  const blockReason = response.promptFeedback?.blockReason;
  log.info(
    {
      event: "ai_call",
      provider: "gemini",
      kind: spec.kind,
      ...spec.logExtra,
      stopReason: finishReason ?? blockReason,
      ms: Date.now() - started,
      inputTokens: usage.input,
      outputTokens: usage.output,
      cacheRead: usage.cacheRead,
      cacheCreation: usage.cacheCreation,
    },
    "ai call",
  );

  if (blockReason || (finishReason && REFUSAL_REASONS.has(finishReason)))
    return { kind: "refused", usage };
  if (finishReason === FinishReason.MAX_TOKENS)
    return { kind: "invalid", usage };

  const text = response.text;
  if (!text) return { kind: "invalid", usage };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { kind: "invalid", usage };
  }
  const value = parse(data);
  if (value === null) return { kind: "invalid", usage };
  return { kind: "ok", value, usage };
}
