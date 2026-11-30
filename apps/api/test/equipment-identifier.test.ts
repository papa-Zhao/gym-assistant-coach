import { ApiError } from "@google/genai";
import {
  EQUIPMENT,
  EQUIPMENT_LABELS,
  MUSCLE_GROUPS,
  MUSCLE_GROUP_LABELS,
  type Exercise,
} from "@gac/shared";
import type { FastifyBaseLogger } from "fastify";
import { describe, expect, it } from "vitest";
import type { AiClient } from "../src/ai/client";
import type { CapturedRequest } from "./captured-request";
import { AI_MODEL, EQUIPMENT_PHOTO_MAX_TOKENS } from "../src/ai/config";
import { AiUnavailable } from "../src/ai/structured-call";
import {
  createEquipmentIdentifier,
  equipmentSchema,
  equipmentSystemPrompt,
} from "../src/ai/equipment-identifier";

function ex(
  slug: string,
  nameZh: string,
  muscleGroup: Exercise["muscleGroup"],
  equipment: Exercise["equipment"],
): Exercise {
  return {
    id: `id-${slug}`,
    slug,
    nameZh,
    nameEn: null,
    kind: muscleGroup ? "strength" : "cardio",
    muscleGroup,
    equipment,
    equipmentCategory: "machine",
    isCustom: false,
    photoUrl: null,
  };
}

const LIBRARY: Exercise[] = [
  ex("barbell-bench-press", "槓鈴臥推", "chest", "barbell"),
  ex("lat-pulldown", "滑輪下拉", "back", "cable"),
  ex("treadmill-run", "跑步機跑步", null, "treadmill"),
];

const JPEG = Buffer.from("fake-jpeg-bytes-for-equipment-test-0123456789");
const B64 = JPEG.toString("base64");

const GOOD_JSON = JSON.stringify({
  is_equipment: true,
  equipment: "cable",
  name_zh: "滑輪下拉機",
  muscle_group: "back",
  candidates: ["lat-pulldown"],
});

function message(
  text: string | undefined,
  overrides: { finishReason?: string } = {},
) {
  return {
    text,
    candidates: [{ finishReason: overrides.finishReason ?? "STOP" }],
    usageMetadata: {
      promptTokenCount: 180,
      candidatesTokenCount: 50,
      cachedContentTokenCount: 80,
    },
  };
}

function setup(result: () => unknown) {
  const calls: CapturedRequest[] = [];
  const logs: unknown[] = [];
  const client = {
    models: {
      generateContent: async (params: Record<string, unknown>) => {
        calls.push(params as unknown as CapturedRequest);
        return result();
      },
    },
  } as unknown as AiClient;
  const record = (...args: unknown[]) => void logs.push(args);
  const log = {
    info: record,
    warn: record,
    error: record,
  } as unknown as FastifyBaseLogger;
  return { identifier: createEquipmentIdentifier(client, log), calls, logs };
}

type Schema = { properties: { candidates: { items: { enum: string[] } } } };

