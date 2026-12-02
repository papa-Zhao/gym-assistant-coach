import {
  type AvailabilityException,
  type BusyRange,
  type ConflictBooking,
  type WeeklyRule,
  rangeCoveredByRules,
  taipeiInstant,
} from "@gac/shared";
import { and, asc, eq, gte, isNull, ne, sql } from "drizzle-orm";
import {
  availabilityExceptions,
  availabilityRules,
  bookings,
  coachSettings,
  coachStudents,
  users,
} from "../db/schema";
import type { Db } from "../users/repo";

/** The name shown for a user without a LINE display name. */
export const FALLBACK_NAME = "LINE 使用者";

type DbOrTx = Db | Parameters<Parameters<Db["transaction"]>[0]>[0];

/** "HH:MM:SS" (incl. "24:00:00") to "HH:MM". */
function hhmm(time: string): string {
  return time.slice(0, 5);
}

export const startMs = sql<number>`(extract(epoch from lower(${bookings.during})) * 1000)::float8`;
export const endMs = sql<number>`(extract(epoch from upper(${bookings.during})) * 1000)::float8`;

/** Pending bookings past expires_at no longer hold the slot. */
export function holdsSlot(now: Date) {
  return sql`(${bookings.status} = 'confirmed' or (${bookings.status} = 'pending' and ${bookings.expiresAt} > ${now.toISOString()}::timestamptz))`;
}

export async function getRules(
  db: DbOrTx,
  coachUserId: string,
): Promise<WeeklyRule[]> {
  const rows = await db
    .select({
      weekday: availabilityRules.weekday,
      startTime: availabilityRules.startTime,
      endTime: availabilityRules.endTime,
    })
    .from(availabilityRules)
    .where(eq(availabilityRules.coachUserId, coachUserId))
    .orderBy(asc(availabilityRules.weekday), asc(availabilityRules.startTime));
  return rows.map((r) => ({
    weekday: r.weekday,
    startTime: hhmm(r.startTime),
    endTime: hhmm(r.endTime),
  }));
}

/** Future student-made lessons the given rules do not cover. */
async function outsideRules(
  db: DbOrTx,
  coachUserId: string,
  rules: WeeklyRule[],
  now: Date,
): Promise<ConflictBooking[]> {
  const rows = await db
    .select({
      id: bookings.id,
      studentName: bookings.studentName,
      status: bookings.status,
      start: startMs,
      end: endMs,
    })
    .from(bookings)
    .where(
      and(
        eq(bookings.coachUserId, coachUserId),
        eq(bookings.createdBy, "student"),
        holdsSlot(now),
        sql`lower(${bookings.during}) > ${now.toISOString()}::timestamptz`,
      ),
    )
    .orderBy(startMs);
  return rows
    .filter(
      (r) =>
        !rangeCoveredByRules(
          rules,
          new Date(r.start).toISOString(),
          new Date(r.end).toISOString(),
        ),
    )
    .map(toConflict);
}

function toConflict(r: {
  id: string;
  studentName: string;
  status: string;
  start: number;
}): ConflictBooking {
  return {
    id: r.id,
    studentName: r.studentName,
    startsAt: new Date(r.start).toISOString(),
    status: r.status as ConflictBooking["status"],
  };
}

