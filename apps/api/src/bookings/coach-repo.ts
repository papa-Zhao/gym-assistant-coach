import {
  COACH_INVITE_MAX_DAYS,
  type CoachBooking,
  type CoachBookingsResponse,
  SCHEDULE_CHANGES_LIMIT,
  type ScheduleChange,
  SLOT_MINUTES,
  addDays,
  inviteExpiresAt,
  taipeiDate,
} from "@gac/shared";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import {
  endMs,
  getBusy,
  getStudentHolding,
  holdsSlot,
  startMs,
} from "../coach/availability-repo";
import { bookings, coachSettings, coachStudents, users } from "../db/schema";
import type { Db } from "../users/repo";
import {
  expireStalePending,
  isExclusionViolation,
  lockBookingParties,
  reportedStatus,
} from "./repo";

const MINUTE_MS = 60_000;
const HALF_HOUR_MS = 30 * MINUTE_MS;
const HISTORY_LIMIT = 30;

export type InviteResult =
  | { ok: true; booking: CoachBooking; coachName: string }
  | { ok: false; reason: "not_student" | "out_of_range" | "slot_taken" };

const coachBookingColumns = {
  coachName: bookings.coachName,
  id: bookings.id,
  studentUserId: bookings.studentUserId,
  studentName: bookings.studentName,
  status: bookings.status,
  createdBy: bookings.createdBy,
  cancelledBy: bookings.cancelledBy,
  expiresAt: bookings.expiresAt,
  start: startMs,
  end: endMs,
};

function toCoachBooking(
  r: {
    id: string;
    studentUserId: string | null;
    studentName: string;
    status: string;
    createdBy: string;
    cancelledBy: string | null;
    expiresAt: Date | null;
    start: number;
    end: number;
  },
  now?: Date,
): CoachBooking {
  return {
    id: r.id,
    studentUserId: r.studentUserId,
    studentName: r.studentName,
    startsAt: new Date(r.start).toISOString(),
    endsAt: new Date(r.end).toISOString(),
    status: reportedStatus(r.status, r.expiresAt, now),
    createdBy: r.createdBy as CoachBooking["createdBy"],
    cancelledBy: r.cancelledBy as CoachBooking["cancelledBy"],
    expiresAt: r.expiresAt === null ? null : r.expiresAt.toISOString(),
  };
}

function inRange(start: number, now: Date): boolean {
  return (
    !Number.isNaN(start) &&
    start > now.getTime() &&
    start % HALF_HOUR_MS === 0 &&
    taipeiDate(new Date(start)) <=
      addDays(taipeiDate(now), COACH_INVITE_MAX_DAYS)
  );
}

