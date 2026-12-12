import {
  MAX_MEAL_ITEMS,
  MEAL_PHOTO_RETENTION_DAYS,
  MEAL_TYPES,
  totalFor,
  sumNutrition,
  type DayMeals,
  type Food,
  type FoodSource,
  type Meal,
  type MealInput,
  type MealItem,
  type MealItemInput,
  type MealSource,
  type MealStatus,
  type MealType,
  type MealUnit,
  type Nutrition,
} from "@gac/shared";
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lte,
  or,
  sql,
} from "drizzle-orm";
import { foods, mealItems, mealPhotos, meals } from "../db/schema";
import type { Db } from "../users/repo";

type MealInputErrorCode =
  "unknown_food" | "unknown_item" | "invalid_item" | "empty" | "too_many";

/** Typed failure so routes can map it to 400. */
export class MealInputError extends Error {
  constructor(readonly code: MealInputErrorCode) {
    super(code);
    this.name = "MealInputError";
  }
}

const DRAFT_WINDOW_MS = 24 * 60 * 60 * 1000;

type FoodRow = typeof foods.$inferSelect;
type MealRow = typeof meals.$inferSelect;
type ItemRow = typeof mealItems.$inferSelect;

const num = (v: string | null): number | null =>
  v === null ? null : Number(v);

function toFood(r: FoodRow): Food {
  return {
    id: r.id,
    source: r.source as FoodSource,
    name: r.name,
    aliases: r.aliases,
    category: r.category,
    per100g: {
      kcal: Number(r.kcalPer100g),
      proteinG: num(r.proteinPer100g),
      carbG: num(r.carbPer100g),
      fatG: num(r.fatPer100g),
    },
  };
}

function toItem(r: ItemRow): MealItem {
  return {
    id: r.id,
    foodId: r.foodId,
    name: r.name,
    grams: num(r.grams),
    quantity: Number(r.quantity),
    unit: r.unit as MealUnit,
    kcal: r.kcal,
    proteinG: Number(r.proteinG),
    carbG: Number(r.carbG),
    fatG: Number(r.fatG),
    aiConfidence: num(r.aiConfidence),
  };
}

function toMeal(r: MealRow, items: MealItem[]): Meal {
  return {
    id: r.id,
    eatenOn: r.eatenOn,
    mealType: r.mealType as MealType,
    status: r.status as MealStatus,
    source: r.source as MealSource,
    items,
    total: sumNutrition(items),
  };
}

export function visibleFood(userId: string) {
  return or(isNull(foods.ownerUserId), eq(foods.ownerUserId, userId));
}

export async function searchFoods(
  db: Db,
  userId: string,
  q: string,
  limit = 20,
): Promise<Food[]> {
  const term = q.trim();
  if (!term) return [];
  const escaped = term.replace(/[\\%_]/g, "\\$&");
  const contains = `%${escaped}%`;
  const prefix = `${escaped}%`;
  const rank = sql`case
    when lower(${foods.name}) = lower(${term}) then 0
    when ${foods.name} ilike ${prefix} then 1
    when ${foods.name} ilike ${contains} then 2
    else 3 end`;
  const rows = await db
    .select()
    .from(foods)
    .where(
      and(
        visibleFood(userId),
        sql`(${foods.name} ilike ${contains} or ${foods.aliases} ilike ${contains})`,
      ),
    )
    .orderBy(rank, sql`length(${foods.name})`, asc(foods.name))
    .limit(limit);
  return rows.map(toFood);
}

export async function loadMeals(db: Db, rows: MealRow[]): Promise<Meal[]> {
  if (rows.length === 0) return [];
  const itemRows = await db
    .select()
    .from(mealItems)
    .where(
      inArray(
        mealItems.mealId,
        rows.map((r) => r.id),
      ),
    )
    .orderBy(asc(mealItems.position));
  const byMeal = new Map<string, MealItem[]>();
  for (const r of itemRows) {
    const list = byMeal.get(r.mealId) ?? [];
    list.push(toItem(r));
    byMeal.set(r.mealId, list);
  }
  return rows.map((r) => toMeal(r, byMeal.get(r.id) ?? []));
}

export async function getMeal(
  db: Db,
  userId: string,
  mealId: string,
): Promise<Meal | null> {
  const [row] = await db
    .select()
    .from(meals)
    .where(and(eq(meals.id, mealId), eq(meals.userId, userId)));
  if (!row) return null;
  return loadMeal(db, row);
}

