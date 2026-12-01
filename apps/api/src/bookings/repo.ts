import {
  BOOKING_WINDOW_DAYS,
  type BookingStatus,
  type MyBookingsResponse,
  type StudentBooking,
  SLOT_MINUTES,
  STUDENT_CANCEL_CUTOFF_HOURS,
  addDays,
  computeSlots,
  taipeiDate,
  taipeiInstant,
} from "@gac/shared";
import { and, desc, eq, lte, or, sql } from "drizzle-orm";
import {
  endMs,
  getBusy,
  getRules,
  getStudentCoach,
  getStudentHolding,
  holdsSlot,
  listExceptions,
  startMs,
} from "../coach/availability-repo";
import { bookings, users } from "../db/schema";
import type { Db } from "../users/repo";

const MINUTE_MS = 60_000;
const EXCLUSION_VIOLATION = "23P01";

export type CreateResult =
  | { ok: true; booking: StudentBooking }
  | { ok: false; reason: "no_coach" | "self_booking_off" | "slot_taken" };

export type CancelResult =
  | {
      result: "cancelled";
      prior: "confirmed";
      booking: {
        coachUserId: string | null;
        coachName: string;
        studentName: string;
        startsAt: string;
        endsAt: string;
      };
    }
  | { result: "not_found" }
  | { result: "too_late" };

const bookingColumns = {
  id: bookings.id,
  coachName: bookings.coachName,
  status: bookings.status,
  createdBy: bookings.createdBy,
  cancelledBy: bookings.cancelledBy,
  expiresAt: bookings.expiresAt,
  start: startMs,
  end: endMs,
};

/**
 * A pending past its expiry (or with no expiry) is reported as expired
 * without writing; the sweep happens on the next booking insert.
 */
export function reportedStatus(
  status: string,
  expiresAt: Date | null,
  now?: Date,
): BookingStatus {
  const stale =
    status === "pending" &&
    now !== undefined &&
    (expiresAt === null || expiresAt.getTime() <= now.getTime());
  return stale ? "expired" : (status as BookingStatus);
}

function toBooking(
  r: {
    id: string;
    coachName: string;
    status: string;
    createdBy: string;
    cancelledBy: string | null;
    expiresAt: Date | null;
    start: number;
    end: number;
  },
  now?: Date,
): StudentBooking {
  const status = reportedStatus(r.status, r.expiresAt, now);
  return {
    id: r.id,
    coachName: r.coachName,
    startsAt: new Date(r.start).toISOString(),
    endsAt: new Date(r.end).toISOString(),
    status,
    createdBy: r.createdBy as StudentBooking["createdBy"],
    cancelledBy: r.cancelledBy as StudentBooking["cancelledBy"],
    expiresAt: r.expiresAt === null ? null : r.expiresAt.toISOString(),
  };
}

/** Drizzle wraps driver errors; the SQLSTATE lives in `cause`. */
export function isExclusionViolation(err: unknown): boolean {
  return (
    (err as { cause?: { code?: string } }).cause?.code === EXCLUSION_VIOLATION
  );
}

export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * Exclusion constraints ignore expires_at, so a pending booking past its
 * expiry still blocks the slot until swept. Mark those expired first.
 */
export async function expireStalePending(
  tx: Tx,
  parties: { coachUserId: string; studentUserId: string },
  now: Date,
): Promise<void> {
  await tx
    .update(bookings)
    .set({ status: "expired", updatedAt: now })
    .where(
      and(
        eq(bookings.status, "pending"),
        lte(bookings.expiresAt, now),
        or(
          eq(bookings.coachUserId, parties.coachUserId),
          eq(bookings.studentUserId, parties.studentUserId),
        ),
      ),
    );
}

/** Inserts a confirmed student booking; an overlap (23P01) is "slot_taken". */
export async function insertStudentBooking(
  db: Db,
  values: {
    coachUserId: string;
    studentUserId: string;
    coachName: string;
    studentName: string;
    startsAt: string;
  },
  now: Date,
): Promise<StudentBooking | "slot_taken"> {
  const start = Date.parse(values.startsAt);
  const startIso = new Date(start).toISOString();
  const endIso = new Date(start + SLOT_MINUTES * MINUTE_MS).toISOString();
  try {
    const row = await db.transaction(async (tx) => {
      await expireStalePending(tx, values, now);
      const [inserted] = await tx
        .insert(bookings)
        .values({
          coachUserId: values.coachUserId,
          studentUserId: values.studentUserId,
          coachName: values.coachName,
          studentName: values.studentName,
          during: sql`tstzrange(${startIso}::timestamptz, ${endIso}::timestamptz, '[)')`,
          status: "confirmed",
          createdBy: "student",
          expiresAt: null,
          createdAt: now,
          updatedAt: now,
        })
        .returning(bookingColumns);
      return inserted;
    });
    if (!row) throw new Error("insertStudentBooking: no row returned");
    return toBooking(row);
  } catch (err) {
    if (isExclusionViolation(err)) return "slot_taken";
    throw err;
  }
}