describe("equipment identifier", () => {
  it("sends the expected request", async () => {
    const { identifier, calls } = setup(() => message(GOOD_JSON));
    await identifier.identify(JPEG, LIBRARY);
    const req = calls[0]!;
    expect(req.model).toBe(AI_MODEL);
    expect(req.config.maxOutputTokens).toBe(EQUIPMENT_PHOTO_MAX_TOKENS);
    expect(req.config.thinkingConfig).toEqual({ thinkingLevel: "LOW" });
    expect(req.config.responseMimeType).toBe("application/json");
    expect(
      (req.config.responseJsonSchema as Schema).properties.candidates.items
        .enum,
    ).toEqual(LIBRARY.map((e) => e.slug));
    for (const e of LIBRARY)
      expect(req.config.systemInstruction).toContain(e.slug!);
    expect(req.contents[0].parts[0]).toEqual({
      inlineData: { mimeType: "image/jpeg", data: B64 },
    });
    expect("temperature" in req.config).toBe(false);
  });

  it("builds identical system and schema for the same library", async () => {
    const { identifier, calls } = setup(() => message(GOOD_JSON));
    await identifier.identify(JPEG, LIBRARY);
    await identifier.identify(JPEG, [...LIBRARY]);
    const [a, b] = calls;
    expect(b!.config.systemInstruction).toEqual(a!.config.systemInstruction);
    expect(b!.config.responseJsonSchema).toEqual(a!.config.responseJsonSchema);
    expect(b!.config.responseJsonSchema).toBe(a!.config.responseJsonSchema);
  });

  it("formats library lines with Chinese labels and a dash for cardio", () => {
    const prompt = equipmentSystemPrompt(LIBRARY);
    expect(prompt).toContain(
      `barbell-bench-press｜槓鈴臥推｜${EQUIPMENT_LABELS.barbell}｜${MUSCLE_GROUP_LABELS.chest}`,
    );
    expect(prompt).toContain(
      `treadmill-run｜跑步機跑步｜${EQUIPMENT_LABELS.treadmill}｜—`,
    );
    expect(prompt).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });

  it("rebuilds when a name changes and drops null-slug rows", () => {
    const renamed = [
      { ...LIBRARY[0]!, nameZh: "改名臥推" },
      ...LIBRARY.slice(1),
    ];
    expect(equipmentSystemPrompt(renamed)).not.toBe(
      equipmentSystemPrompt(LIBRARY),
    );
    expect(equipmentSystemPrompt(renamed)).toContain("改名臥推");
    const withNull = [
      ...LIBRARY,
      { ...LIBRARY[0]!, slug: null, nameZh: "無代號" },
    ];
    const schema = equipmentSchema(withNull) as {
      properties: { candidates: { items: { enum: string[] } } };
    };
    expect(schema.properties.candidates.items.enum).toEqual(
      LIBRARY.map((e) => e.slug),
    );
    expect(equipmentSystemPrompt(withNull)).not.toContain("無代號");
    expect(Object.isFrozen(schema.properties.candidates.items.enum)).toBe(true);
  });

  it("schema lists the enums and requires every field", () => {
    const schema = equipmentSchema(LIBRARY) as {
      properties: Record<string, { enum?: string[] }>;
      required: string[];
      additionalProperties: boolean;
    };
    expect(schema.properties.equipment!.enum).toEqual([...EQUIPMENT]);
    expect(schema.properties.muscle_group!.enum).toEqual([
      ...MUSCLE_GROUPS,
      "none",
    ]);
    expect([...schema.required].sort()).toEqual(
      [
        "candidates",
        "equipment",
        "is_equipment",
        "muscle_group",
        "name_zh",
      ].sort(),
    );
    expect(schema.additionalProperties).toBe(false);
  });

  it("returns a guess with camelCase fields", async () => {
    const { identifier } = setup(() => message(GOOD_JSON));
    expect(await identifier.identify(JPEG, LIBRARY)).toEqual({
      kind: "guess",
      guess: {
        isEquipment: true,
        equipment: "cable",
        nameZh: "滑輪下拉機",
        muscleGroup: "back",
        candidates: ["lat-pulldown"],
      },
      usage: { input: 100, output: 50, cacheRead: 80, cacheCreation: 0 },
    });
  });

  it("returns not_equipment for is_equipment false", async () => {
    const { identifier } = setup(() =>
      message(
        JSON.stringify({
          is_equipment: false,
          equipment: "none",
          name_zh: "",
          muscle_group: "none",
          candidates: [],
        }),
      ),
    );
    expect((await identifier.identify(JPEG, LIBRARY)).kind).toBe(
      "not_equipment",
    );
  });

  it("returns refused on refusal", async () => {
    const { identifier } = setup(() =>
      message(undefined, { finishReason: "SAFETY" }),
    );
    expect((await identifier.identify(JPEG, LIBRARY)).kind).toBe("refused");
  });

  it("returns not_equipment on max_tokens, non-JSON and wrong shape", async () => {
    const cases = [
      message(GOOD_JSON, { finishReason: "MAX_TOKENS" }),
      message("not json"),
      message(JSON.stringify({ is_equipment: true })),
    ];
    for (const c of cases) {
      const { identifier } = setup(() => c);
      expect((await identifier.identify(JPEG, LIBRARY)).kind).toBe(
        "not_equipment",
      );
    }
  });

  it("throws AiUnavailable on network and 5xx errors", async () => {
    for (const err of [
      new TypeError("fetch failed"),
      new ApiError({ message: "boom", status: 500 }),
    ]) {
      const { identifier } = setup(() => {
        throw err;
      });
      await expect(identifier.identify(JPEG, LIBRARY)).rejects.toBeInstanceOf(
        AiUnavailable,
      );
    }
  });

  it("throws AiUnavailable on connection errors", async () => {
    const { identifier } = setup(() => {
      throw new TypeError("fetch failed");
    });
    await expect(identifier.identify(JPEG, LIBRARY)).rejects.toBeInstanceOf(
      AiUnavailable,
    );
  });

  it("logs kind equipment and imageBytes but no image data, slugs or names", async () => {
    const { identifier, logs } = setup(() => message(GOOD_JSON));
    await identifier.identify(JPEG, LIBRARY);
    const out = JSON.stringify(logs);
    expect(out).not.toContain(B64.slice(0, 20));
    expect(out).not.toContain("lat-pulldown");
    expect(out).not.toContain("滑輪下拉");
    expect(logs).toHaveLength(1);
    expect((logs[0] as unknown[])[0]).toMatchObject({
      event: "ai_call",
      kind: "equipment",
      imageBytes: JPEG.length,
      stopReason: "STOP",
    });
  });
});