function one<T>(v: T | undefined): T {
  if (v === undefined) throw new Error("expected a row");
  return v;
}

async function loadMeal(db: Db, row: MealRow | undefined): Promise<Meal> {
  return one((await loadMeals(db, [one(row)]))[0]);
}

/**
 * One day's meal rows in day-view order: meal type, then created_at. Shared by
 * the student's own day view and the coach's read of confirmed meals.
 */
export async function dayMealRows(
  db: Db,
  userId: string,
  date: string,
  opts: { confirmedOnly: boolean },
): Promise<MealRow[]> {
  const rows = await db
    .select()
    .from(meals)
    .where(
      and(
        eq(meals.userId, userId),
        eq(meals.eatenOn, date),
        opts.confirmedOnly ? eq(meals.status, "confirmed") : undefined,
      ),
    )
    .orderBy(asc(meals.createdAt));
  const typeOrder = (r: MealRow) => MEAL_TYPES.indexOf(r.mealType as MealType);
  // Array.sort is stable, so created_at order survives within a meal type.
  return rows.sort((a, b) => typeOrder(a) - typeOrder(b));
}

export async function listDayMeals(
  db: Db,
  userId: string,
  date: string,
  now: Date,
): Promise<Omit<DayMeals, "comments">> {
  const rows = await dayMealRows(db, userId, date, { confirmedOnly: false });
  const list = await loadMeals(db, rows);
  const createdAt = new Map(rows.map((r) => [r.id, r.createdAt]));
  const cutoff = now.getTime() - DRAFT_WINDOW_MS;
  const consumed = sumNutrition(
    list
      .filter(
        (m) =>
          m.status === "confirmed" ||
          one(createdAt.get(m.id)).getTime() > cutoff,
      )
      .map((m) => m.total),
  );
  return { date, meals: list, consumed };
}

export async function consumedOn(
  db: Db,
  userId: string,
  date: string,
  now: Date,
): Promise<Nutrition> {
  return (await listDayMeals(db, userId, date, now)).consumed;
}

/** Confirmed meals only: one row per day in [from, to] that has any, ascending. */
export async function dailyConsumed(
  db: Db,
  userId: string,
  from: string,
  to: string,
): Promise<({ date: string } & Nutrition)[]> {
  const rows = await db
    .select({
      date: meals.eatenOn,
      kcal: sql<number>`coalesce(sum(${mealItems.kcal}), 0)::int`,
      proteinG: sql<string>`round(coalesce(sum(${mealItems.proteinG}), 0), 1)`,
      carbG: sql<string>`round(coalesce(sum(${mealItems.carbG}), 0), 1)`,
      fatG: sql<string>`round(coalesce(sum(${mealItems.fatG}), 0), 1)`,
    })
    .from(meals)
    .innerJoin(mealItems, eq(mealItems.mealId, meals.id))
    .where(
      and(
        eq(meals.userId, userId),
        eq(meals.status, "confirmed"),
        gte(meals.eatenOn, from),
        lte(meals.eatenOn, to),
      ),
    )
    .groupBy(meals.eatenOn)
    .orderBy(asc(meals.eatenOn));
  return rows.map((r) => ({
    date: r.date,
    kcal: r.kcal,
    proteinG: Number(r.proteinG),
    carbG: Number(r.carbG),
    fatG: Number(r.fatG),
  }));
}

type NewItem = Nutrition & {
  id?: string;
  foodId: string | null;
  name: string;
  quantity: number;
  unit: MealUnit;
  grams: number | null;
  aiConfidence?: number | null;
};

/**
 * True when the user changed what the item is (name, unit or nutrition)
 * rather than only how much of it was eaten. Compares in total space: the
 * old totals scaled by the quantity ratio and rounded like stored totals are
 * the unedited expectation. Kcal may differ by 1 and macros by 0.1 (rounding
 * slack). Comparing per-unit values would amplify rounding error by basis/q.
 */
export function itemEdited(old: MealItem, input: MealItemInput): boolean {
  if (old.name.trim() !== input.name.trim()) return true;
  if (old.unit !== input.unit) return true;
  // Basis 1 unit: totalFor scales the totals by exactly the quantity ratio.
  const expected = totalFor(old, input.quantity / old.quantity, "份");
  const tol = 1e-9;
  return (
    Math.abs(expected.kcal - input.kcal) > 1 + tol ||
    Math.abs(expected.proteinG - input.proteinG) > 0.1 + tol ||
    Math.abs(expected.carbG - input.carbG) > 0.1 + tol ||
    Math.abs(expected.fatG - input.fatG) > 0.1 + tol
  );
}