export function replaceRules(
  db: Db,
  coachUserId: string,
  rules: WeeklyRule[],
  now: Date,
): Promise<ConflictBooking[]> {
  return db.transaction(async (tx) => {
    // Serialize concurrent saves for the same coach (delete + insert races).
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${coachUserId}))`,
    );
    await tx
      .delete(availabilityRules)
      .where(eq(availabilityRules.coachUserId, coachUserId));
    if (rules.length > 0) {
      await tx
        .insert(availabilityRules)
        .values(rules.map((r) => ({ coachUserId, ...r })));
    }
    return outsideRules(tx, coachUserId, rules, now);
  });
}

function toException(r: {
  id: string;
  date: string;
  startTime: string | null;
  endTime: string | null;
}): AvailabilityException {
  return {
    id: r.id,
    date: r.date,
    startTime: r.startTime === null ? null : hhmm(r.startTime),
    endTime: r.endTime === null ? null : hhmm(r.endTime),
  };
}

export async function listExceptions(
  db: Db,
  coachUserId: string,
  today: string,
): Promise<AvailabilityException[]> {
  const rows = await db
    .select({
      id: availabilityExceptions.id,
      date: availabilityExceptions.date,
      startTime: availabilityExceptions.startTime,
      endTime: availabilityExceptions.endTime,
    })
    .from(availabilityExceptions)
    .where(
      and(
        eq(availabilityExceptions.coachUserId, coachUserId),
        gte(availabilityExceptions.date, today),
      ),
    )
    .orderBy(
      asc(availabilityExceptions.date),
      asc(availabilityExceptions.startTime),
    );
  return rows.map(toException);
}

export function addException(
  db: Db,
  coachUserId: string,
  ex: Omit<AvailabilityException, "id">,
  now: Date,
): Promise<{ exception: AvailabilityException; conflicts: ConflictBooking[] }> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(availabilityExceptions)
      .values({ coachUserId, ...ex })
      .returning();
    if (!row) throw new Error("addException: no row returned");
    // Whole day off: 00:00 to 24:00 Taipei.
    const fromIso = new Date(
      taipeiInstant(ex.date, ex.startTime ?? "00:00"),
    ).toISOString();
    const toIso = new Date(
      taipeiInstant(ex.date, ex.endTime ?? "24:00"),
    ).toISOString();
    const rows = await tx
      .select({
        id: bookings.id,
        studentName: bookings.studentName,
        status: bookings.status,
        start: startMs,
      })
      .from(bookings)
      .where(
        and(
          eq(bookings.coachUserId, coachUserId),
          holdsSlot(now),
          sql`lower(${bookings.during}) > ${now.toISOString()}::timestamptz`,
          sql`${bookings.during} && tstzrange(${fromIso}::timestamptz, ${toIso}::timestamptz, '[)')`,
        ),
      )
      .orderBy(startMs);
    return { exception: toException(row), conflicts: rows.map(toConflict) };
  });
}

export async function deleteException(
  db: Db,
  coachUserId: string,
  id: string,
): Promise<boolean> {
  const rows = await db
    .delete(availabilityExceptions)
    .where(
      and(
        eq(availabilityExceptions.id, id),
        eq(availabilityExceptions.coachUserId, coachUserId),
      ),
    )
    .returning({ id: availabilityExceptions.id });
  return rows.length > 0;
}

export async function getBusy(
  db: DbOrTx,
  coachUserId: string,
  fromIso: string,
  toIso: string,
  now: Date,
): Promise<BusyRange[]> {
  const rows = await db
    .select({ start: startMs, end: endMs })
    .from(bookings)
    .where(
      and(
        eq(bookings.coachUserId, coachUserId),
        holdsSlot(now),
        sql`${bookings.during} && tstzrange(${fromIso}::timestamptz, ${toIso}::timestamptz, '[)')`,
      ),
    )
    .orderBy(startMs);
  return rows.map((r) => ({
    start: new Date(r.start).toISOString(),
    end: new Date(r.end).toISOString(),
  }));
}

/** Ranges the student already holds with any coach (confirmed or live pending). */
export async function getStudentHolding(
  db: DbOrTx,
  studentUserId: string,
  fromIso: string,
  toIso: string,
  now: Date,
): Promise<BusyRange[]> {
  const rows = await db
    .select({ start: startMs, end: endMs })
    .from(bookings)
    .where(
      and(
        eq(bookings.studentUserId, studentUserId),
        holdsSlot(now),
        sql`${bookings.during} && tstzrange(${fromIso}::timestamptz, ${toIso}::timestamptz, '[)')`,
      ),
    )
    .orderBy(startMs);
  return rows.map((r) => ({
    start: new Date(r.start).toISOString(),
    end: new Date(r.end).toISOString(),
  }));
}

export async function getStudentCoach(
  db: Db,
  studentUserId: string,
): Promise<{
  coachUserId: string;
  coachName: string;
  selfBookingEnabled: boolean;
} | null> {
  const [row] = await db
    .select({
      coachUserId: users.id,
      displayName: users.displayName,
      selfBookingEnabled: coachSettings.selfBookingEnabled,
    })
    .from(coachStudents)
    .innerJoin(users, eq(users.id, coachStudents.coachUserId))
    .leftJoin(coachSettings, eq(coachSettings.coachUserId, users.id))
    .where(
      and(
        eq(coachStudents.studentUserId, studentUserId),
        isNull(coachStudents.unlinkedAt),
        eq(users.role, "coach"),
        ne(users.status, "deleted"),
      ),
    );
  if (!row) return null;
  return {
    coachUserId: row.coachUserId,
    coachName: row.displayName ?? FALLBACK_NAME,
    selfBookingEnabled: row.selfBookingEnabled ?? true,
  };
}
