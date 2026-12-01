import {
  MEAL_TYPES,
  sumNutrition,
  type Meal,
  type MealType,
  type Nutrition,
} from "@gac/shared";
import { and, asc, desc, eq, gt, inArray, isNull, ne, sql } from "drizzle-orm";
import {
  coachStudents,
  dataAccessLog,
  mealPhotos,
  meals,
  users,
} from "../db/schema";
import { loadMeals } from "../meals/repo";
import type { Db } from "../users/repo";
import { activeGrant } from "./data-share-repo";
import { FALLBACK_NAME } from "./repo";

export type StudentAccess = "none" | "linked" | "granted";

/**
 * What the coach may see of this student: nothing without a live link to a
 * non-deleted student; the data only with an active grant on top.
 */
export async function studentAccess(
  db: Db,
  coachUserId: string,
  studentUserId: string,
): Promise<StudentAccess> {
  const [row] = await db
    .select({ granted: sql<boolean>`coalesce(${activeGrant}, false)` })
    .from(coachStudents)
    .innerJoin(users, eq(users.id, coachStudents.studentUserId))
    .where(
      and(
        eq(coachStudents.coachUserId, coachUserId),
        eq(coachStudents.studentUserId, studentUserId),
        isNull(coachStudents.unlinkedAt),
        ne(users.status, "deleted"),
      ),
    );
  if (!row) return "none";
  return row.granted ? "granted" : "linked";
}

/** Appends one row; the coach name is copied so it outlives a rename. */
export async function logAccess(
  db: Db,
  coachUserId: string,
  studentUserId: string,
  resource: string,
  now: Date,
): Promise<void> {
  const [coach] = await db
    .select({ displayName: users.displayName })
    .from(users)
    .where(eq(users.id, coachUserId));
  await db.insert(dataAccessLog).values({
    coachUserId,
    coachName: coach?.displayName ?? FALLBACK_NAME,
    studentUserId,
    resource,
    accessedAt: now,
  });
}

/** Confirmed meals of one day, ordered like the student's own day view. */
export async function listConfirmedMeals(
  db: Db,
  studentUserId: string,
  date: string,
  now: Date,
): Promise<{
  meals: (Meal & { photoKey: string | null })[];
  consumed: Nutrition;
}> {
  const rows = await db
    .select()
    .from(meals)
    .where(
      and(
        eq(meals.userId, studentUserId),
        eq(meals.eatenOn, date),
        eq(meals.status, "confirmed"),
      ),
    )
    .orderBy(asc(meals.createdAt));
  const typeOrder = (t: string) => MEAL_TYPES.indexOf(t as MealType);
  // Stable sort keeps created_at order within a meal type.
  rows.sort((a, b) => typeOrder(a.mealType) - typeOrder(b.mealType));
  const list = await loadMeals(db, rows);
  const photoKeys = new Map<string, string>();
  if (rows.length > 0) {
    const photos = await db
      .select({ mealId: mealPhotos.mealId, objectKey: mealPhotos.objectKey })
      .from(mealPhotos)
      .where(
        and(
          inArray(
            mealPhotos.mealId,
            rows.map((r) => r.id),
          ),
          gt(mealPhotos.expiresAt, now),
        ),
      )
      .orderBy(desc(mealPhotos.createdAt));
    // Newest first, so the first photo seen per meal is the latest one.
    for (const p of photos) {
      if (!photoKeys.has(p.mealId)) photoKeys.set(p.mealId, p.objectKey);
    }
  }
  return {
    meals: list.map((m) => ({ ...m, photoKey: photoKeys.get(m.id) ?? null })),
    consumed: sumNutrition(list.map((m) => m.total)),
  };
}