/** meal_items.grams is numeric(6,1). */
const GRAMS_COLUMN_MAX = 99999.9;

/** Grams: the quantity itself for g, else the old weight scaled by quantity. */
function gramsFor(
  input: MealItemInput,
  old: MealItem | undefined,
): number | null {
  if (input.unit === "g") return input.quantity;
  if (!old || old.grams === null || old.unit !== input.unit) return null;
  const scaled =
    Math.round((old.grams * input.quantity * 10) / old.quantity) / 10;
  return scaled > GRAMS_COLUMN_MAX ? null : scaled;
}

/** Validate input and compute the rows to store. Reads only. */
async function buildItems(
  tx: Db,
  userId: string,
  items: MealInput["items"],
  existing: MealItem[],
): Promise<NewItem[]> {
  if (items.length === 0) throw new MealInputError("empty");
  if (items.length > MAX_MEAL_ITEMS) throw new MealInputError("too_many");

  const existingById = new Map(existing.map((i) => [i.id, i]));
  const foodIds = [
    ...new Set(
      items.flatMap((input) => {
        const id = input.id ? existingById.get(input.id)?.foodId : input.foodId;
        return id ? [id] : [];
      }),
    ),
  ];
  const foodRows = foodIds.length
    ? await tx
        .select({ id: foods.id })
        .from(foods)
        .where(and(inArray(foods.id, foodIds), visibleFood(userId)))
    : [];
  const knownFoods = new Set(foodRows.map((r) => r.id));
  const used = new Set<string>();

  return items.map((input) => {
    const base = {
      name: input.name.trim(),
      quantity: input.quantity,
      unit: input.unit,
      kcal: input.kcal,
      proteinG: input.proteinG,
      carbG: input.carbG,
      fatG: input.fatG,
    };
    if (input.id) {
      const old = existingById.get(input.id);
      if (!old || used.has(old.id)) throw new MealInputError("unknown_item");
      used.add(old.id);
      return {
        ...base,
        id: old.id,
        foodId: old.foodId && knownFoods.has(old.foodId) ? old.foodId : null,
        grams: gramsFor(input, old),
        aiConfidence: itemEdited(old, input) ? null : old.aiConfidence,
      };
    }
    if (input.foodId && !knownFoods.has(input.foodId)) {
      throw new MealInputError("unknown_food");
    }
    return {
      ...base,
      foodId: input.foodId ?? null,
      grams: gramsFor(input, undefined),
      aiConfidence: null,
    };
  });
}

function itemValues(mealId: string, items: NewItem[]) {
  return items.map((it, position) => ({
    ...(it.id ? { id: it.id } : {}),
    mealId,
    position,
    foodId: it.foodId,
    name: it.name,
    grams: it.grams === null ? null : String(it.grams),
    quantity: String(it.quantity),
    unit: it.unit,
    kcal: it.kcal,
    proteinG: String(it.proteinG),
    carbG: String(it.carbG),
    fatG: String(it.fatG),
    aiConfidence: it.aiConfidence == null ? null : String(it.aiConfidence),
  }));
}

export async function createMeal(
  db: Db,
  userId: string,
  input: MealInput,
  source: MealSource,
  now: Date,
): Promise<Meal> {
  return db.transaction(async (tx) => {
    const items = await buildItems(tx, userId, input.items, []);
    const inserted = await tx
      .insert(meals)
      .values({
        userId,
        eatenOn: input.eatenOn,
        mealType: input.mealType,
        status: "confirmed",
        source,
        createdAt: now,
        updatedAt: now,
        confirmedAt: now,
      })
      .returning();
    const row = one(inserted[0]);
    await tx.insert(mealItems).values(itemValues(row.id, items));
    return loadMeal(tx, row);
  });
}

export async function updateMeal(
  db: Db,
  userId: string,
  mealId: string,
  input: Omit<MealInput, "eatenOn">,
  now: Date,
): Promise<Meal | null> {
  return db.transaction(async (tx) => {
    // Row lock serialises overlapping PUTs on one meal so the
    // (meal_id, position) key is never hit by interleaved delete/insert.
    const locked = await tx
      .select({ id: meals.id })
      .from(meals)
      .where(and(eq(meals.id, mealId), eq(meals.userId, userId)))
      .for("update");
    if (locked.length === 0) return null;
    const current = await getMeal(tx, userId, mealId);
    if (!current) return null;
    const items = await buildItems(tx, userId, input.items, current.items);
    await tx.delete(mealItems).where(eq(mealItems.mealId, mealId));
    await tx.insert(mealItems).values(itemValues(mealId, items));
    const updated = await tx
      .update(meals)
      .set({
        mealType: input.mealType,
        status: "confirmed",
        confirmedAt: now,
        updatedAt: now,
      })
      .where(and(eq(meals.id, mealId), eq(meals.userId, userId)))
      .returning();
    return loadMeal(tx, updated[0]);
  });
}

