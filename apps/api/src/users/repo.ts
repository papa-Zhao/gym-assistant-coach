import {
  CONSENT_DOCS,
  CONSENT_VERSION,
  taipeiDate,
  type SyncUserResponse,
  type UserRole,
} from "@gac/shared";
import { and, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { toCancelled, unlinkInTx, type CancelledBooking } from "../coach/repo";
import { endMs, startMs } from "../coach/availability-repo";
import { quotaIdentity } from "../ai/usage";
import {
  aiQuotaDaily,
  aiUsageDaily,
  bookings,
  coachStudents,
  consents,
  users,
} from "../db/schema";

export type Db = PgDatabase<PgQueryResultHKT>;

export async function syncUser(
  db: Db,
  lineUserId: string,
  displayName: string | null,
): Promise<SyncUserResponse> {
  const [row] = await db
    .insert(users)
    .values({ lineUserId, displayName, status: "active" })
    .onConflictDoUpdate({
      target: users.lineUserId,
      set: {
        status: "active",
        displayName: sql`coalesce(excluded.display_name, ${users.displayName})`,
      },
    })
    .returning({ id: users.id });
  if (!row) throw new Error("syncUser: upsert returned no row");
  return { userId: row.id, consented: await hasCurrentConsent(db, row.id) };
}

/**
 * Records consent given in LIFF. Unlike `syncUser` this never touches an
 * existing row's status: accepting the terms in LIFF is not following the bot,
 * so an `unfollowed` user stays `unfollowed`. A user the api has never seen
 * (opened an invite link before adding the bot) is created as `active`.
 */
export async function consentFromLiff(
  db: Db,
  lineUserId: string,
  displayName: string | null,
): Promise<string> {
  return db.transaction(async (tx) => {
    await tx
      .insert(users)
      .values({ lineUserId, displayName, status: "active" })
      .onConflictDoNothing({ target: users.lineUserId });
    await recordConsent(tx, lineUserId, CONSENT_VERSION);
    const user = await findByLineUserId(tx, lineUserId);
    if (!user) throw new Error("consentFromLiff: user missing after insert");
    return user.id;
  });
}

export async function recordConsent(
  db: Db,
  lineUserId: string,
  version: string,
): Promise<void> {
  const user = await findByLineUserId(db, lineUserId);
  if (!user) throw new Error("recordConsent: unknown user");
  await db
    .insert(consents)
    .values(CONSENT_DOCS.map((doc) => ({ userId: user.id, doc, version })))
    .onConflictDoNothing();
}

export async function markUnfollowed(
  db: Db,
  lineUserId: string,
): Promise<void> {
  await db
    .update(users)
    .set({ status: "unfollowed" })
    .where(eq(users.lineUserId, lineUserId));
}

/**
 * Marks the account deleted and frees its LINE id; idempotent. Returns the
 * live invites and confirmed lessons it cancelled, so the caller can tell the
 * other side after commit. A repeat call cancels nothing and returns [].
 */
export async function requestAccountDeletion(
  db: Db,
  userId: string,
  now: Date,
  secret: Uint8Array,
): Promise<CancelledBooking[]> {
  return db.transaction(async (tx) => {
    const cancelled: CancelledBooking[] = [];
    const [user] = await tx
      .select({ lineUserId: users.lineUserId })
      .from(users)
      .where(and(eq(users.id, userId), ne(users.status, "deleted")))
      .for("update");
    if (!user) return [];
    const day = taipeiDate(now);
    const identity = quotaIdentity(secret, user.lineUserId, day);
    // Preserve today's pre-migration usage before the LINE id is detached.
    await tx
      .insert(aiQuotaDaily)
      .select(
        tx
          .select({
            day: aiUsageDaily.day,
            identity: sql<string>`${identity}::text`.as("identity"),
            kind: aiUsageDaily.kind,
            count: aiUsageDaily.count,
          })
          .from(aiUsageDaily)
          .where(
            and(eq(aiUsageDaily.userId, userId), eq(aiUsageDaily.day, day)),
          ),
      )
      .onConflictDoNothing();
    // Rewriting the LINE id detaches the account at once: a later message from
    // the same LINE user creates a fresh account instead of reviving this one.
    await tx
      .update(users)
      .set({
        status: "deleted",
        deletedAt: now,
        lineUserId: sql`'deleted:' || ${users.id}`,
      })
      .where(and(eq(users.id, userId), ne(users.status, "deleted")));
    // Links end with the account; pending bookings go with them. Future
    // confirmed bookings are cancelled here too, by the deleted user's side;
    // past or started ones are left alone.
    const links = await tx
      .select({
        coachUserId: coachStudents.coachUserId,
        studentUserId: coachStudents.studentUserId,
      })
      .from(coachStudents)
      .where(
        and(
          isNull(coachStudents.unlinkedAt),
          or(
            eq(coachStudents.coachUserId, userId),
            eq(coachStudents.studentUserId, userId),
          ),
        ),
      );
    for (const l of links) {
      cancelled.push(
        ...((await unlinkInTx(tx, l.coachUserId, l.studentUserId, now)) ?? []),
      );
    }
    for (const [side, cancelledBy] of [
      [bookings.studentUserId, "student"],
      [bookings.coachUserId, "coach"],
    ] as const) {
      const rows = await tx
        .update(bookings)
        .set({
          status: "cancelled",
          cancelledBy,
          cancelledAt: now,
          updatedAt: now,
        })
        .where(
          and(
            eq(side, userId),
            eq(bookings.status, "confirmed"),
            sql`lower(${bookings.during}) > ${now.toISOString()}::timestamptz`,
          ),
        )
        .returning({
          studentUserId: bookings.studentUserId,
          coachUserId: bookings.coachUserId,
          coachName: bookings.coachName,
          studentName: bookings.studentName,
          start: startMs,
          end: endMs,
        });
      cancelled.push(...toCancelled(rows, "confirmed"));
    }
    return cancelled;
  });
}

export async function findByLineUserId(
  db: Db,
  lineUserId: string,
): Promise<{ id: string; displayName: string | null; status: string } | null> {
  const [row] = await db
    .select({
      id: users.id,
      displayName: users.displayName,
      status: users.status,
    })
    .from(users)
    .where(eq(users.lineUserId, lineUserId));
  return row ?? null;
}

export async function hasCurrentConsent(
  db: Db,
  userId: string,
): Promise<boolean> {
  const rows = await db
    .select({ doc: consents.doc })
    .from(consents)
    .where(
      and(
        eq(consents.userId, userId),
        eq(consents.version, CONSENT_VERSION),
        inArray(consents.doc, [...CONSENT_DOCS]),
      ),
    );
  return new Set(rows.map((r) => r.doc)).size === CONSENT_DOCS.length;
}

export async function updateDisplayName(
  db: Db,
  userId: string,
  name: string,
): Promise<void> {
  await db.update(users).set({ displayName: name }).where(eq(users.id, userId));
}

export async function findById(
  db: Db,
  userId: string,
): Promise<{
  id: string;
  displayName: string | null;
  role: UserRole;
  isAdmin: boolean;
} | null> {
  const [row] = await db
    .select({
      id: users.id,
      displayName: users.displayName,
      role: users.role,
      isAdmin: users.isAdmin,
    })
    .from(users)
    .where(eq(users.id, userId));
  return row ? { ...row, role: row.role as UserRole } : null;
}

/** The LINE user id for an internal user id, or null. */
export async function findLineUserId(
  db: Db,
  userId: string,
): Promise<string | null> {
  const [row] = await db
    .select({ lineUserId: users.lineUserId })
    .from(users)
    .where(eq(users.id, userId));
  return row?.lineUserId ?? null;
}
