import { randomInt } from "node:crypto";
import type { UserRole } from "@gac/shared";
import { and, desc, eq, isNull, ne, sql } from "drizzle-orm";
import { bookings, coachSettings, coachStudents, users } from "../db/schema";
import type { Db } from "../users/repo";
import { FALLBACK_NAME, endMs, startMs } from "./availability-repo";
import { activeGrant, revokeInTx } from "./data-share-repo";

export type { UserRole };
export { FALLBACK_NAME };

const INVITE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const INVITE_LENGTH = 10;

/** 10 chars from an alphabet without look-alikes (0/O, 1/I/L). */
export function newInviteCode(): string {
  let code = "";
  for (let i = 0; i < INVITE_LENGTH; i++) {
    code += INVITE_ALPHABET[randomInt(INVITE_ALPHABET.length)];
  }
  return code;
}

export async function getUserRole(
  db: Db,
  userId: string,
): Promise<UserRole | null> {
  const [row] = await db
    .select({ role: users.role })
    .from(users)
    .where(eq(users.id, userId));
  return (row?.role as UserRole | undefined) ?? null;
}

export async function getOrCreateCoachSettings(
  db: Db,
  coachUserId: string,
  now: Date,
): Promise<{ selfBookingEnabled: boolean; inviteCode: string }> {
  await db
    .insert(coachSettings)
    .values({ coachUserId, inviteCode: newInviteCode(), updatedAt: now })
    .onConflictDoNothing();
  const [row] = await db
    .select({
      selfBookingEnabled: coachSettings.selfBookingEnabled,
      inviteCode: coachSettings.inviteCode,
    })
    .from(coachSettings)
    .where(eq(coachSettings.coachUserId, coachUserId));
  if (!row) throw new Error("getOrCreateCoachSettings: no row after insert");
  return row;
}

export async function setSelfBooking(
  db: Db,
  coachUserId: string,
  enabled: boolean,
  now: Date,
): Promise<void> {
  await db.transaction(async (tx) => {
    // The account exists even before the first settings row. Bookings hold its shared lock.
    await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, coachUserId))
      .for("update");
    await tx
      .insert(coachSettings)
      .values({
        coachUserId,
        inviteCode: newInviteCode(),
        selfBookingEnabled: enabled,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: coachSettings.coachUserId,
        set: { selfBookingEnabled: enabled, updatedAt: now },
      });
  });
}

export async function rotateInviteCode(
  db: Db,
  coachUserId: string,
  now: Date,
): Promise<string> {
  await getOrCreateCoachSettings(db, coachUserId, now);
  const inviteCode = newInviteCode();
  await db
    .update(coachSettings)
    .set({ inviteCode, updatedAt: now })
    .where(eq(coachSettings.coachUserId, coachUserId));
  return inviteCode;
}

export async function listStudents(
  db: Db,
  coachUserId: string,
): Promise<
  { userId: string; displayName: string; linkedAt: Date; dataShared: boolean }[]
> {
  const rows = await db
    .select({
      userId: users.id,
      displayName: users.displayName,
      linkedAt: coachStudents.linkedAt,
      dataShared: sql<boolean>`coalesce(${activeGrant}, false)`,
    })
    .from(coachStudents)
    .innerJoin(users, eq(users.id, coachStudents.studentUserId))
    .where(
      and(
        eq(coachStudents.coachUserId, coachUserId),
        isNull(coachStudents.unlinkedAt),
        ne(users.status, "deleted"),
      ),
    )
    .orderBy(desc(coachStudents.linkedAt));
  return rows.map((r) => ({
    ...r,
    displayName: r.displayName ?? FALLBACK_NAME,
  }));
}

export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** A booking a state change cancelled; what the push needs to describe it. */
export interface CancelledBooking {
  studentUserId: string;
  coachUserId: string;
  coachName: string;
  studentName: string;
  startsAt: string;
  endsAt: string;
  /** The status the booking had before it was cancelled. */
  prior: "pending" | "confirmed";
}

export interface CancelledRow {
  studentUserId: string | null;
  coachUserId: string | null;
  coachName: string;
  studentName: string;
  start: number;
  end: number;
}

/** Rows with both sides still present; a booking whose user is gone has no one to tell. */
export function toCancelled(
  rows: CancelledRow[],
  prior: CancelledBooking["prior"],
): CancelledBooking[] {
  return rows.flatMap((r) =>
    r.studentUserId && r.coachUserId
      ? [
          {
            studentUserId: r.studentUserId,
            coachUserId: r.coachUserId,
            coachName: r.coachName,
            studentName: r.studentName,
            startsAt: new Date(r.start).toISOString(),
            endsAt: new Date(r.end).toISOString(),
            prior,
          },
        ]
      : [],
  );
}

/**
 * Ends the active link, revoking any data share, and cancels pending bookings
 * between the pair. Returns null when there was no active link, else the
 * withdrawn invites that were still live; stale pendings are cancelled too but
 * not listed (no push).
 */
