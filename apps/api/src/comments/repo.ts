import {
  COMMENT_LIMITS,
  MEAL_TYPE_LABELS,
  type CoachBinding,
  type Comment,
  type CommentTarget,
  type CommentThread,
  type MealType,
  type StudentCommentsInbox,
  type StudentNotesResponse,
  type ThreadSummaries,
} from "@gac/shared";
import {
  and,
  count,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  max,
  ne,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { activeGrant } from "../coach/data-share-repo";
import { FALLBACK_NAME, type Tx } from "../coach/repo";
import { studentAccess, type StudentAccess } from "../coach/student-data-repo";
import {
  coachComments,
  coachStudents,
  meals,
  users,
  workoutSessions,
  workoutTemplates,
} from "../db/schema";
import type { Db } from "../users/repo";

export type Viewer =
  | { role: "coach"; coachUserId: string; studentUserId: string }
  | { role: "student"; studentUserId: string };

type Author = Comment["author"];
type Kind = CommentTarget["kind"];
type Denied = "not_found" | "not_allowed";

const isNotes = and(
  isNull(coachComments.mealId),
  isNull(coachComments.sessionId),
)!;

function targetFilter(target: CommentTarget): SQL {
  switch (target.kind) {
    case "meal":
      return eq(coachComments.mealId, target.id);
    case "session":
      return eq(coachComments.sessionId, target.id);
    case "notes":
      return isNotes;
  }
}

function targetColumns(target: CommentTarget) {
  return {
    mealId: target.kind === "meal" ? target.id : null,
    sessionId: target.kind === "session" ? target.id : null,
  };
}

/** Records take an active grant; the notes only a live link. */
function allows(access: StudentAccess, kind: Kind): boolean {
  return kind === "notes" ? access !== "none" : access === "granted";
}

/** The coach-side answer for an access level; null when allowed. */
function coachDenied(access: StudentAccess, kind: Kind): Denied | null {
  if (access === "none") return "not_found";
  return allows(access, kind) ? null : "not_allowed";
}

/**
 * A record target exists only as the student's confirmed meal or finished
 * session. `lock` holds the row so a delete cannot slip in before the insert.
 */
async function targetExists(
  db: Db | Tx,
  studentUserId: string,
  target: CommentTarget,
  opts: { lock?: boolean } = {},
): Promise<boolean> {
  if (target.kind === "notes") return true;
  const query =
    target.kind === "meal"
      ? db
          .select({ id: meals.id })
          .from(meals)
          .where(
            and(
              eq(meals.id, target.id),
              eq(meals.userId, studentUserId),
              eq(meals.status, "confirmed"),
            ),
          )
      : db
          .select({ id: workoutSessions.id })
          .from(workoutSessions)
          .where(
            and(
              eq(workoutSessions.id, target.id),
              eq(workoutSessions.userId, studentUserId),
              isNotNull(workoutSessions.endedAt),
            ),
          );
  const rows = await (opts.lock ? query.for("key share") : query);
  return rows.length > 0;
}

/**
 * The student's current coach when the student may write to a thread of this
 * kind now, else null. Writes match and lock the displayed binding.
 */
async function replyCoach(
  db: Db | Tx,
  studentUserId: string,
  kind: Kind,
  expected?: CoachBinding,
) {
  const student = alias(users, "student");
  const query = db
    .select({
      coachUserId: coachStudents.coachUserId,
      bindingVersion: coachStudents.bindingVersion,
      name: users.displayName,
    })
    .from(coachStudents)
    .innerJoin(users, eq(users.id, coachStudents.coachUserId))
    .innerJoin(student, eq(student.id, coachStudents.studentUserId))
    .where(
      and(
        eq(coachStudents.studentUserId, studentUserId),
        isNull(coachStudents.unlinkedAt),
        eq(users.role, "coach"),
        ne(users.status, "deleted"),
        ne(student.status, "deleted"),
        kind === "notes" ? undefined : activeGrant,
        expected && eq(coachStudents.coachUserId, expected.coachUserId),
        expected && eq(coachStudents.bindingVersion, expected.bindingVersion),
      ),
    );
  const [row] = await (expected
    ? query.for("update", { of: coachStudents })
    : query);
  if (!row) return null;
  const { coachUserId, bindingVersion } = row;
  return {
    coachUserId,
    coachName: row.name ?? FALLBACK_NAME,
    binding: { coachUserId, bindingVersion },
  };
}

const commentColumns = {
  id: coachComments.id,
  author: coachComments.author,
  coachName: coachComments.coachName,
  body: coachComments.body,
  createdAt: coachComments.createdAt,
};
type CommentRow = {
  id: string;
  author: string;
  coachName: string;
  body: string;
  createdAt: Date;
};

function toComment(row: CommentRow, viewer: Viewer): Comment {
  return {
    id: row.id,
    author: row.author as Author,
    coachName: row.coachName,
    body: row.body,
    createdAt: row.createdAt.toISOString(),
    mine: row.author === viewer.role,
  };
}

/**
 * Newest first by time, then by id, so equal timestamps (two comments in the
 * same instant) always sort the same way, as the SQL `(created_at, id)` does.
 */
function newestFirst(
  a: { createdAt: Date; id: string },
  b: { createdAt: Date; id: string },
): number {
  const byTime = b.createdAt.getTime() - a.createdAt.getTime();
  if (byTime !== 0) return byTime;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

/** The newest `threadMax` comments, oldest first. */
async function loadThread(
  db: Db,
  where: SQL,
  viewer: Viewer,
): Promise<Comment[]> {
  const rows = await db
    .select(commentColumns)
    .from(coachComments)
    .where(where)
    .orderBy(desc(coachComments.createdAt), desc(coachComments.id))
    .limit(COMMENT_LIMITS.threadMax);
  return rows.reverse().map((r) => toComment(r, viewer));
}

/** Marks what `author` wrote in `where` as read by the other side. */
async function markRead(
  db: Db,
  where: SQL,
  author: Author,
  now: Date,
): Promise<void> {
  await db
    .update(coachComments)
    .set({ readAt: now })
    .where(
      and(
        where,
        eq(coachComments.author, author),
        isNull(coachComments.readAt),
      ),
    );
}

const ofStudent = (studentUserId: string) =>
  eq(coachComments.studentUserId, studentUserId);
const ofPair = (coachUserId: string, studentUserId: string) =>
  and(ofStudent(studentUserId), eq(coachComments.coachUserId, coachUserId))!;

/**
 * One thread for the viewer, marking the other side's comments read. A coach
 * sees only the pair's own comments; a student sees every coach's comments on
 * a record, and the current coach's notes (empty without a coach).
 */
export async function readThread(
  db: Db,
  viewer: Viewer,
  target: CommentTarget,
  now: Date,
): Promise<CommentThread | Denied> {
  const { studentUserId } = viewer;
  let where: SQL;
  let canReply: boolean;
  let binding: CoachBinding | undefined;
  if (viewer.role === "coach") {
    const access = await studentAccess(db, viewer.coachUserId, studentUserId);
    const denied = coachDenied(access, target.kind);
    if (denied) return denied;
    if (!(await targetExists(db, studentUserId, target))) return "not_found";
    where = and(
      ofPair(viewer.coachUserId, studentUserId),
      targetFilter(target),
    )!;
    canReply = true;
  } else {
    if (!(await targetExists(db, studentUserId, target))) return "not_found";
    const current = await replyCoach(db, studentUserId, target.kind);
    canReply = current !== null;
    binding = current?.binding;
    if (target.kind === "notes") {
      if (!current) return { comments: [], canReply: false };
      where = and(ofPair(current.coachUserId, studentUserId), isNotes)!;
    } else {
      where = and(ofStudent(studentUserId), targetFilter(target))!;
    }
  }
  await markRead(db, where, viewer.role === "coach" ? "student" : "coach", now);
  return {
    comments: await loadThread(db, where, viewer),
    canReply,
    ...(binding && { binding }),
  };
}

/** Every coach's notes with this student, marking the coaches' ones read. */
export async function readStudentNotes(
  db: Db,
  studentUserId: string,
  now: Date,
): Promise<StudentNotesResponse> {
  const viewer: Viewer = { role: "student", studentUserId };
  const current = await replyCoach(db, studentUserId, "notes");
  const rows = await db
    .select({ ...commentColumns, coachUserId: coachComments.coachUserId })
    .from(coachComments)
    .where(and(ofStudent(studentUserId), isNotes))
    .orderBy(coachComments.createdAt, coachComments.id);
  await markRead(db, and(ofStudent(studentUserId), isNotes)!, "coach", now);

  // Purged coaches have no id left; their name snapshot keeps them apart.
  const keyOf = (r: { coachUserId: string | null; coachName: string }) =>
    r.coachUserId ?? `purged:${r.coachName}`;
  const byCoach = new Map<string, typeof rows>();
  for (const r of rows) {
    const key = keyOf(r);
    byCoach.set(key, [...(byCoach.get(key) ?? []), r]);
  }
  const groups: StudentNotesResponse["groups"] = [];
  if (current) {
    const own = byCoach.get(current.coachUserId) ?? [];
    byCoach.delete(current.coachUserId);
    groups.push({
      coachName: current.coachName,
      current: true,
      thread: {
        comments: own
          .slice(-COMMENT_LIMITS.threadMax)
          .map((r) => toComment(r, viewer)),
        canReply: true,
        binding: current.binding,
      },
    });
  }
  // Former coaches, latest note first; the rows are already in
  // (created_at, id) order, so the last row decides, id breaking a tie.
  const former = [...byCoach.values()].sort((a, b) =>
    newestFirst(a.at(-1)!, b.at(-1)!),
  );
  for (const list of former) {
    groups.push({
      coachName: list.at(-1)!.coachName,
      current: false,
      thread: {
        comments: list
          .slice(-COMMENT_LIMITS.threadMax)
          .map((r) => toComment(r, viewer)),
        canReply: false,
      },
    });
  }
  return { groups };
}

async function coachDisplayName(tx: Tx, coachUserId: string): Promise<string> {
  const [row] = await tx
    .select({ name: users.displayName })
    .from(users)
    .where(eq(users.id, coachUserId));
  return row?.name ?? FALLBACK_NAME;
}

/**
 * Adds a comment while holding the pair's link row, so an unlink or a revoke
 * waits. `body` must already be trimmed and within `COMMENT_LIMITS.bodyMax`.
 */
export async function addComment(
  db: Db,
  viewer: Viewer,
  target: CommentTarget,
  body: string,
  expected?: CoachBinding,
): Promise<Comment | Denied> {
  const { studentUserId } = viewer;
  const result = await db.transaction(
    async (tx): Promise<CommentRow | Denied> => {
      let coachUserId: string;
      let coachName: string;
      if (viewer.role === "coach") {
        const access = await studentAccess(
          tx,
          viewer.coachUserId,
          studentUserId,
          { lock: true },
        );
        const denied = coachDenied(access, target.kind);
        if (denied) return denied;
        if (!(await targetExists(tx, studentUserId, target, { lock: true }))) {
          return "not_found";
        }
        coachUserId = viewer.coachUserId;
        coachName = await coachDisplayName(tx, coachUserId);
      } else {
        if (!(await targetExists(tx, studentUserId, target, { lock: true }))) {
          return "not_found";
        }
        if (!expected) return "not_allowed";
        const current = await replyCoach(
          tx,
          studentUserId,
          target.kind,
          expected,
        );
        if (!current) return "not_allowed";
        ({ coachUserId, coachName } = current);
      }
      const [row] = await tx
        .insert(coachComments)
        .values({
          coachUserId,
          coachName,
          studentUserId,
          author: viewer.role,
          body,
          ...targetColumns(target),
        })
        .returning(commentColumns);
      if (!row) throw new Error("addComment: no row");
      return row;
    },
  );
  return typeof result === "string" ? result : toComment(result, viewer);
}

/**
 * Hard-deletes the viewer's own comment. A coach needs the same access as for
 * reading that thread; a student needs no link at all.
 */
export async function deleteComment(
  db: Db,
  viewer: Viewer,
  commentId: string,
): Promise<"deleted" | Denied> {
  const { studentUserId } = viewer;
  if (viewer.role === "student") {
    const rows = await db
      .delete(coachComments)
      .where(
        and(
          eq(coachComments.id, commentId),
          ofStudent(studentUserId),
          eq(coachComments.author, "student"),
        ),
      )
      .returning({ id: coachComments.id });
    return rows.length > 0 ? "deleted" : "not_found";
  }
  return db.transaction(async (tx) => {
    const access = await studentAccess(tx, viewer.coachUserId, studentUserId, {
      lock: true,
    });
    if (access === "none") return "not_found";
    const mine = and(
      eq(coachComments.id, commentId),
      ofPair(viewer.coachUserId, studentUserId),
      eq(coachComments.author, "coach"),
    );
    const [row] = await tx
      .select({ notes: sql<boolean>`${isNotes}` })
      .from(coachComments)
      .where(mine);
    if (!row) return "not_found";
    if (!allows(access, row.notes ? "notes" : "meal")) return "not_allowed";
    await tx.delete(coachComments).where(mine);
    return "deleted";
  });
}

/**
 * Comment counts for the given records, as the viewer sees them: a coach only
 * the pair's own threads (the caller checks the grant), a student every
 * coach's. Unread counts what the other side wrote.
 */
export async function threadSummaries(
  db: Db,
  viewer: Viewer,
  kind: "meal" | "session",
  ids: string[],
): Promise<ThreadSummaries> {
  if (ids.length === 0) return {};
  const column =
    kind === "meal" ? coachComments.mealId : coachComments.sessionId;
  const other: Author = viewer.role === "coach" ? "student" : "coach";
  const rows = await db
    .select({
      id: column,
      count: count(),
      unread: unreadCount(other),
    })
    .from(coachComments)
    .where(
      and(
        viewer.role === "coach"
          ? ofPair(viewer.coachUserId, viewer.studentUserId)
          : ofStudent(viewer.studentUserId),
        inArray(column, ids),
      ),
    )
    .groupBy(column);
  const out: ThreadSummaries = {};
  for (const r of rows) {
    if (r.id) out[r.id] = { count: r.count, unread: r.unread };
  }
  return out;
}

function unreadCount(author: Author) {
  return sql<number>`count(*) filter (where ${coachComments.author} = ${author} and ${coachComments.readAt} is null)`.mapWith(
    Number,
  );
}

/**
 * Unread student comments per linked student. Record comments count only
 * under an active grant and on a record the coach can still open (confirmed
 * meal, finished session), so the badge always clears.
 */
export async function coachUnreadByStudent(
  db: Db,
  coachUserId: string,
): Promise<Map<string, number>> {
  const rows = await db
    .select({ studentUserId: coachComments.studentUserId, n: count() })
    .from(coachComments)
    .innerJoin(
      coachStudents,
      and(
        eq(coachStudents.coachUserId, coachComments.coachUserId),
        eq(coachStudents.studentUserId, coachComments.studentUserId),
        isNull(coachStudents.unlinkedAt),
      ),
    )
    .leftJoin(
      meals,
      and(eq(meals.id, coachComments.mealId), eq(meals.status, "confirmed")),
    )
    .leftJoin(
      workoutSessions,
      and(
        eq(workoutSessions.id, coachComments.sessionId),
        isNotNull(workoutSessions.endedAt),
      ),
    )
    .where(
      and(
        eq(coachComments.coachUserId, coachUserId),
        eq(coachComments.author, "student"),
        isNull(coachComments.readAt),
        or(
          isNotes,
          and(
            activeGrant,
            or(isNotNull(meals.id), isNotNull(workoutSessions.id)),
          ),
        ),
      ),
    )
    .groupBy(coachComments.studentUserId);
  return new Map(rows.map((r) => [r.studentUserId, r.n]));
}

/**
 * The student's unread coach comments, and every record thread the student
 * can still open (confirmed meal, finished session), newest activity first.
 */
export async function studentInbox(
  db: Db,
  studentUserId: string,
): Promise<StudentCommentsInbox> {
  const last = max(coachComments.createdAt);
  const mealRows = await db
    .select({
      id: meals.id,
      date: meals.eatenOn,
      mealType: meals.mealType,
      count: count(),
      unread: unreadCount("coach"),
      last,
    })
    .from(coachComments)
    .innerJoin(meals, eq(meals.id, coachComments.mealId))
    .where(
      and(
        ofStudent(studentUserId),
        eq(meals.userId, studentUserId),
        eq(meals.status, "confirmed"),
      ),
    )
    .groupBy(meals.id, meals.eatenOn, meals.mealType);
  const sessionRows = await db
    .select({
      id: workoutSessions.id,
      date: workoutSessions.performedOn,
      templateName: workoutTemplates.name,
      count: count(),
      unread: unreadCount("coach"),
      last,
    })
    .from(coachComments)
    .innerJoin(workoutSessions, eq(workoutSessions.id, coachComments.sessionId))
    .leftJoin(
      workoutTemplates,
      eq(workoutTemplates.id, workoutSessions.templateId),
    )
    .where(
      and(
        ofStudent(studentUserId),
        eq(workoutSessions.userId, studentUserId),
        isNotNull(workoutSessions.endedAt),
      ),
    )
    .groupBy(
      workoutSessions.id,
      workoutSessions.performedOn,
      workoutTemplates.name,
    );
  const [notes] = await db
    .select({ unread: unreadCount("coach") })
    .from(coachComments)
    .where(and(ofStudent(studentUserId), isNotes));

  const records = [
    ...mealRows.map((r) => ({
      kind: "meal" as const,
      id: r.id,
      date: r.date,
      title: MEAL_TYPE_LABELS[r.mealType as MealType] ?? r.mealType,
      count: r.count,
      unread: r.unread,
      last: r.last,
    })),
    ...sessionRows.map((r) => ({
      kind: "session" as const,
      id: r.id,
      date: r.date,
      title: r.templateName ?? "訓練",
      count: r.count,
      unread: r.unread,
      last: r.last,
    })),
  ].sort((a, b) =>
    newestFirst(
      { createdAt: a.last ?? new Date(0), id: a.id },
      { createdAt: b.last ?? new Date(0), id: b.id },
    ),
  );

  const notesUnread = notes?.unread ?? 0;
  return {
    // Only what the student can open counts, so the badge always clears.
    unread: notesUnread + records.reduce((sum, r) => sum + r.unread, 0),
    notesUnread,
    records: records.map((r) => ({
      kind: r.kind,
      id: r.id,
      date: r.date,
      title: r.title,
      count: r.count,
      unread: r.unread,
    })),
  };
}