export async function createCoachInvite(
  db: Db,
  coachUserId: string,
  studentUserId: string,
  startsAt: string,
  now: Date,
): Promise<InviteResult> {
  const start = Date.parse(startsAt);
  try {
    return await db.transaction(async (tx): Promise<InviteResult> => {
      const accounts = await lockBookingParties(tx, coachUserId, studentUserId);
      const coach = accounts.find(
        (u) => u.id === coachUserId && u.role === "coach",
      );
      if (!coach || !accounts.some((u) => u.id === studentUserId))
        return { ok: false, reason: "not_student" };
      const [student] = await tx
        .select({ displayName: users.displayName })
        .from(coachStudents)
        .innerJoin(users, eq(users.id, coachStudents.studentUserId))
        .where(
          and(
            eq(coachStudents.coachUserId, coachUserId),
            eq(coachStudents.studentUserId, studentUserId),
            isNull(coachStudents.unlinkedAt),
          ),
        )
        // Lock the link row so a concurrent unlink waits for this invite.
        .for("share", { of: coachStudents });
      if (!student) return { ok: false, reason: "not_student" };
      if (!inRange(start, now)) return { ok: false, reason: "out_of_range" };
      const startIso = new Date(start).toISOString();
      const endIso = new Date(start + SLOT_MINUTES * MINUTE_MS).toISOString();

      await expireStalePending(tx, { coachUserId, studentUserId }, now);
      const [coachBusy, studentBusy] = await Promise.all([
        getBusy(tx, coachUserId, startIso, endIso, now),
        getStudentHolding(tx, studentUserId, startIso, endIso, now),
      ]);
      if (coachBusy.length > 0 || studentBusy.length > 0) {
        return { ok: false, reason: "slot_taken" };
      }

      const [row] = await tx
        .insert(bookings)
        .values({
          coachUserId,
          studentUserId,
          coachName: coach?.displayName || "LINE 使用者",
          studentName: student.displayName || "LINE 使用者",
          during: sql`tstzrange(${startIso}::timestamptz, ${endIso}::timestamptz, '[)')`,
          status: "pending",
          createdBy: "coach",
          expiresAt: new Date(inviteExpiresAt(now, startIso)),
          createdAt: now,
          updatedAt: now,
        })
        .returning(coachBookingColumns);
      if (!row) throw new Error("createCoachInvite: no row returned");
      return {
        ok: true,
        booking: toCoachBooking(row),
        coachName: row.coachName,
      };
    });
  } catch (err) {
    if (isExclusionViolation(err)) return { ok: false, reason: "slot_taken" };
    throw err;
  }
}

export async function listCoachBookings(
  db: Db,
  coachUserId: string,
  now: Date,
): Promise<CoachBookingsResponse> {
  const mine = eq(bookings.coachUserId, coachUserId);
  // holdsSlot is NULL for a pending row with no expires_at; coalesce so
  // `not (...)` does not drop that row from history too.
  const holds = sql`coalesce(${holdsSlot(now)}, false)`;
  const future = sql`lower(${bookings.during}) > ${now.toISOString()}::timestamptz`;
  const [upcoming, history, changes] = await Promise.all([
    db
      .select(coachBookingColumns)
      .from(bookings)
      .where(and(mine, holds, future))
      .orderBy(startMs),
    db
      .select(coachBookingColumns)
      .from(bookings)
      .where(and(mine, sql`not (${holds} and ${future})`))
      .orderBy(desc(startMs))
      .limit(HISTORY_LIMIT),
    listScheduleChanges(db, coachUserId, now),
  ]);
  return {
    upcoming: upcoming.map((r) => toCoachBooking(r, now)),
    history: history.map((r) => toCoachBooking(r, now)),
    changes,
    seenUpTo: now.toISOString(),
  };
}

type ChangeRow = {
  kind: ScheduleChange["kind"];
  studentName: string;
  at: Date | string;
  startsAt: Date | string;
};

/**
 * What happened to the coach's schedule after they last looked, newest first.
 * Every comparison is strictly greater than schedule_seen_at. A pending invite
 * expires lazily, so `expired` is derived from expires_at, not from updated_at.
 */