export async function unlinkInTx(
  tx: Tx,
  coachUserId: string,
  studentUserId: string,
  now: Date,
): Promise<CancelledBooking[] | null> {
  // Before the link ends: only a live link can hold an active grant.
  await revokeInTx(tx, coachUserId, studentUserId, now);
  const ended = await tx
    .update(coachStudents)
    .set({ unlinkedAt: now })
    .where(
      and(
        eq(coachStudents.coachUserId, coachUserId),
        eq(coachStudents.studentUserId, studentUserId),
        isNull(coachStudents.unlinkedAt),
      ),
    )
    .returning({ studentUserId: coachStudents.studentUserId });
  if (ended.length === 0) return null;
  const cancelled = await tx
    .update(bookings)
    .set({
      status: "cancelled",
      cancelledBy: "coach",
      cancelledAt: now,
      updatedAt: now,
    })
    .where(
      and(
        eq(bookings.coachUserId, coachUserId),
        eq(bookings.studentUserId, studentUserId),
        eq(bookings.status, "pending"),
      ),
    )
    .returning({
      studentUserId: bookings.studentUserId,
      coachUserId: bookings.coachUserId,
      coachName: bookings.coachName,
      studentName: bookings.studentName,
      start: startMs,
      end: endMs,
      // Same "live" rule as holdsSlot: a pending with no expiry is not live.
      live: sql<boolean>`coalesce(${bookings.expiresAt} > ${now.toISOString()}::timestamptz, false)`,
    });
  return toCancelled(
    cancelled.filter((r) => r.live),
    "pending",
  );
}

export function unlinkStudent(
  db: Db,
  coachUserId: string,
  studentUserId: string,
  now: Date,
): Promise<CancelledBooking[] | null> {
  return db.transaction((tx) =>
    unlinkInTx(tx, coachUserId, studentUserId, now),
  );
}

type DbOrTx = Db | Tx;

/** The coach an invite code points at, if still a live coach. */
async function findCoachByCode(
  db: DbOrTx,
  code: string,
): Promise<{ coachUserId: string; displayName: string | null } | undefined> {
  const [coach] = await db
    .select({ coachUserId: users.id, displayName: users.displayName })
    .from(coachSettings)
    .innerJoin(users, eq(users.id, coachSettings.coachUserId))
    .where(
      and(
        eq(coachSettings.inviteCode, code.toUpperCase()),
        eq(users.role, "coach"),
        ne(users.status, "deleted"),
      ),
    );
  return coach;
}

async function findActiveLink(db: DbOrTx, studentUserId: string) {
  const [current] = await db
    .select({
      coachUserId: coachStudents.coachUserId,
      displayName: users.displayName,
    })
    .from(coachStudents)
    .innerJoin(users, eq(users.id, coachStudents.coachUserId))
    .where(
      and(
        eq(coachStudents.studentUserId, studentUserId),
        isNull(coachStudents.unlinkedAt),
        ne(users.status, "deleted"),
      ),
    );
  return current;
}

export async function findInvite(
  db: Db,
  code: string,
  studentUserId: string,
): Promise<{
  coachUserId: string;
  coachName: string;
  currentCoachName: string | null;
  alreadyLinked: boolean;
} | null> {
  const coach = await findCoachByCode(db, code);
  if (!coach) return null;
  const current = await findActiveLink(db, studentUserId);
  return {
    coachUserId: coach.coachUserId,
    coachName: coach.displayName ?? FALLBACK_NAME,
    currentCoachName: current ? (current.displayName ?? FALLBACK_NAME) : null,
    alreadyLinked: current?.coachUserId === coach.coachUserId,
  };
}

export type JoinResult =
  "linked" | "already_linked" | "needs_replace" | "self" | "not_found";

const ONE_ACTIVE_COACH = "coach_students_one_active_coach";

/** Drizzle wraps driver errors; code and constraint live in `cause`. */
function isOneActiveCoachViolation(err: unknown): boolean {
  const e = err as {
    message?: string;
    cause?: { code?: string; message?: string };
  };
  return (
    e.cause?.code === "23505" &&
    `${e.message ?? ""} ${e.cause.message ?? ""}`.includes(ONE_ACTIVE_COACH)
  );
}

export async function joinCoach(
  db: Db,
  code: string,
  studentUserId: string,
  replace: boolean,
  now: Date,
): Promise<{ result: JoinResult; withdrawn: CancelledBooking[] }> {
  const plain = (result: JoinResult) => ({ result, withdrawn: [] });
  try {
    return await db.transaction(async (tx) => {
      const coach = await findCoachByCode(tx, code);
      if (!coach) return plain("not_found");
      if (coach.coachUserId === studentUserId) return plain("self");

      const current = await findActiveLink(tx, studentUserId);
      let withdrawn: CancelledBooking[] = [];
      if (current) {
        if (current.coachUserId === coach.coachUserId) {
          return plain("already_linked");
        }
        if (!replace) return plain("needs_replace");
        withdrawn =
          (await unlinkInTx(tx, current.coachUserId, studentUserId, now)) ?? [];
      }

      // A past link with the same coach is revived (the pair is the primary key).
      await tx
        .insert(coachStudents)
        .values({
          coachUserId: coach.coachUserId,
          studentUserId,
          linkedAt: now,
        })
        .onConflictDoUpdate({
          target: [coachStudents.coachUserId, coachStudents.studentUserId],
          // Consent never carries over: the student must grant it again.
          set: {
            bindingVersion: sql`gen_random_uuid()`,
            linkedAt: now,
            unlinkedAt: sql`null`,
            dataShareGrantedAt: sql`null`,
            dataShareRevokedAt: sql`null`,
          },
        });
      return { result: "linked" as const, withdrawn };
    });
  } catch (err) {
    if (!isOneActiveCoachViolation(err)) throw err;
    // A concurrent join won the race; the failed transaction rolled back.
    const coach = await findCoachByCode(db, code);
    const current = await findActiveLink(db, studentUserId);
    return plain(
      coach && current?.coachUserId === coach.coachUserId
        ? "already_linked"
        : "needs_replace",
    );
  }
}
