import { nutritionFor, type MealItem, type MealItemInput } from "@gac/shared";
import { eq, sql } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { foods, mealItems, meals, users } from "../src/db/schema";
import {
  MealInputError,
  consumedOn,
  createDraftMeal,
  createMeal,
  dailyConsumed,
  deleteMeal,
  getMeal,
  itemEdited,
  listDayMeals,
  searchFoods,
  updateMeal,
} from "../src/meals/repo";
import { exportUserData } from "../src/users/export";
import { syncUser } from "../src/users/repo";
import { createTestDb } from "./db";

function must<T>(v: T | undefined): T {
  if (v === undefined) throw new Error("expected a value");
  return v;
}

const NOW = new Date("2026-10-22T04:00:00Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3600_000);

describe("meals repo", () => {
  let close: (() => Promise<void>) | undefined;
  afterEach(async () => {
    await close?.();
    close = undefined;
  });

  async function setup() {
    const t = await createTestDb();
    close = t.close;
    const { userId } = await syncUser(t.db, "U1", "Amy");
    const { userId: otherId } = await syncUser(t.db, "U2", "Bob");
    const seeded = await t.db
      .insert(foods)
      .values([
        {
          source: "custom",
          sourceRef: "t-chicken",
          name: "測試雞胸",
          kcalPer100g: "120",
          proteinPer100g: "23.5",
          carbPer100g: "0",
          fatPer100g: "2.1",
        },
        {
          source: "custom",
          sourceRef: "t-null",
          name: "測試無蛋白",
          kcalPer100g: "50",
        },
        {
          source: "custom",
          sourceRef: "t-rice",
          name: "測試飯",
          kcalPer100g: "180",
          proteinPer100g: "3",
          carbPer100g: "40",
          fatPer100g: "0.5",
        },
      ])
      .returning();
    const chicken = must(seeded[0]);
    const nullMacro = must(seeded[1]);
    const rice = must(seeded[2]);
    return { db: t.db, userId, otherId, chicken, nullMacro, rice };
  }

  type FoodRow = typeof foods.$inferSelect;
  const per100 = (f: FoodRow) => ({
    kcal: Number(f.kcalPer100g),
    proteinG: f.proteinPer100g === null ? null : Number(f.proteinPer100g),
    carbG: f.carbPer100g === null ? null : Number(f.carbPer100g),
    fatG: f.fatPer100g === null ? null : Number(f.fatPer100g),
  });
  /** A database food eaten by weight, as the client sends it. */
  const foodItem = (f: FoodRow, grams: number): MealItemInput => ({
    foodId: f.id,
    name: f.name,
    quantity: grams,
    unit: "g",
    ...nutritionFor(per100(f), grams),
  });
  /** Resend a saved item by id, optionally overriding fields. */
  const same = (
    i: MealItem,
    over: Partial<MealItemInput> = {},
  ): MealItemInput => ({
    id: i.id,
    name: i.name,
    quantity: i.quantity,
    unit: i.unit,
    kcal: i.kcal,
    proteinG: i.proteinG,
    carbG: i.carbG,
    fatG: i.fatG,
    ...over,
  });

  describe("searchFoods", () => {
    it("scopes name and alias searches and meal references to public or owned foods", async () => {
      const { db, userId, otherId, chicken } = await setup();
      await db
        .update(foods)
        .set({ ownerUserId: otherId, aliases: "secret-alias" })
        .where(eq(foods.id, chicken.id));
      for (const q of [chicken.name, "secret-alias"]) {
        expect(await searchFoods(db, userId, q)).toEqual([]);
        expect(await searchFoods(db, otherId, q)).toMatchObject([
          { id: chicken.id },
        ]);
      }
      const input = {
        eatenOn: "2026-10-22",
        mealType: "lunch" as const,
        items: [foodItem(chicken, 100)],
      };
      await expect(
        createMeal(db, userId, input, "manual", NOW),
      ).rejects.toMatchObject({ code: "unknown_food" });
      const meal = await createMeal(db, otherId, input, "manual", NOW);
      expect(meal.items[0]?.foodId).toBe(chicken.id);
      const unlinked = foodItem(chicken, 100);
      delete unlinked.foodId;
      const own = await createMeal(
        db,
        userId,
        { ...input, items: [unlinked] },
        "manual",
        NOW,
      );
      await expect(
        updateMeal(db, userId, own.id, input, NOW),
      ).rejects.toMatchObject({ code: "unknown_food" });
    });

    it("removes a historical foreign reference on edit and hides its food name from export", async () => {
      const { db, userId, otherId, chicken } = await setup();
      const meal = await createMeal(
        db,
        userId,
        {
          eatenOn: "2026-10-22",
          mealType: "lunch",
          items: [foodItem(chicken, 100)],
        },
        "manual",
        NOW,
      );
      await db
        .update(foods)
        .set({ ownerUserId: otherId, name: "private label" })
        .where(eq(foods.id, chicken.id));
      const data = await exportUserData(db, userId, NOW);
      expect(data.meals).toMatchObject([{ items: [{ food: null }] }]);
      const updated = await updateMeal(
        db,
        userId,
        meal.id,
        { mealType: "lunch", items: [same(meal.items[0]!)] },
        NOW,
      );
      expect(updated?.items[0]).toMatchObject({
        foodId: null,
        name: chicken.name,
      });
    });

    it("finds foods by alias", async () => {
      const { db, userId } = await setup();
      const r = await searchFoods(db, userId, "高麗菜");
      expect(r.length).toBeGreaterThan(0);
      expect(r.some((f) => f.aliases?.includes("高麗菜"))).toBe(true);
    });

    it("ranks exact name first", async () => {
      const { db, userId } = await setup();
      const r = await searchFoods(db, userId, "白飯");
      expect(must(r[0]).name).toBe("白飯");
    });

    it("treats % as a literal", async () => {
      const { db, userId } = await setup();
      // The seed has a few real "100%" names; every hit must contain it literally.
      for (const f of await searchFoods(db, userId, "100%")) {
        expect(`${f.name}${f.aliases ?? ""}`).toContain("100%");
      }
      // As a wildcard "1%0" would match anything like "100".
      expect(await searchFoods(db, userId, "1%0")).toEqual([]);
      expect(await searchFoods(db, userId, "白_飯")).toEqual([]);
    });

    it("honours limit and blank query", async () => {
      const { db, userId } = await setup();
      expect((await searchFoods(db, userId, "飯", 3)).length).toBe(3);
      expect(await searchFoods(db, userId, "  ")).toEqual([]);
    });
  });

  describe("itemEdited", () => {
    const old: MealItem = {
      id: "i",
      foodId: null,
      name: "雞腿便當",
      grams: null,
      quantity: 1,
      unit: "份",
      kcal: 800,
      proteinG: 30,
      carbG: 90,
      fatG: 25,
      aiConfidence: 0.7,
    };
    const input = (over: Partial<MealItemInput> = {}): MealItemInput => ({
      name: old.name,
      quantity: old.quantity,
      unit: old.unit,
      kcal: old.kcal,
      proteinG: old.proteinG,
      carbG: old.carbG,
      fatG: old.fatG,
      ...over,
    });
    it.each<[string, Partial<MealItemInput>, boolean]>([
      ["nothing changed", {}, false],
      ["renamed", { name: "排骨便當" }, true],
      ["name differs only by spaces", { name: " 雞腿便當 " }, false],
      ["kcal off by 2", { kcal: 802 }, true],
      ["kcal off by 1", { kcal: 801 }, false],
      ["protein off by 0.5", { proteinG: 30.5 }, true],
      [
        "only the quantity changed",
        { quantity: 2, kcal: 1600, proteinG: 60, carbG: 180, fatG: 50 },
        false,
      ],
      ["unit changed", { unit: "碗" }, true],
      [
        "1 to 0.5 scaled",
        { quantity: 0.5, kcal: 400, proteinG: 15, carbG: 45, fatG: 12.5 },
        false,
      ],
      [
        "1 to 0.25 scaled",
        { quantity: 0.25, kcal: 200, proteinG: 7.5, carbG: 22.5, fatG: 6.3 },
        false,
      ],
      [
        "real kcal change at reduced quantity",
        { quantity: 0.5, kcal: 450, proteinG: 15, carbG: 45, fatG: 12.5 },
        true,
      ],
    ])("%s", (_label, over, expected) => {
      expect(itemEdited(old, input(over))).toBe(expected);
    });

    it.each<[string, MealItem, MealItemInput, boolean]>([
      [
        "150 g to 10 g scaled",
        {
          ...old,
          name: "雞胸",
          unit: "g",
          quantity: 150,
          kcal: 248,
          proteinG: 46.1,
          carbG: 0,
          fatG: 3.7,
        },
        {
          name: "雞胸",
          unit: "g",
          quantity: 10,
          kcal: 17,
          proteinG: 3.1,
          carbG: 0,
          fatG: 0.2,
        },
        false,
      ],
      [
        "2 to 1 scaled",
        { ...old, quantity: 2, kcal: 1601, proteinG: 61, carbG: 181, fatG: 51 },
        {
          name: old.name,
          unit: "份",
          quantity: 1,
          kcal: 800,
          proteinG: 30.5,
          carbG: 90.5,
          fatG: 25.5,
        },
        false,
      ],
    ])("%s", (_label, o, i, expected) => {
      expect(itemEdited(o, i)).toBe(expected);
    });
  });

  describe("createDraftMeal", () => {
    it("stores quantity and unit", async () => {
      const { db, userId } = await setup();
      const meal = await createDraftMeal(
        db,
        userId,
        {
          eatenOn: "2026-10-22",
          mealType: "lunch",
          items: [
            {
              name: "白飯",
              quantity: 150,
              unit: "g",
              grams: 150,
              kcal: 248,
              proteinG: 4,
              carbG: 55,
              fatG: 0.5,
              aiConfidence: 0.8,
            },
          ],
        },
        "text",
        NOW,
      );
      const read = await getMeal(db, userId, meal.id);
      expect(read?.items[0]).toMatchObject({
        quantity: 150,
        unit: "g",
        grams: 150,
      });
    });
  });

  describe("createMeal", () => {
    it("keeps the pre-0015 insert shape working (grams only)", async () => {
      const { db, userId, chicken } = await setup();
      const meal = await createMeal(
        db,
        userId,
        {
          eatenOn: "2026-10-22",
          mealType: "lunch",
          items: [foodItem(chicken, 150)],
        },
        "manual",
        NOW,
      );
      // What the old api does during the deploy window: no quantity, no unit.
      await db.execute(sql`
        insert into meal_items (meal_id, position, name, grams, kcal, protein_g, carb_g, fat_g)
        values (${meal.id}, 5, '舊版雞胸', 120.5, 100, 20, 0, 2)
      `);
      const [row] = await db
        .select()
        .from(mealItems)
        .where(eq(mealItems.name, "舊版雞胸"));
      expect(row).toMatchObject({
        grams: "120.5",
        quantity: "120.50",
        unit: "g",
      });
    });

    it("computes nutrition from the food", async () => {
      const { db, userId, chicken } = await setup();
      const meal = await createMeal(
        db,
        userId,
        {
          eatenOn: "2026-10-22",
          mealType: "lunch",
          items: [foodItem(chicken, 150)],
        },
        "manual",
        NOW,
      );
      const expected = nutritionFor(per100(chicken), 150);
      expect(meal.status).toBe("confirmed");
      expect(meal.source).toBe("manual");
      expect(meal.items).toHaveLength(1);
      expect(must(meal.items[0])).toMatchObject({
        name: "測試雞胸",
        grams: 150,
        foodId: chicken.id,
        ...expected,
      });
      expect(meal.total).toEqual(expected);
      expect(await getMeal(db, userId, meal.id)).toEqual(meal);
    });

    it("treats null protein as 0", async () => {
      const { db, userId, nullMacro } = await setup();
      const meal = await createMeal(
        db,
        userId,
        {
          eatenOn: "2026-10-22",
          mealType: "snack",
          items: [foodItem(nullMacro, 100)],
        },
        "manual",
        NOW,
      );
      expect(must(meal.items[0]).proteinG).toBe(0);
      expect(must(meal.items[0]).kcal).toBe(50);
    });

    it("stores a manual item without a food link or grams", async () => {
      const { db, userId } = await setup();
      const meal = await createMeal(
        db,
        userId,
        {
          eatenOn: "2026-10-22",
          mealType: "snack",
          items: [
            {
              name: "  茶葉蛋 ",
              quantity: 2,
              unit: "顆",
              kcal: 140,
              proteinG: 12.5,
              carbG: 1,
              fatG: 9.5,
            },
          ],
        },
        "manual",
        NOW,
      );
      expect(must(meal.items[0])).toMatchObject({
        name: "茶葉蛋",
        foodId: null,
        grams: null,
        aiConfidence: null,
        quantity: 2,
        unit: "顆",
        kcal: 140,
      });
    });

    it("rejects empty, too many and unknown food", async () => {
      const { db, userId, chicken } = await setup();
      const base = { eatenOn: "2026-10-22", mealType: "lunch" as const };
      await expect(
        createMeal(db, userId, { ...base, items: [] }, "manual", NOW),
      ).rejects.toMatchObject({ code: "empty" });
      await expect(
        createMeal(
          db,
          userId,
          {
            ...base,
            items: Array.from({ length: 31 }, () => foodItem(chicken, 10)),
          },
          "manual",
          NOW,
        ),
      ).rejects.toMatchObject({ code: "too_many" });
      await expect(
        createMeal(
          db,
          userId,
          {
            ...base,
            items: [
              {
                ...foodItem(chicken, 10),
                foodId: "00000000-0000-0000-0000-000000000000",
              },
            ],
          },
          "manual",
          NOW,
        ),
      ).rejects.toBeInstanceOf(MealInputError);
      await expect(
        createMeal(
          db,
          userId,
          {
            ...base,
            items: [{ ...foodItem(chicken, 10), id: "x" }],
          },
          "manual",
          NOW,
        ),
      ).rejects.toMatchObject({ code: "unknown_item" });
    });
  });

  describe("updateMeal", () => {
    async function twoItemMeal() {
      const s = await setup();
      const meal = await createMeal(
        s.db,
        s.userId,
        {
          eatenOn: "2026-10-22",
          mealType: "lunch",
          items: [foodItem(s.rice, 180), foodItem(s.chicken, 100)],
        },
        "manual",
        NOW,
      );
      return { ...s, meal };
    }

    it("rescales an existing item", async () => {
      const { db, userId, meal } = await twoItemMeal();
      const rice = must(meal.items[0]);
      const chicken = must(meal.items[1]);
      const out = await updateMeal(
        db,
        userId,
        meal.id,
        {
          mealType: "dinner",
          items: [
            same(rice, {
              quantity: 90,
              kcal: rice.kcal / 2,
              proteinG: rice.proteinG / 2,
              carbG: rice.carbG / 2,
              fatG: rice.fatG / 2,
            }),
            same(chicken),
          ],
        },
        NOW,
      );
      expect(out!.mealType).toBe("dinner");
      expect(must(out!.items[0])).toMatchObject({
        id: rice.id,
        grams: 90,
        kcal: rice.kcal / 2,
        carbG: rice.carbG / 2,
      });
      expect(must(out!.items[1])).toEqual(chicken);
    });

    it("keeps aiConfidence for a quantity-only change, clears it on an edit", async () => {
      const { db, userId } = await setup();
      const draft = await createDraftMeal(
        db,
        userId,
        {
          eatenOn: "2026-10-22",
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
        NOW,
      );
      const item = must(draft.items[0]);
      const run = async (over: Partial<MealItemInput>) =>
        must(
          (await updateMeal(
            db,
            userId,
            draft.id,
            { mealType: "lunch", items: [same(item, over)] },
            NOW,
          ))!.items[0],
        );
      expect((await run({})).aiConfidence).toBe(0.7);
      expect(
        (
          await run({
            quantity: 2,
            kcal: 410,
            proteinG: 20,
            carbG: 40,
            fatG: 16,
          })
        ).aiConfidence,
      ).toBe(0.7);
      expect((await run({ name: "雞腿飯" })).aiConfidence).toBeNull();
    });

    it("scales grams with quantity for count units and follows quantity for g", async () => {
      const { db, userId } = await setup();
      const draft = await createDraftMeal(
        db,
        userId,
        {
          eatenOn: "2026-10-22",
          mealType: "lunch",
          items: [
            {
              name: "湯",
              quantity: 1,
              unit: "碗",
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
        NOW,
      );
      const item = must(draft.items[0]);
      const twice = await updateMeal(
        db,
        userId,
        draft.id,
        {
          mealType: "lunch",
          items: [
            same(item, {
              quantity: 2,
              kcal: 200,
              proteinG: 10,
              carbG: 20,
              fatG: 4,
            }),
          ],
        },
        NOW,
      );
      expect(must(twice!.items[0]).grams).toBe(600);
      const inGrams = await updateMeal(
        db,
        userId,
        draft.id,
        {
          mealType: "lunch",
          items: [same(item, { quantity: 250, unit: "g" })],
        },
        NOW,
      );
      expect(must(inGrams!.items[0]).grams).toBe(250);
    });

    it("stores null grams when the unit changes to a non-g unit", async () => {
      const { db, userId } = await setup();
      const draft = await createDraftMeal(
        db,
        userId,
        {
          eatenOn: "2026-10-22",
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
        NOW,
      );
      const item = must(draft.items[0]);
      expect(item.grams).toBe(300);
      const out = await updateMeal(
        db,
        userId,
        draft.id,
        { mealType: "lunch", items: [same(item, { unit: "碗" })] },
        NOW,
      );
      expect(must(out!.items[0])).toMatchObject({ unit: "碗", grams: null });
    });

    it("deletes omitted items and adds new foods", async () => {
      const { db, userId, meal, nullMacro } = await twoItemMeal();
      const out = await updateMeal(
        db,
        userId,
        meal.id,
        {
          mealType: "lunch",
          items: [foodItem(nullMacro, 200), same(must(meal.items[1]))],
        },
        NOW,
      );
      expect(out!.items.map((i) => i.name)).toEqual(["測試無蛋白", "測試雞胸"]);
      expect(must(out!.items[0]).kcal).toBe(100);
      const rows = await db
        .select()
        .from(mealItems)
        .where(eq(mealItems.mealId, meal.id));
      expect(rows).toHaveLength(2);
    });

    it("confirms a draft", async () => {
      const { db, userId, meal } = await twoItemMeal();
      await db.update(meals).set({ status: "draft", confirmedAt: null });
      const out = await updateMeal(
        db,
        userId,
        meal.id,
        {
          mealType: "lunch",
          items: [same(must(meal.items[0]))],
        },
        NOW,
      );
      expect(out!.status).toBe("confirmed");
      const row = must((await db.select().from(meals))[0]);
      expect(row.confirmedAt).toEqual(NOW);
    });

    it("returns null for another user's meal and changes nothing", async () => {
      const { db, userId, otherId, meal } = await twoItemMeal();
      const out = await updateMeal(
        db,
        otherId,
        meal.id,
        {
          mealType: "dinner",
          items: [same(must(meal.items[0]))],
        },
        NOW,
      );
      expect(out).toBeNull();
      expect(await getMeal(db, userId, meal.id)).toEqual(meal);
    });

    it("rolls back on an item from another meal", async () => {
      const { db, userId, meal, chicken } = await twoItemMeal();
      const other = await createMeal(
        db,
        userId,
        {
          eatenOn: "2026-10-22",
          mealType: "snack",
          items: [foodItem(chicken, 50)],
        },
        "manual",
        NOW,
      );
      await expect(
        updateMeal(
          db,
          userId,
          meal.id,
          {
            mealType: "dinner",
            items: [same(must(meal.items[0])), same(must(other.items[0]))],
          },
          NOW,
        ),
      ).rejects.toMatchObject({ code: "unknown_item" });
      expect(await getMeal(db, userId, meal.id)).toEqual(meal);
    });
  });

  describe("day queries", () => {
    it("orders by meal type then created_at, and filters drafts by age", async () => {
      const { db, userId, chicken } = await setup();
      const mk = (
        mealType: "breakfast" | "lunch" | "dinner" | "snack",
        at: Date,
      ) =>
        createMeal(
          db,
          userId,
          {
            eatenOn: "2026-10-22",
            mealType,
            items: [foodItem(chicken, 100)],
          },
          "manual",
          at,
        );
      const snack = await mk("snack", hoursAgo(5));
      const dinner = await mk("dinner", hoursAgo(4));
      const lunch2 = await mk("lunch", hoursAgo(2));
      const lunch1 = await mk("lunch", hoursAgo(3));
      const breakfast = await mk("breakfast", hoursAgo(6));
      const oldDraft = await mk("breakfast", hoursAgo(25));
      const newDraft = await mk("breakfast", hoursAgo(1));
      for (const m of [oldDraft, newDraft]) {
        await db
          .update(meals)
          .set({ status: "draft", confirmedAt: null })
          .where(eq(meals.id, m.id));
      }
      const day = await listDayMeals(db, userId, "2026-10-22", NOW);
      expect(day.meals.map((m) => m.id)).toEqual([
        oldDraft.id,
        breakfast.id,
        newDraft.id,
        lunch1.id,
        lunch2.id,
        dinner.id,
        snack.id,
      ]);
      // 6 meals counted (all but the 25h-old draft), 120 kcal each.
      expect(day.consumed.kcal).toBe(720);
      expect((await consumedOn(db, userId, "2026-10-22", NOW)).kcal).toBe(720);
    });

    it("keeps dates apart and scopes to the user", async () => {
      const { db, userId, otherId, chicken } = await setup();
      const items = [foodItem(chicken, 100)];
      await createMeal(
        db,
        userId,
        { eatenOn: "2026-10-22", mealType: "lunch", items },
        "manual",
        NOW,
      );
      expect((await consumedOn(db, userId, "2026-10-21", NOW)).kcal).toBe(0);
      expect((await consumedOn(db, otherId, "2026-10-22", NOW)).kcal).toBe(0);
      expect((await listDayMeals(db, userId, "2026-10-21", NOW)).meals).toEqual(
        [],
      );
    });
  });

  describe("deleteMeal", () => {
    it("refuses other users and cascades items for the owner", async () => {
      const { db, userId, otherId, chicken } = await setup();
      const meal = await createMeal(
        db,
        userId,
        {
          eatenOn: "2026-10-22",
          mealType: "lunch",
          items: [foodItem(chicken, 100)],
        },
        "manual",
        NOW,
      );
      expect(await deleteMeal(db, otherId, meal.id)).toBeNull();
      expect(await getMeal(db, userId, meal.id)).not.toBeNull();
      expect(await deleteMeal(db, userId, meal.id)).toEqual({ photoKeys: [] });
      expect(await getMeal(db, userId, meal.id)).toBeNull();
      expect(await db.select().from(mealItems)).toEqual([]);
    });

    it("deleting the user removes their meals and items, keeping foods", async () => {
      const { db, userId, otherId, chicken } = await setup();
      const input = {
        eatenOn: "2026-10-22",
        mealType: "lunch" as const,
        items: [foodItem(chicken, 100)],
      };
      await createMeal(db, userId, input, "manual", NOW);
      const kept = await createMeal(db, otherId, input, "manual", NOW);
      await db.delete(users).where(eq(users.id, userId));
      const left = await db.select().from(meals);
      expect(left.map((m) => m.id)).toEqual([kept.id]);
      expect(await db.select().from(mealItems)).toHaveLength(1);
      expect(
        await db.select().from(foods).where(eq(foods.id, chicken.id)),
      ).toHaveLength(1);
    });
  });
  describe("dailyConsumed", () => {
    it("sums confirmed meals per day inside the range, ascending", async () => {
      const { db, userId, otherId, chicken } = await setup();
      const make = (uid: string, eatenOn: string, grams: number) =>
        createMeal(
          db,
          uid,
          {
            eatenOn,
            mealType: "lunch",
            items: [foodItem(chicken, grams)],
          },
          "manual",
          NOW,
        );
      await make(userId, "2026-10-21", 100);
      await make(userId, "2026-10-19", 100);
      await make(userId, "2026-10-19", 100);
      await make(userId, "2026-10-15", 100);
      await make(userId, "2026-10-23", 100);
      await make(otherId, "2026-10-20", 100);
      const draft = await make(userId, "2026-10-20", 100);
      await db
        .update(meals)
        .set({ status: "draft", confirmedAt: null })
        .where(eq(meals.id, draft.id));

      const rows = await dailyConsumed(db, userId, "2026-10-16", "2026-10-22");
      expect(rows.map((r) => r.date)).toEqual(["2026-10-19", "2026-10-21"]);
      expect(rows[0]).toEqual({
        date: "2026-10-19",
        kcal: 240,
        proteinG: 47,
        carbG: 0,
        fatG: 4.2,
      });
      expect(rows[1]?.kcal).toBe(120);
    });
  });
});
