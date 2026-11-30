import { ApiError, GoogleGenAI } from "@google/genai";
import type { FastifyBaseLogger } from "fastify";
import { describe, expect, it, vi } from "vitest";
import { createAiClient, type AiClient } from "../src/ai/client";
import { AI_MODEL } from "../src/ai/config";
import type { CapturedRequest } from "./captured-request";
import {
  AiUnavailable,
  callStructured,
  type StructuredSpec,
} from "../src/ai/structured-call";

vi.mock("@google/genai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@google/genai")>();
  return {
    ...actual,
    GoogleGenAI: vi.fn(
      class {
        models = {};
      },
    ),
  };
});

const SCHEMA = { type: "object", properties: { a: { type: "number" } } };

const SPEC: StructuredSpec = {
  kind: "test",
  system: "你是測試助手。",
  schema: SCHEMA,
  content: "午餐 牛肉麵",
  maxTokens: 4000,
};

function response(overrides: Record<string, unknown> = {}) {
  return {
    text: '{"a":1}',
    candidates: [{ finishReason: "STOP" }],
    usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20 },
    ...overrides,
  };
}

function setup(result: () => unknown) {
  const calls: CapturedRequest[] = [];
  const logs: { level: string; args: unknown[] }[] = [];
  const client = {
    models: {
      generateContent: async (req: Record<string, unknown>) => {
        calls.push(req as unknown as CapturedRequest);
        return result();
      },
    },
  } as unknown as AiClient;
  const record =
    (level: string) =>
    (...args: unknown[]) =>
      void logs.push({ level, args });
  const log = {
    info: record("info"),
    warn: record("warn"),
    error: record("error"),
    debug: record("debug"),
  } as unknown as FastifyBaseLogger;
  return { calls, logs, client, log };
}

const parseA = (data: unknown) =>
  typeof data === "object" && data !== null && "a" in data
    ? (data as { a: number })
    : null;

