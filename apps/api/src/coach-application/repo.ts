import type {
  AdminCoachApplication,
  CoachApplicationInput,
  CoachApplicationResponse,
} from "@gac/shared";
import { and, asc, eq, ne, sql } from "drizzle-orm";
import { coachProfiles, users } from "../db/schema";
import type { Db } from "../users/repo";

const FALLBACK_NAME = "LINE 使用者";

/**
 * The user's own application. A coach is always `approved` (hand-set coaches
 * have no row); an approved row whose user is no longer a coach reads as
 * `none`, so they may apply again.
 */
export async function getApplication(
  db: Db,
  userId: string,
): Promise<CoachApplicationResponse> {
  const [row] = await db
    .select({
      role: users.role,
      status: coachProfiles.status,
      fullName: coachProfiles.fullName,
      gym: coachProfiles.gym,
      intro: coachProfiles.intro,
      rejectReason: coachProfiles.rejectReason,
    })
    .from(users)
    .leftJoin(coachProfiles, eq(coachProfiles.userId, users.id))
    .where(eq(users.id, userId));
  const application =
    row?.status != null && row.fullName !== null
      ? { fullName: row.fullName, gym: row.gym ?? "", intro: row.intro ?? "" }
      : null;
  if (row?.role === "coach")
    return { status: "approved", application, rejectReason: null };
  if (!row?.status || row.status === "approved")
    return { status: "none", application: null, rejectReason: null };
  return {
    status: row.status as "pending" | "rejected",
    application,
    rejectReason: row.status === "rejected" ? row.rejectReason : null,
  };
}

/**
 * Sends or resends an application. False when the user is already a coach or
 * an application is pending (the caller answers 409).
 */
export async function submitApplication(
  db: Db,
  userId: string,
  input: CoachApplicationInput,
  now: Date,
): Promise<boolean> {
  const [user] = await db
    .select({ role: users.role })
    .from(users)
    .where(eq(users.id, userId));
  if (!user || user.role === "coach") return false;
  const fields = {
    status: "pending",
    fullName: input.fullName,
    gym: input.gym,
    intro: input.intro,
    rejectReason: null,
    submittedAt: now,
    reviewedAt: null,
    reviewedBy: null,
  };
  const written = await db
    .insert(coachProfiles)
    .values({ userId, ...fields })
    .onConflictDoUpdate({
      target: coachProfiles.userId,
      set: fields,
      setWhere: ne(coachProfiles.status, "pending"),
    })
    .returning({ userId: coachProfiles.userId });
  return written.length > 0;
}

/** Pending applications of live accounts, oldest first. */
export async function listPending(db: Db): Promise<AdminCoachApplication[]> {
  const rows = await db
    .select({
      userId: coachProfiles.userId,
      displayName: users.displayName,
      fullName: coachProfiles.fullName,
      gym: coachProfiles.gym,
      intro: coachProfiles.intro,
      submittedAt: coachProfiles.submittedAt,
    })
    .from(coachProfiles)
    .innerJoin(users, eq(users.id, coachProfiles.userId))
    .where(
      and(eq(coachProfiles.status, "pending"), ne(users.status, "deleted")),
    )
    .orderBy(asc(coachProfiles.submittedAt));
  return rows.map((r) => ({
    ...r,
    displayName: r.displayName ?? FALLBACK_NAME,
    submittedAt: r.submittedAt.toISOString(),
  }));
}

/**
 * Approves or rejects the pending application submitted at `submittedAt`.
 * Approval makes the user a coach in the same transaction. False when there
 * is no such pending application or the account is deleted (409).
 */
export function reviewApplication(
  db: Db,
  args: {
    userId: string;
    reviewerId: string;
    submittedAt: Date;
    decision: "approved" | "rejected";
    reason: string | null;
    now: Date;
  },
): Promise<boolean> {
  const { userId, reviewerId, submittedAt, decision, reason, now } = args;
  return db.transaction(async (tx) => {
    const updated = await tx
      .update(coachProfiles)
      .set({
        status: decision,
        rejectReason: decision === "rejected" ? reason : null,
        reviewedAt: now,
        reviewedBy: reviewerId,
      })
      .where(
        and(
          eq(coachProfiles.userId, userId),
          eq(coachProfiles.status, "pending"),
          eq(coachProfiles.submittedAt, submittedAt),
          sql`exists (select 1 from ${users} where ${users.id} = ${coachProfiles.userId} and ${users.status} <> 'deleted')`,
        ),
      )
      .returning({ userId: coachProfiles.userId });
    if (updated.length === 0) return false;
    if (decision === "approved") {
      await tx.update(users).set({ role: "coach" }).where(eq(users.id, userId));
    }
    return true;
  });
}

export async function isAdmin(db: Db, userId: string): Promise<boolean> {
  const [row] = await db
    .select({ isAdmin: users.isAdmin })
    .from(users)
    .where(eq(users.id, userId));
  return row?.isAdmin ?? false;
}
