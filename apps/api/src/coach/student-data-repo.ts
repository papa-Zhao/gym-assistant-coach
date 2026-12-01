import { sumNutrition, type Meal, type Nutrition } from "@gac/shared";
import {
  and,
  desc,
  isNotNull,
  max,
  eq,
  gt,
  inArray,
  isNull,
  ne,
  sql,
} from "drizzle-orm";
import {
  coachStudents,
  dataAccessLog,
  mealPhotos,
  meals,
  users,
  workoutSessions,
} from "../db/schema";
import { dayMealRows, loadMeals } from "../meals/repo";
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
  opts: { lock?: boolean } = {},
): Promise<StudentAccess> {
  const query = db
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
  // Inside a transaction, `lock` holds the link row so an unlink (or another
  // write that takes the same lock) waits until this one commits.
  const [row] = await (opts.lock
    ? query.for("update", { of: coachStudents })
    : query);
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
  const rows = await dayMealRows(db, studentUserId, date, {
    confirmedOnly: true,
  });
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

/** Newest finished-session day and newest confirmed-meal day; drafts and unfinished sessions never count. */
export async function lastActivityDates(
  db: Db,
  studentUserId: string,
): Promise<{ lastWorkoutOn: string | null; lastMealOn: string | null }> {
  const [workout] = await db
    .select({ on: max(workoutSessions.performedOn) })
    .from(workoutSessions)
    .where(
      and(
        eq(workoutSessions.userId, studentUserId),
        isNotNull(workoutSessions.endedAt),
      ),
    );
  const [meal] = await db
    .select({ on: max(meals.eatenOn) })
    .from(meals)
    .where(and(eq(meals.userId, studentUserId), eq(meals.status, "confirmed")));
  return { lastWorkoutOn: workout?.on ?? null, lastMealOn: meal?.on ?? null };
}

export async function studentDisplayName(
  db: Db,
  studentUserId: string,
): Promise<string> {
  const [row] = await db
    .select({ displayName: users.displayName })
    .from(users)
    .where(eq(users.id, studentUserId));
  return row?.displayName ?? FALLBACK_NAME;
}