describe("callStructured", () => {
  it("sends system, schema, thinking level and max tokens", async () => {
    const { calls, client, log } = setup(() => response());
    await callStructured(client, log, SPEC, parseA);
    await callStructured(client, log, { ...SPEC, effort: "medium" }, parseA);

    expect(calls[0]!.model).toBe(AI_MODEL);
    expect(calls[0]!.config.systemInstruction).toBe(SPEC.system);
    expect(calls[0]!.config.responseMimeType).toBe("application/json");
    expect(calls[0]!.config.responseJsonSchema).toBe(SCHEMA);
    expect(calls[0]!.config.maxOutputTokens).toBe(4000);
    expect(calls[0]!.config.thinkingConfig).toEqual({ thinkingLevel: "LOW" });
    expect(calls[1]!.config.thinkingConfig).toEqual({
      thinkingLevel: "MEDIUM",
    });
    expect(calls[0]!.contents).toEqual([
      { role: "user", parts: [{ text: "午餐 牛肉麵" }] },
    ]);
  });

  it("sends an image part as inline jpeg", async () => {
    const { calls, client, log } = setup(() => response());
    await callStructured(
      client,
      log,
      {
        ...SPEC,
        content: [
          { type: "image", jpeg: Buffer.from("x") },
          { type: "text", text: "這是我這一餐。" },
        ],
      },
      parseA,
    );
    expect(calls[0]!.contents).toEqual([
      {
        role: "user",
        parts: [
          { inlineData: { mimeType: "image/jpeg", data: "eA==" } },
          { text: "這是我這一餐。" },
        ],
      },
    ]);
  });

  it("maps history roles to user/model in order", async () => {
    const { calls, client, log } = setup(() => response());
    await callStructured(
      client,
      log,
      {
        ...SPEC,
        history: [
          { role: "user", content: "問一" },
          { role: "assistant", content: "答一" },
          { role: "user", content: "問二" },
        ],
      },
      parseA,
    );
    const contents = calls[0]!.contents as {
      role: string;
      parts: { text: string }[];
    }[];
    expect(contents.map((c) => c.role)).toEqual([
      "user",
      "model",
      "user",
      "user",
    ]);
    expect(contents.map((c) => c.parts[0]!.text)).toEqual([
      "問一",
      "答一",
      "問二",
      "午餐 牛肉麵",
    ]);
  });

  it("returns ok with parsed value and usage", async () => {
    const { client, log, logs } = setup(() =>
      response({
        usageMetadata: {
          promptTokenCount: 1200,
          cachedContentTokenCount: 200,
          candidatesTokenCount: 50,
          thoughtsTokenCount: 30,
        },
      }),
    );
    const result = await callStructured(
      client,
      log,
      { ...SPEC, logExtra: { items: 2 } },
      parseA,
    );
    expect(result).toEqual({
      kind: "ok",
      value: { a: 1 },
      usage: { input: 1000, output: 80, cacheRead: 200, cacheCreation: 0 },
    });
    expect(logs).toHaveLength(1);
    expect(logs[0]!.level).toBe("info");
    const fields = logs[0]!.args[0] as Record<string, unknown>;
    expect(fields).toMatchObject({
      event: "ai_call",
      provider: "gemini",
      kind: "test",
      items: 2,
      stopReason: "STOP",
      inputTokens: 1000,
      outputTokens: 80,
      cacheRead: 200,
      cacheCreation: 0,
    });
    expect(typeof fields.ms).toBe("number");
    expect(JSON.stringify(logs)).not.toContain("牛肉麵");
  });

  it("treats missing usage fields as zero", async () => {
    const { client, log } = setup(() => response({ usageMetadata: undefined }));
    const result = await callStructured(client, log, SPEC, parseA);
    expect(result.usage).toEqual({
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheCreation: 0,
    });
  });

  it("returns refused on block reasons", async () => {
    const blocked = setup(() =>
      response({
        text: undefined,
        candidates: undefined,
        promptFeedback: { blockReason: "SAFETY" },
      }),
    );
    expect(
      (await callStructured(blocked.client, blocked.log, SPEC, parseA)).kind,
    ).toBe("refused");

    for (const finishReason of [
      "SAFETY",
      "PROHIBITED_CONTENT",
      "BLOCKLIST",
      "SPII",
      "IMAGE_SAFETY",
      "RECITATION",
    ]) {
      const { client, log } = setup(() =>
        response({ candidates: [{ finishReason }] }),
      );
      expect((await callStructured(client, log, SPEC, parseA)).kind).toBe(
        "refused",
      );
    }
  });

  it("returns invalid on max tokens, empty text or bad json", async () => {
    const cases = [
      response({ candidates: [{ finishReason: "MAX_TOKENS" }] }),
      response({ text: undefined }),
      response({ text: "" }),
      response({ text: "not json" }),
      response({ text: '{"b":1}' }), // parse returns null
    ];
    for (const r of cases) {
      const { client, log } = setup(() => r);
      expect((await callStructured(client, log, SPEC, parseA)).kind).toBe(
        "invalid",
      );
    }
  });

  it("maps non-ApiError throws to AiUnavailable", async () => {
    const { client, log, logs } = setup(() => {
      throw new TypeError("fetch failed");
    });
    await expect(callStructured(client, log, SPEC, parseA)).rejects.toThrow(
      AiUnavailable,
    );
    expect(logs).toHaveLength(1);
    expect(logs[0]!.level).toBe("warn");
    expect(logs[0]!.args[1]).toBe("ai call unavailable");
    expect(logs[0]!.args[0]).toMatchObject({
      event: "ai_call",
      provider: "gemini",
      kind: "test",
      errName: "TypeError",
    });
    expect(JSON.stringify(logs[0]!.args[0])).not.toContain("fetch failed");
  });

  it("logs ApiError 429/5xx as warn and others as error", async () => {
    for (const [status, level, msg] of [
      [429, "warn", "ai call unavailable"],
      [503, "warn", "ai call unavailable"],
      [400, "error", "ai call failed"],
    ] as const) {
      const { client, log, logs } = setup(() => {
        throw new ApiError({ message: "x", status });
      });
      await expect(callStructured(client, log, SPEC, parseA)).rejects.toThrow(
        AiUnavailable,
      );
      expect(logs).toHaveLength(1);
      expect(logs[0]!.level).toBe(level);
      expect(logs[0]!.args[1]).toBe(msg);
      expect(logs[0]!.args[0]).toMatchObject({
        event: "ai_call",
        provider: "gemini",
        status,
      });
      expect(logs[0]!.args[0]).not.toHaveProperty("errName");
    }
  });
});

describe("createAiClient", () => {
  it("creates the client with one attempt and a 20 s timeout", () => {
    createAiClient("test-key");
    expect(vi.mocked(GoogleGenAI)).toHaveBeenCalledWith({
      apiKey: "test-key",
      httpOptions: { timeout: 20000, retryOptions: { attempts: 1 } },
    });
  });
});