export async function createStudentBooking(
  db: Db,
  studentUserId: string,
  startsAt: string,
  now: Date,
): Promise<CreateResult> {
  const coach = await getStudentCoach(db, studentUserId);
  if (!coach) return { ok: false, reason: "no_coach" };
  if (!coach.selfBookingEnabled) {
    return { ok: false, reason: "self_booking_off" };
  }
  const start = Date.parse(startsAt);
  if (Number.isNaN(start)) return { ok: false, reason: "slot_taken" };

  // Re-check the slot server-side against the coach's own rules and both
  // parties' existing lessons on that Taipei day.
  const date = taipeiDate(new Date(start));
  // computeSlots does not cap the window; the caller does.
  if (date > addDays(taipeiDate(now), BOOKING_WINDOW_DAYS - 1)) {
    return { ok: false, reason: "slot_taken" };
  }
  const fromIso = new Date(taipeiInstant(date, "00:00")).toISOString();
  const toIso = new Date(taipeiInstant(date, "24:00")).toISOString();
  const [rules, exceptions, coachBusy, studentBusy] = await Promise.all([
    getRules(db, coach.coachUserId),
    listExceptions(db, coach.coachUserId, date),
    getBusy(db, coach.coachUserId, fromIso, toIso, now),
    getStudentHolding(db, studentUserId, fromIso, toIso, now),
  ]);
  const slots = computeSlots({
    rules,
    exceptions,
    busy: [...coachBusy, ...studentBusy],
    from: date,
    to: date,
    now,
  });
  if (!slots.some((s) => Date.parse(s) === start)) {
    return { ok: false, reason: "slot_taken" };
  }

  const [student] = await db
    .select({ displayName: users.displayName })
    .from(users)
    .where(eq(users.id, studentUserId));
  const result = await insertStudentBooking(
    db,
    {
      coachUserId: coach.coachUserId,
      studentUserId,
      coachName: coach.coachName || "LINE 使用者",
      studentName: student?.displayName || "LINE 使用者",
      startsAt: new Date(start).toISOString(),
    },
    now,
  );
  if (result === "slot_taken") return { ok: false, reason: "slot_taken" };
  return { ok: true, booking: result };
}

const HISTORY_LIMIT = 20;

export async function listStudentBookings(
  db: Db,
  studentUserId: string,
  now: Date,
): Promise<MyBookingsResponse> {
  const mine = eq(bookings.studentUserId, studentUserId);
  // holdsSlot is NULL for a pending row with no expires_at; coalesce so
  // `not (...)` does not drop that row from history too.
  const holds = sql`coalesce(${holdsSlot(now)}, false)`;
  const future = sql`lower(${bookings.during}) > ${now.toISOString()}::timestamptz`;
  const [upcoming, history] = await Promise.all([
    db
      .select(bookingColumns)
      .from(bookings)
      .where(and(mine, holds, future))
      .orderBy(startMs),
    db
      .select(bookingColumns)
      .from(bookings)
      .where(and(mine, sql`not (${holds} and ${future})`))
      .orderBy(desc(startMs))
      .limit(HISTORY_LIMIT),
  ]);
  return {
    upcoming: upcoming.map((r) => toBooking(r, now)),
    history: history.map((r) => toBooking(r, now)),
  };
}

export async function getStudentBooking(
  db: Db,
  studentUserId: string,
  bookingId: string,
  now: Date,
): Promise<StudentBooking | null> {
  const [row] = await db
    .select(bookingColumns)
    .from(bookings)
    .where(
      and(
        eq(bookings.id, bookingId),
        eq(bookings.studentUserId, studentUserId),
      ),
    );
  return row ? toBooking(row, now) : null;
}

export async function cancelStudentBooking(
  db: Db,
  studentUserId: string,
  bookingId: string,
  now: Date,
): Promise<CancelResult> {
  const [row] = await db
    .select({ start: startMs })
    .from(bookings)
    .where(
      and(
        eq(bookings.id, bookingId),
        eq(bookings.studentUserId, studentUserId),
        eq(bookings.status, "confirmed"),
      ),
    );
  if (!row) return { result: "not_found" };
  if (row.start - now.getTime() < STUDENT_CANCEL_CUTOFF_HOURS * 3_600_000) {
    return { result: "too_late" };
  }
  const updated = await db
    .update(bookings)
    .set({
      status: "cancelled",
      cancelledBy: "student",
      cancelledAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(bookings.id, bookingId),
        eq(bookings.studentUserId, studentUserId),
        eq(bookings.status, "confirmed"),
      ),
    )
    .returning({
      coachUserId: bookings.coachUserId,
      coachName: bookings.coachName,
      studentName: bookings.studentName,
      start: startMs,
      end: endMs,
    });
  const [done] = updated;
  if (!done) return { result: "not_found" };
  return {
    result: "cancelled",
    prior: "confirmed",
    booking: {
      coachUserId: done.coachUserId,
      coachName: done.coachName,
      studentName: done.studentName,
      startsAt: new Date(done.start).toISOString(),
      endsAt: new Date(done.end).toISOString(),
    },
  };
}

export type RespondResult =
  "confirmed" | "declined" | "not_found" | "invite_expired";

/** Student accepts or declines their own live pending invite. */
export function respondToInvite(
  db: Db,
  studentUserId: string,
  bookingId: string,
  answer: "accept" | "decline",
  now: Date,
): Promise<RespondResult> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ expiresAt: bookings.expiresAt })
      .from(bookings)
      .where(
        and(
          eq(bookings.id, bookingId),
          eq(bookings.studentUserId, studentUserId),
          eq(bookings.status, "pending"),
        ),
      )
      .for("update");
    if (!row) return "not_found";
    if (row.expiresAt === null || row.expiresAt.getTime() <= now.getTime()) {
      await tx
        .update(bookings)
        .set({ status: "expired", updatedAt: now })
        .where(eq(bookings.id, bookingId));
      return "invite_expired";
    }
    const status = answer === "accept" ? "confirmed" : "declined";
    await tx
      .update(bookings)
      .set({ status, respondedAt: now, updatedAt: now })
      .where(eq(bookings.id, bookingId));
    return status;
  });
}
