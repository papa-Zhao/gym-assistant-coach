import {
  CONSENT_VERSION,
  type CoachBinding,
  type DataShareStatus,
} from "@gac/shared";
import { and, asc, eq, inArray, isNotNull, isNull, ne } from "drizzle-orm";
import { coachStudents, dataShareEvents, users } from "../db/schema";
import type { Db } from "../users/repo";
import { FALLBACK_NAME, type Tx } from "./repo";

/** SQL form of an active grant; every reader of shared data must use this. */
export const activeGrant = and(
  isNull(coachStudents.unlinkedAt),
  isNotNull(coachStudents.dataShareGrantedAt),
  isNull(coachStudents.dataShareRevokedAt),
);

const pair = (coachUserId: string, studentUserId: string) =>
  and(
    eq(coachStudents.coachUserId, coachUserId),
    eq(coachStudents.studentUserId, studentUserId),
  );

async function findLink(db: Db | Tx, studentUserId: string) {
  const [link] = await db
    .select({
      coachUserId: coachStudents.coachUserId,
      coachName: users.displayName,
      bindingVersion: coachStudents.bindingVersion,
      grantedAt: coachStudents.dataShareGrantedAt,
      revokedAt: coachStudents.dataShareRevokedAt,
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
  return link;
}

/**
 * Locks the two users, then the live link, and returns the link's consent
 * state. Users come first because account deletion locks its user row before
 * the link, and inserting an event needs a key-share lock on both users; the
 * other order can deadlock. Ordered by id so two callers agree.
 */
async function lockLink(tx: Tx, coachUserId: string, studentUserId: string) {
  await tx
    .select({ id: users.id })
    .from(users)
    .where(inArray(users.id, [coachUserId, studentUserId]))
    .orderBy(asc(users.id))
    .for("key share");
  const [link] = await tx
    .select({
      bindingVersion: coachStudents.bindingVersion,
      grantedAt: coachStudents.dataShareGrantedAt,
      revokedAt: coachStudents.dataShareRevokedAt,
    })
    .from(coachStudents)
    .where(
      and(pair(coachUserId, studentUserId), isNull(coachStudents.unlinkedAt)),
    )
    .for("update");
  return link;
}

async function writeEvent(
  tx: Tx,
  coachUserId: string,
  studentUserId: string,
  event: "granted" | "revoked",
  now: Date,
): Promise<void> {
  const [coach] = await tx
    .select({ displayName: users.displayName })
    .from(users)
    .where(eq(users.id, coachUserId));
  await tx.insert(dataShareEvents).values({
    coachUserId,
    coachName: coach?.displayName ?? FALLBACK_NAME,
    studentUserId,
    event,
    privacyVersion: CONSENT_VERSION,
    at: now,
  });
}

export async function getDataShare(
  db: Db | Tx,
  studentUserId: string,
): Promise<DataShareStatus> {
  const link = await findLink(db, studentUserId);
  if (!link) return { coach: null, granted: false, grantedAt: null };
  const grantedAt = link.revokedAt ? null : link.grantedAt;
  return {
    coach: {
      name: link.coachName ?? FALLBACK_NAME,
      binding: {
        coachUserId: link.coachUserId,
        bindingVersion: link.bindingVersion,
      },
    },
    granted: grantedAt !== null,
    grantedAt: grantedAt?.toISOString() ?? null,
  };
}

/** The student's own toggle. Null when there is no active coach. */
export async function setDataShare(
  db: Db,
  studentUserId: string,
  granted: boolean,
  now: Date,
  binding: CoachBinding,
): Promise<DataShareStatus | null> {
  return db.transaction(async (tx) => {
    const { coachUserId } = binding;
    // Re-read under lock: a double tap or an unlink may have got there first.
    const link = await lockLink(tx, coachUserId, studentUserId);
    if (!link || link.bindingVersion !== binding.bindingVersion) return null;
    const active = link.grantedAt !== null && link.revokedAt === null;
    if (!granted) {
      await revokeInTx(tx, coachUserId, studentUserId, now);
    } else if (!active) {
      await tx
        .update(coachStudents)
        .set({ dataShareGrantedAt: now, dataShareRevokedAt: null })
        .where(pair(coachUserId, studentUserId));
      await writeEvent(tx, coachUserId, studentUserId, "granted", now);
    }
    return getDataShare(tx, studentUserId);
  });
}

export async function hasActiveGrant(
  db: Db | Tx,
  coachUserId: string,
  studentUserId: string,
): Promise<boolean> {
  const rows = await db
    .select({ studentUserId: coachStudents.studentUserId })
    .from(coachStudents)
    .where(and(pair(coachUserId, studentUserId), activeGrant));
  return rows.length > 0;
}

/** Ends an active grant and records it; does nothing when there is none. */
export async function revokeInTx(
  tx: Tx,
  coachUserId: string,
  studentUserId: string,
  now: Date,
): Promise<void> {
  const link = await lockLink(tx, coachUserId, studentUserId);
  if (!link || link.grantedAt === null || link.revokedAt !== null) return;
  await tx
    .update(coachStudents)
    .set({ dataShareRevokedAt: now })
    .where(pair(coachUserId, studentUserId));
  await writeEvent(tx, coachUserId, studentUserId, "revoked", now);
}