export async function listScheduleChanges(
  db: Db,
  coachUserId: string,
  now: Date,
): Promise<ScheduleChange[]> {
  const [settings] = await db
    .select({ seen: coachSettings.scheduleSeenAt })
    .from(coachSettings)
    .where(eq(coachSettings.coachUserId, coachUserId));
  if (!settings?.seen) return [];
  const seen = settings.seen.toISOString();
  const nowIso = now.toISOString();
  const result = (await db.execute(sql`
    select kind, student_name as "studentName", at, starts_at as "startsAt"
    from (
      select 'booked' as kind, student_name, created_at as at,
             lower(during) as starts_at
        from bookings
       where coach_user_id = ${coachUserId} and created_by = 'student'
         and created_at > ${seen}::timestamptz
      union all
      select 'accepted', student_name, responded_at, lower(during)
        from bookings
       where coach_user_id = ${coachUserId} and status = 'confirmed'
         and created_by = 'coach' and responded_at > ${seen}::timestamptz
      union all
      select 'declined', student_name, responded_at, lower(during)
        from bookings
       where coach_user_id = ${coachUserId} and status = 'declined'
         and responded_at > ${seen}::timestamptz
      union all
      select 'expired', student_name, expires_at, lower(during)
        from bookings
       where coach_user_id = ${coachUserId}
         and status in ('expired', 'pending')
         and expires_at > ${seen}::timestamptz
         and expires_at <= ${nowIso}::timestamptz
      union all
      select 'student_cancelled', student_name, cancelled_at, lower(during)
        from bookings
       where coach_user_id = ${coachUserId} and status = 'cancelled'
         and cancelled_by = 'student' and cancelled_at > ${seen}::timestamptz
    ) c
    order by at desc, starts_at desc, kind
    limit ${SCHEDULE_CHANGES_LIMIT}`)) as unknown as
    ChangeRow[] | { rows: ChangeRow[] };
  // postgres-js resolves to the rows array; PGlite (tests) to { rows }.
  const rows = Array.isArray(result) ? result : result.rows;
  return rows.map((r) => ({
    kind: r.kind,
    studentName: r.studentName,
    startsAt: new Date(r.startsAt).toISOString(),
    at: new Date(r.at).toISOString(),
  }));
}

/**
 * Moves schedule_seen_at forward to min(seenUpTo, now); never backwards, never
 * into the future. Update only: no settings row means there is nothing to see.
 */
export async function markScheduleSeen(
  db: Db,
  coachUserId: string,
  now: Date,
  seenUpTo: Date = now,
): Promise<void> {
  const seen = new Date(Math.min(seenUpTo.getTime(), now.getTime()));
  await db
    .update(coachSettings)
    .set({
      scheduleSeenAt: sql`greatest(${coachSettings.scheduleSeenAt}, ${seen.toISOString()}::timestamptz)`,
    })
    .where(eq(coachSettings.coachUserId, coachUserId));
}

export type CoachCancelResult =
  | {
      result: "cancelled";
      /** Status before the cancel: pending is a withdraw, confirmed a cancel. */
      prior: "pending" | "confirmed";
      booking: {
        studentUserId: string | null;
        coachName: string;
        studentName: string;
        startsAt: string;
        endsAt: string;
      };
    }
  | { result: "not_found" };

/** Withdraws a pending invite or cancels a confirmed lesson that has not started. */
export function cancelByCoach(
  db: Db,
  coachUserId: string,
  bookingId: string,
  now: Date,
): Promise<CoachCancelResult> {
  return db.transaction(async (tx): Promise<CoachCancelResult> => {
    const target = and(
      eq(bookings.id, bookingId),
      eq(bookings.coachUserId, coachUserId),
      // An expired-but-unswept pending no longer holds the slot; it is not
      // withdrawable.
      sql`coalesce(${holdsSlot(now)}, false)`,
      sql`lower(${bookings.during}) > ${now.toISOString()}::timestamptz`,
    );
    // Lock the row so the status read here is the one the update replaces.
    const [before] = await tx
      .select({ status: bookings.status })
      .from(bookings)
      .where(target)
      .for("update");
    if (!before) return { result: "not_found" };
    const [row] = await tx
      .update(bookings)
      .set({
        status: "cancelled",
        cancelledBy: "coach",
        cancelledAt: now,
        updatedAt: now,
      })
      .where(target)
      .returning({
        studentUserId: bookings.studentUserId,
        coachName: bookings.coachName,
        studentName: bookings.studentName,
        start: startMs,
        end: endMs,
      });
    if (!row) return { result: "not_found" };
    return {
      result: "cancelled",
      prior: before.status === "pending" ? "pending" : "confirmed",
      booking: {
        studentUserId: row.studentUserId,
        coachName: row.coachName,
        studentName: row.studentName,
        startsAt: new Date(row.start).toISOString(),
        endsAt: new Date(row.end).toISOString(),
      },
    };
  });
}
