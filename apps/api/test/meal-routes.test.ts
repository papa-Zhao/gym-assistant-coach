import type { DayMeals, Food, Meal, MealDetail } from "@gac/shared";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { issueSession } from "../src/auth/session";
import { addMealPhoto, createDraftMeal } from "../src/meals/repo";
import { syncUser, type Db } from "../src/users/repo";
import {
  createTestDb,
  memoryPhotoStore,
  unusedMealParser,
  unusedAdvisor,
  unusedEquipmentIdentifier,
  unusedWorkoutAdvisor,
} from "./db";

const SECRET = new Uint8Array(32).fill(9);
const ZERO = "00000000-0000-4000-8000-000000000000";
const DAY = "2026-10-22";
const photos = memoryPhotoStore();
let nowIso = "2026-10-22T04:00:00Z";

describe("meal routes", () => {
  let app: ReturnType<typeof buildApp>;
  let db: Db;
  let closeDb: () => Promise<void>;
  let hA: Record<string, string>;
  let hB: Record<string, string>;
  let rice: Food;
  let userA: string;

  beforeAll(async () => {
    const t = await createTestDb();
    db = t.db;
    closeDb = t.close;
    const a = (await syncUser(db, `U${"a".repeat(32)}`, null)).userId;
    const b = (await syncUser(db, `U${"b".repeat(32)}`, null)).userId;
    userA = a;
    hA = { authorization: `Bearer ${await issueSession(SECRET, a)}` };
    hB = { authorization: `Bearer ${await issueSession(SECRET, b)}` };
    app = buildApp({
      db,
      verifyServiceToken: async () => {
        throw new Error("unused");
      },
      botServiceAccount: "bot@x",
      schedulerServiceAccount: "scheduler@x",
      verifyLineIdToken: async () => ({
        sub: `U${"a".repeat(32)}`,
        name: null,
      }),
      notifyWorkoutFinished: async () => {},
      notifyBooking: async () => {},
      notifyCoachApplication: async () => {},
      mealParser: unusedMealParser,
      equipmentIdentifier: unusedEquipmentIdentifier,
      advisor: unusedAdvisor,
      workoutAdvisor: unusedWorkoutAdvisor,
      photoStore: photos.store,
      photoTimeoutMs: 30,
      sessionSecret: SECRET,
      corsOrigin: "http://localhost",
      now: () => new Date(nowIso),
    });
    const found = await app.inject({
      method: "GET",
      url: `/foods?q=${encodeURIComponent("白飯")}`,
      headers: hA,
    });
    rice = found.json<{ foods: Food[] }>().foods[0] as Food;
  });
  afterAll(async () => {
    await app.close();
    await closeDb();
  });

  const req = (
    method: "GET" | "POST" | "PUT" | "DELETE",
    url: string,
    headers = hA,
    payload?: unknown,
  ) =>
    app.inject({
      method,
      url,
      headers,
      ...(payload === undefined ? {} : { payload: payload as object }),
    });
  /** A database item eaten by weight; nutrition is the row total. */
  const item = (quantity: unknown, extra: object = {}) => ({
    foodId: rice.id,
    name: "白飯",
    quantity,
    unit: "g",
    kcal: 180,
    proteinG: 3.5,
    carbG: 40,
    fatG: 0.5,
    ...extra,
  });
  const body = (quantity: unknown, extra: object = {}) => ({
    eatenOn: DAY,
    mealType: "lunch",
    items: [item(quantity)],
    ...extra,
  });
  /** Resend a saved item by id. */
  const resend = (m: Meal, extra: object = {}) => {
    const { id, name, quantity, unit, kcal, proteinG, carbG, fatG } = m
      .items[0] as Meal["items"][number];
    return { id, name, quantity, unit, kcal, proteinG, carbG, fatG, ...extra };
  };
  const create = async (headers = hA, grams = 150) =>
    (await req("POST", "/meals", headers, body(grams))).json<Meal>();

  it("GET /meals switches day at Taipei midnight", async () => {
    const m = await create(hB);
    expect(m.eatenOn).toBe(DAY);
    try {
      nowIso = "2026-10-21T15:59:59Z";
      const before = (await req("GET", "/meals", hB)).json<DayMeals>();
      expect(before.date).toBe("2026-10-21");
      expect(before.meals).toEqual([]);
      nowIso = "2026-10-21T16:00:00Z";
      const after = (await req("GET", "/meals", hB)).json<DayMeals>();
      expect(after.date).toBe("2026-10-22");
      expect(after.meals.map((x) => x.id)).toContain(m.id);
      expect(after.meals.every((x) => x.eatenOn === "2026-10-22")).toBe(true);
    } finally {
      nowIso = "2026-10-22T04:00:00Z";
    }
    await req("DELETE", `/meals/${m.id}`, hB);
  });

  it("requires a session on every route", async () => {
    for (const [m, u] of [
      ["GET", "/foods?q=a"],
      ["GET", "/meals"],
      ["GET", `/meals/${ZERO}`],
      ["POST", "/meals"],
      ["PUT", `/meals/${ZERO}`],
      ["DELETE", `/meals/${ZERO}`],
    ] as const) {
      expect((await req(m, u, {})).statusCode).toBe(401);
    }
  });

  it("searches foods", async () => {
    const res = await req("GET", `/foods?q=${encodeURIComponent("白飯")}`);
    expect(res.statusCode).toBe(200);
    expect(res.json<{ foods: Food[] }>().foods.map((f) => f.name)).toContain(
      "白飯",
    );
  });

  it("rejects an empty or missing or overlong q", async () => {
    expect((await req("GET", "/foods?q=")).statusCode).toBe(400);
    expect((await req("GET", "/foods?q=%20%20%20")).statusCode).toBe(400);
    expect((await req("GET", "/foods")).statusCode).toBe(400);
    expect((await req("GET", `/foods?q=${"a".repeat(41)}`)).statusCode).toBe(
      400,
    );
  });

  it("creates a meal that the day view shows", async () => {
    const res = await req("POST", "/meals", hA, body(200));
    expect(res.statusCode).toBe(201);
    const meal = res.json<Meal>();
    expect(meal.source).toBe("manual");
    const day = (await req("GET", `/meals?date=${DAY}`)).json<DayMeals>();
    expect(day.meals.map((m) => m.id)).toContain(meal.id);
    const sum = day.meals.reduce((s, m) => s + m.total.kcal, 0);
    expect(day.consumed.kcal).toBe(sum);
    expect(day.consumed.kcal).toBeGreaterThanOrEqual(meal.total.kcal);
  });

  it("consumed equals the total of a lone meal", async () => {
    const day = "2026-09-01";
    const meal = (
      await req("POST", "/meals", hB, body(150, { eatenOn: day }))
    ).json<Meal>();
    const res = (await req("GET", `/meals?date=${day}`, hB)).json<DayMeals>();
    expect(res.consumed).toEqual(meal.total);
  });

  it("defaults the day to today in Taipei", async () => {
    expect((await req("GET", "/meals")).json<DayMeals>().date).toBe(DAY);
  });

  it("rejects a malformed or impossible date", async () => {
    expect((await req("GET", "/meals?date=2026-1-2")).statusCode).toBe(400);
    expect((await req("GET", "/meals?date=2026-02-31")).statusCode).toBe(400);
    const res = await req("POST", "/meals", hA, body(100, { eatenOn: "x" }));
    expect(res.statusCode).toBe(400);
  });

  it.each([0, -5, 2000.1, 0.2, 1.255, "150"])(
    "rejects quantity %j",
    async (q) => {
      expect((await req("POST", "/meals", hA, body(q))).statusCode).toBe(400);
    },
  );

  it("returns invalid_item for in-range quantity with too many decimals", async () => {
    const res = await req("POST", "/meals", hA, body(1.255));
    expect(res.json()).toEqual({ error: "invalid_item" });
  });

  it("accepts 1.2 g", async () => {
    const res = await req("POST", "/meals", hA, body(1.2));
    expect(res.statusCode).toBe(201);
    expect(res.json<Meal>().items[0]).toMatchObject({
      quantity: 1.2,
      grams: 1.2,
    });
  });

  it("POST accepts a manual item", async () => {
    const res = await req("POST", "/meals", hA, {
      eatenOn: DAY,
      mealType: "snack",
      items: [
        item(2, { foodId: undefined, name: " 茶葉蛋 ", unit: "顆", kcal: 140 }),
      ],
    });
    expect(res.statusCode).toBe(201);
    expect(res.json<Meal>().items[0]).toMatchObject({
      name: "茶葉蛋",
      foodId: null,
      grams: null,
      unit: "顆",
      aiConfidence: null,
    });
  });

  it.each<[string, object, string]>([
    ["kcal with a decimal", { kcal: 10.5 }, "invalid_item"],
    ["blank name", { name: "  " }, "invalid_item"],
    ["101-character name", { name: "a".repeat(101) }, "invalid_item"],
    ["unknown unit", { unit: "斤" }, "bad_request"],
    ["both id and foodId", { id: ZERO }, "bad_request"],
    ["protein with two decimals", { proteinG: 1.25 }, "invalid_item"],
    ["negative kcal", { kcal: -1 }, "bad_request"],
    ["kcal over the limit", { kcal: 20001 }, "bad_request"],
  ])("rejects invalid item: %s", async (_label, extra, code) => {
    const res = await req("POST", "/meals", hA, {
      eatenOn: DAY,
      mealType: "lunch",
      items: [item(1, extra)],
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: code });
  });

  it("counts a name by code points", async () => {
    const ok = "😀".repeat(100);
    const tooLong = "😀".repeat(101);
    const post = (name: string) =>
      req("POST", "/meals", hA, {
        eatenOn: DAY,
        mealType: "lunch",
        items: [item(1, { name })],
      });
    expect((await post(ok)).statusCode).toBe(201);
    expect((await post(tooLong)).json()).toEqual({ error: "invalid_item" });
  });

  it("rejects 31 items and an empty list", async () => {
    const items = Array.from({ length: 31 }, () => item(10));
    expect(
      (await req("POST", "/meals", hA, body(10, { items }))).statusCode,
    ).toBe(400);
    expect(
      (await req("POST", "/meals", hA, body(10, { items: [] }))).statusCode,
    ).toBe(400);
  });

  it("rejects an item missing name, unit or nutrition", async () => {
    for (const key of ["name", "unit", "kcal", "proteinG", "carbG", "fatG"]) {
      const bad = { ...item(10), [key]: undefined };
      const res = await req("POST", "/meals", hA, body(10, { items: [bad] }));
      expect(res.statusCode).toBe(400);
    }
  });

  it("maps unknown food to 400 unknown_food on create and update", async () => {
    const bad = { items: [item(10, { foodId: ZERO })] };
    const c = await req("POST", "/meals", hA, body(10, bad));
    expect(c.statusCode).toBe(400);
    expect(c.json()).toEqual({ error: "unknown_food" });
    const meal = await create();
    const u = await req("PUT", `/meals/${meal.id}`, hA, {
      mealType: "dinner",
      ...bad,
    });
    expect(u.statusCode).toBe(400);
    expect(u.json()).toEqual({ error: "unknown_food" });
  });

  it("maps unknown item to 400 unknown_item", async () => {
    const meal = await create();
    const res = await req("PUT", `/meals/${meal.id}`, hA, {
      mealType: "dinner",
      items: [item(10, { id: ZERO, foodId: undefined })],
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "unknown_item" });
  });

  it("updates a meal, keeping an item by id", async () => {
    const meal = await create();
    const res = await req("PUT", `/meals/${meal.id}`, hA, {
      mealType: "dinner",
      items: [resend(meal, { quantity: 300, kcal: 360 })],
    });
    expect(res.statusCode).toBe(200);
    const next = res.json<Meal>();
    expect(next.mealType).toBe("dinner");
    expect(next.items[0]).toMatchObject({ quantity: 300, grams: 300 });
    expect(next.items[0]?.id).toBe(meal.items[0]?.id);
  });

  it("PUT renames and sets kcal", async () => {
    const meal = await create();
    const res = await req("PUT", `/meals/${meal.id}`, hA, {
      mealType: "snack",
      items: [
        resend(meal, { name: "茶葉蛋", quantity: 2, unit: "顆", kcal: 140 }),
      ],
    });
    expect(res.statusCode).toBe(200);
    expect(res.json<Meal>().items[0]).toMatchObject({
      name: "茶葉蛋",
      kcal: 140,
      aiConfidence: null,
    });
  });

  it("keeps aiConfidence when only quantity changes or nothing changes", async () => {
    const draft = await createDraftMeal(
      db,
      userA,
      {
        eatenOn: DAY,
        mealType: "lunch",
        items: [
          {
            name: "雞腿便當",
            quantity: 1,
            unit: "份",
            grams: null,
            kcal: 205,
            proteinG: 10,
            carbG: 20,
            fatG: 8,
            aiConfidence: 0.7,
          },
        ],
      },
      "text",
      new Date(nowIso),
    );
    const put = async (extra: object) =>
      (
        await req("PUT", `/meals/${draft.id}`, hA, {
          mealType: "lunch",
          items: [resend(draft, extra)],
        })
      ).json<Meal>();
    expect((await put({})).items[0]?.aiConfidence).toBe(0.7);
    const doubled = await put({
      quantity: 2,
      kcal: 410,
      proteinG: 20,
      carbG: 40,
      fatG: 16,
    });
    expect(doubled.items[0]).toMatchObject({ quantity: 2, aiConfidence: 0.7 });
  });

  it("stores null grams instead of overflowing the column", async () => {
    const draft = await createDraftMeal(
      db,
      userA,
      {
        eatenOn: DAY,
        mealType: "lunch",
        items: [
          {
            name: "湯",
            quantity: 1,
            unit: "份",
            grams: 300,
            kcal: 100,
            proteinG: 5,
            carbG: 10,
            fatG: 2,
            aiConfidence: 0.5,
          },
        ],
      },
      "text",
      new Date(nowIso),
    );
    const res = await req("PUT", `/meals/${draft.id}`, hA, {
      mealType: "lunch",
      items: [
        resend(draft, {
          quantity: 400,
          kcal: 400,
          proteinG: 20,
          carbG: 40,
          fatG: 8,
        }),
      ],
    });
    expect(res.statusCode).toBe(200);
    expect(res.json<Meal>().items[0]?.grams).toBeNull();
  });

  it("answers 400, never 500, for non-uuid ids", async () => {
    expect((await req("GET", "/meals/not-a-uuid")).statusCode).toBe(400);
    expect(
      (await req("PUT", "/meals/not-a-uuid", hA, body(10))).statusCode,
    ).toBe(400);
    expect((await req("DELETE", "/meals/not-a-uuid")).statusCode).toBe(400);
    const items = [item(10, { foodId: "nope" })];
    expect(
      (await req("POST", "/meals", hA, body(10, { items }))).statusCode,
    ).toBe(400);
    const itemId = [item(10, { id: "nope", foodId: undefined })];
    expect(
      (await req("POST", "/meals", hA, body(10, { items: itemId }))).statusCode,
    ).toBe(400);
  });

  it("hides another user's meal behind 404", async () => {
    const meal = await create(hA);
    const before = (await req("GET", `/meals/${meal.id}`, hA)).json<Meal>();
    expect((await req("GET", `/meals/${meal.id}`, hB)).statusCode).toBe(404);
    expect(
      (
        await req("PUT", `/meals/${meal.id}`, hB, {
          mealType: "snack",
          items: [item(999)],
        })
      ).statusCode,
    ).toBe(404);
    expect((await req("DELETE", `/meals/${meal.id}`, hB)).statusCode).toBe(404);
    const after = (await req("GET", `/meals/${meal.id}`, hA)).json<Meal>();
    expect(after).toEqual(before);
  });

  it("deletes, then 404s", async () => {
    const meal = await create();
    expect((await req("DELETE", `/meals/${meal.id}`)).statusCode).toBe(204);
    expect((await req("GET", `/meals/${meal.id}`)).statusCode).toBe(404);
    expect((await req("DELETE", `/meals/${meal.id}`)).statusCode).toBe(404);
  });

  it("public routes do not accept octet-stream bodies", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/meals",
      headers: { ...hA, "content-type": "application/octet-stream" },
      payload: Buffer.from("x"),
    });
    expect(res.statusCode).toBe(415);
  });

  describe("photos", () => {
    let n = 0;
    let KEY = "";
    const withPhoto = async (headers = hA) => {
      KEY = `meals/u/${++n}.jpg`;
      const meal = await create(headers);
      await addMealPhoto(db, meal.id, KEY, new Date(nowIso));
      return meal;
    };
    afterEach(() => {
      photos.fail.signedUrl = false;
      photos.fail.delete = false;
      photos.hang.delete = false;
      photos.calls.delete.length = 0;
    });

    it("GET returns the signed url, or null without a photo", async () => {
      const meal = await withPhoto();
      const got = (await req("GET", `/meals/${meal.id}`)).json<MealDetail>();
      expect(got.photoUrl).toBe(`https://signed.test/${KEY}?sig=1`);
      const plain = await create();
      const none = (await req("GET", `/meals/${plain.id}`)).json<MealDetail>();
      expect(none.photoUrl).toBeNull();
    });

    it("GET still returns 200 with photoUrl null when signing fails", async () => {
      const meal = await withPhoto();
      photos.fail.signedUrl = true;
      const res = await req("GET", `/meals/${meal.id}`);
      expect(res.statusCode).toBe(200);
      expect(res.json<MealDetail>().photoUrl).toBeNull();
    });

    it("DELETE removes the photo object; a delete failure still succeeds", async () => {
      const meal = await withPhoto();
      expect((await req("DELETE", `/meals/${meal.id}`)).statusCode).toBe(204);
      expect(photos.calls.delete).toEqual([KEY]);
      const again = await withPhoto();
      photos.fail.delete = true;
      expect((await req("DELETE", `/meals/${again.id}`)).statusCode).toBe(204);
    });

    it("DELETE answers 204 even when the object delete never settles", async () => {
      const meal = await withPhoto();
      photos.hang.delete = true;
      expect((await req("DELETE", `/meals/${meal.id}`)).statusCode).toBe(204);
      expect(photos.calls.delete).toEqual([KEY]);
    });

    it("hides another user's photo meal and deletes nothing", async () => {
      const meal = await withPhoto();
      expect((await req("GET", `/meals/${meal.id}`, hB)).statusCode).toBe(404);
      expect((await req("DELETE", `/meals/${meal.id}`, hB)).statusCode).toBe(
        404,
      );
      expect(photos.calls.delete).toEqual([]);
    });
  });
});