/** Deletes the user's meal; returns photo keys for object cleanup, null if none. */
export async function deleteMeal(
  db: Db,
  userId: string,
  mealId: string,
): Promise<{ photoKeys: string[] } | null> {
  return db.transaction(async (tx) => {
    const photos = await tx
      .select({ objectKey: mealPhotos.objectKey })
      .from(mealPhotos)
      .innerJoin(meals, eq(meals.id, mealPhotos.mealId))
      .where(and(eq(meals.id, mealId), eq(meals.userId, userId)))
      .orderBy(asc(mealPhotos.createdAt));
    const rows = await tx
      .delete(meals)
      .where(and(eq(meals.id, mealId), eq(meals.userId, userId)))
      .returning({ id: meals.id });
    return rows.length > 0
      ? { photoKeys: photos.map((p) => p.objectKey) }
      : null;
  });
}

export async function addMealPhoto(
  db: Db,
  mealId: string,
  objectKey: string,
  now: Date,
): Promise<void> {
  await db.insert(mealPhotos).values({
    mealId,
    objectKey,
    createdAt: now,
    expiresAt: new Date(
      now.getTime() + MEAL_PHOTO_RETENTION_DAYS * 24 * 60 * 60 * 1000,
    ),
  });
}

/** Newest photo key of the user's meal; null when none or not owner. */
export async function mealPhotoKey(
  db: Db,
  userId: string,
  mealId: string,
): Promise<string | null> {
  const [row] = await db
    .select({ objectKey: mealPhotos.objectKey })
    .from(mealPhotos)
    .innerJoin(meals, eq(meals.id, mealPhotos.mealId))
    .where(and(eq(meals.id, mealId), eq(meals.userId, userId)))
    .orderBy(desc(mealPhotos.createdAt))
    .limit(1);
  return row?.objectKey ?? null;
}

export interface DraftItem extends Nutrition {
  name: string;
  quantity: number;
  unit: MealUnit;
  grams: number | null;
  aiConfidence: number;
}

/** Stores an unconfirmed meal of AI-estimated items (no food link). */
export async function createDraftMeal(
  db: Db,
  userId: string,
  input: { eatenOn: string; mealType: MealType; items: DraftItem[] },
  source: "text" | "photo",
  now: Date,
): Promise<Meal> {
  if (input.items.length === 0) throw new MealInputError("empty");
  if (input.items.length > MAX_MEAL_ITEMS) throw new MealInputError("too_many");
  return db.transaction(async (tx) => {
    const inserted = await tx
      .insert(meals)
      .values({
        userId,
        eatenOn: input.eatenOn,
        mealType: input.mealType,
        status: "draft",
        source,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    const row = one(inserted[0]);
    await tx.insert(mealItems).values(
      itemValues(
        row.id,
        input.items.map((i) => ({ ...i, foodId: null })),
      ),
    );
    return loadMeal(tx, row);
  });
}

/** Confirms a meal; an already confirmed meal keeps its confirmed_at. */
export async function confirmMeal(
  db: Db,
  userId: string,
  mealId: string,
  now: Date,
): Promise<Meal | null> {
  const [row] = await db
    .update(meals)
    .set({
      status: "confirmed",
      confirmedAt: sql`coalesce(${meals.confirmedAt}, ${now.toISOString()}::timestamptz)`,
      updatedAt: sql`case when ${meals.status} = 'confirmed' then ${meals.updatedAt} else ${now.toISOString()}::timestamptz end`,
    })
    .where(and(eq(meals.id, mealId), eq(meals.userId, userId)))
    .returning();
  return row ? loadMeal(db, row) : null;
}

export async function setMealType(
  db: Db,
  userId: string,
  mealId: string,
  mealType: MealType,
  now: Date,
): Promise<Meal | null> {
  const [row] = await db
    .update(meals)
    .set({ mealType, updatedAt: now })
    .where(and(eq(meals.id, mealId), eq(meals.userId, userId)))
    .returning();
  return row ? loadMeal(db, row) : null;
}
