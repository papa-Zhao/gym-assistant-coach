import { randomInt } from "node:crypto";
import type { UserRole } from "@gac/shared";
import { and, desc, eq, isNull, ne, sql } from "drizzle-orm";
import { bookings, coachSettings, coachStudents, users } from "../db/schema";
import type { Db } from "../users/repo";

export type { UserRole };

const INVITE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const INVITE_LENGTH = 10;
const FALLBACK_NAME = "LINE 使用者";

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
  await getOrCreateCoachSettings(db, coachUserId, now);
  await db
    .update(coachSettings)
    .set({ selfBookingEnabled: enabled, updatedAt: now })
    .where(eq(coachSettings.coachUserId, coachUserId));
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
): Promise<{ userId: string; displayName: string; linkedAt: Date }[]> {
  const rows = await db
    .select({
      userId: users.id,
      displayName: users.displayName,
      linkedAt: coachStudents.linkedAt,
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

/** Ends the active link and cancels pending bookings between the pair. */
export async function unlinkInTx(
  tx: Tx,
  coachUserId: string,
  studentUserId: string,
  now: Date,
): Promise<boolean> {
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
  if (ended.length === 0) return false;
  await tx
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
    );
  return true;
}

export function unlinkStudent(
  db: Db,
  coachUserId: string,
  studentUserId: string,
  now: Date,
): Promise<boolean> {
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
): Promise<JoinResult> {
  try {
    return await db.transaction(async (tx) => {
      const coach = await findCoachByCode(tx, code);
      if (!coach) return "not_found" as const;
      if (coach.coachUserId === studentUserId) return "self" as const;

      const current = await findActiveLink(tx, studentUserId);
      if (current) {
        if (current.coachUserId === coach.coachUserId) {
          return "already_linked" as const;
        }
        if (!replace) return "needs_replace" as const;
        await unlinkInTx(tx, current.coachUserId, studentUserId, now);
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
          set: { linkedAt: now, unlinkedAt: sql`null` },
        });
      return "linked" as const;
    });
  } catch (err) {
    if (!isOneActiveCoachViolation(err)) throw err;
    // A concurrent join won the race; the failed transaction rolled back.
    const coach = await findCoachByCode(db, code);
    const current = await findActiveLink(db, studentUserId);
    return coach && current?.coachUserId === coach.coachUserId
      ? "already_linked"
      : "needs_replace";
  }
}
