import { randomInt } from "node:crypto";
import { and, desc, eq, isNull, ne, sql } from "drizzle-orm";
import { bookings, coachSettings, coachStudents, users } from "../db/schema";
import type { Db } from "../users/repo";

export type UserRole = "user" | "coach" | "admin";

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

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** Ends the active link and cancels pending bookings between the pair. */
async function unlinkInTx(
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
  if (!coach) return null;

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
      ),
    );
  return {
    coachUserId: coach.coachUserId,
    coachName: coach.displayName ?? FALLBACK_NAME,
    currentCoachName: current ? (current.displayName ?? FALLBACK_NAME) : null,
    alreadyLinked: current?.coachUserId === coach.coachUserId,
  };
}

export function joinCoach(
  db: Db,
  code: string,
  studentUserId: string,
  replace: boolean,
  now: Date,
): Promise<
  "linked" | "already_linked" | "needs_replace" | "self" | "not_found"
> {
  return db.transaction(async (tx) => {
    const [coach] = await tx
      .select({ coachUserId: users.id })
      .from(coachSettings)
      .innerJoin(users, eq(users.id, coachSettings.coachUserId))
      .where(
        and(
          eq(coachSettings.inviteCode, code.toUpperCase()),
          eq(users.role, "coach"),
          ne(users.status, "deleted"),
        ),
      );
    if (!coach) return "not_found" as const;
    if (coach.coachUserId === studentUserId) return "self" as const;

    const [current] = await tx
      .select({ coachUserId: coachStudents.coachUserId })
      .from(coachStudents)
      .where(
        and(
          eq(coachStudents.studentUserId, studentUserId),
          isNull(coachStudents.unlinkedAt),
        ),
      );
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
}
