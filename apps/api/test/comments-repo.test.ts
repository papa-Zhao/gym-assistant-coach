import { shareWithCurrentCoach, displayedBinding } from "./coach-binding";
import { COMMENT_LIMITS, type CommentTarget } from "@gac/shared";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  getOrCreateCoachSettings,
  joinCoach,
  unlinkStudent,
} from "../src/coach/repo";
import {
  addComment,
  coachUnreadByStudent,
  deleteComment,
  readStudentNotes,
  readThread,
  studentInbox,
  threadSummaries,
  type Viewer,
} from "../src/comments/repo";
import {
  coachComments,
  coachSettings,
  coachStudents,
  dataShareEvents,
  meals,
  users,
  workoutSessions,
  workoutTemplates,
} from "../src/db/schema";
import { deleteMeal } from "../src/meals/repo";
import { syncUser } from "../src/users/repo";
import { createTestDb } from "./db";

const NOW = new Date("2026-12-02T00:00:00Z");
const LATER = new Date("2026-12-02T01:00:00Z");
const DAY = "2026-12-01";
const MISSING = "00000000-0000-4000-8000-000000000000";
const NOTES: CommentTarget = { kind: "notes" };
const M = (id: string): CommentTarget => ({ kind: "meal", id });
const W = (id: string): CommentTarget => ({ kind: "session", id });

describe("comments repo", () => {
  let t: Awaited<ReturnType<typeof createTestDb>>;
  let C1: string;
  let C2: string;
  let C3: string;
  let S: string;
  let S2: string;

  beforeAll(async () => {
    t = await createTestDb();
    C1 = (await syncUser(t.db, "UC1", "Coach1")).userId;
    C2 = (await syncUser(t.db, "UC2", "Coach2")).userId;
    C3 = (await syncUser(t.db, "UC3", "Coach3")).userId;
    S = (await syncUser(t.db, "US", "Student")).userId;
    S2 = (await syncUser(t.db, "US2", "Other")).userId;
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(async () => {
    await t.db.delete(coachComments);
    await t.db.delete(meals);
    await t.db.delete(workoutSessions);
    await t.db.delete(workoutTemplates);
    await t.db.delete(dataShareEvents);
    await t.db.delete(coachStudents);
    await t.db.delete(coachSettings);
    await t.db.update(users).set({ status: "active", deletedAt: null });
    for (const id of [C1, C2, C3]) {
      await t.db.update(users).set({ role: "coach" }).where(eq(users.id, id));
    }
  });

  const coach = (c: string, s = S): Viewer => ({
    role: "coach",
    coachUserId: c,
    studentUserId: s,
  });
  const student = (s = S): Viewer => ({ role: "student", studentUserId: s });

  async function link(c: string, replace = false, s = S) {
    const { inviteCode } = await getOrCreateCoachSettings(t.db, c, NOW);
    const { result } = await joinCoach(t.db, inviteCode, s, replace, NOW);
    expect(result).toBe("linked");
  }
  const share = (on: boolean, s = S) => shareWithCurrentCoach(t.db, s, on, NOW);

  async function meal(
    opts: {
      user?: string;
      status?: "confirmed" | "draft";
      type?: "breakfast" | "lunch" | "dinner";
      day?: string;
    } = {},
  ): Promise<string> {
    const [m] = await t.db
      .insert(meals)
      .values({
        userId: opts.user ?? S,
        eatenOn: opts.day ?? DAY,
        mealType: opts.type ?? "lunch",
        status: opts.status ?? "confirmed",
        source: "text",
      })
      .returning({ id: meals.id });
    return m!.id;
  }

  async function session(
    opts: { ended?: boolean; template?: string; day?: string } = {},
  ): Promise<string> {
    let templateId: string | null = null;
    if (opts.template) {
      const [tpl] = await t.db
        .insert(workoutTemplates)
        .values({ userId: S, name: opts.template })
        .returning({ id: workoutTemplates.id });
      templateId = tpl!.id;
    }
    const [w] = await t.db
      .insert(workoutSessions)
      .values({
        userId: S,
        performedOn: opts.day ?? DAY,
        endedAt: opts.ended === false ? null : NOW,
        templateId,
      })
      .returning({ id: workoutSessions.id });
    return w!.id;
  }

  // PGlite's now() has millisecond resolution, so comments added back to back
  // can share a created_at and then sort by their random id. Each added
  // comment gets its own later time, keeping the order the test wrote them.
  let tick = 0;
  async function add(v: Viewer, target: CommentTarget, body = "hi") {
    const c = await addComment(
      t.db,
      v,
      target,
      body,
      await displayedBinding(t.db, v.studentUserId),
    );
    if (typeof c === "string") throw new Error(c);
    const createdAt = new Date(NOW.getTime() + ++tick * 1000);
    await t.db
      .update(coachComments)
      .set({ createdAt })
      .where(eq(coachComments.id, c.id));
    return { ...c, createdAt: createdAt.toISOString() };
  }

  async function thread(v: Viewer, target: CommentTarget) {
    const r = await readThread(t.db, v, target, NOW);
    if (typeof r === "string") throw new Error(r);
    return r;
  }

  /** Read, add and delete all give `expected` for this coach. */
  async function expectAll(
    c: string,
    target: CommentTarget,
    commentId: string,
    expected: string,
  ) {
    expect(await readThread(t.db, coach(c), target, NOW)).toBe(expected);
    expect(await addComment(t.db, coach(c), target, "x")).toBe(expected);
    expect(await deleteComment(t.db, coach(c), commentId)).toBe(expected);
  }

  const coachUnread = async (c: string, s = S) =>
    (await coachUnreadByStudent(t.db, c)).get(s) ?? 0;

  it("coach record thread matrix", async () => {
    const m = await meal();
    // Never linked.
    await expectAll(C1, M(m), MISSING, "not_found");

    await link(C1);
    // Linked without a grant.
    expect(await readThread(t.db, coach(C1), M(m), NOW)).toBe("not_allowed");
    expect(await addComment(t.db, coach(C1), M(m), "x")).toBe("not_allowed");

    await share(true);
    const first = await add(coach(C1), M(m), "first");
    expect(first).toMatchObject({
      author: "coach",
      coachName: "Coach1",
      body: "first",
      mine: true,
    });
    const extra = await add(coach(C1), M(m), "extra");
    expect(await deleteComment(t.db, coach(C1), extra.id)).toBe("deleted");
    expect(await thread(coach(C1), M(m))).toEqual({
      comments: [first],
      canReply: true,
    });

    // Revoked.
    await share(false);
    await expectAll(C1, M(m), first.id, "not_allowed");
    await share(true);
    expect((await thread(coach(C1), M(m))).comments).toEqual([first]);

    // Another coach never sees it.
    await expectAll(C3, M(m), first.id, "not_found");

    // Removed by the coach.
    expect(await unlinkStudent(t.db, C1, S, LATER)).toBeTruthy();
    await expectAll(C1, M(m), first.id, "not_found");

    // The former coach after the student moved on.
    await link(C1);
    await share(true);
    await link(C2, true);
    await share(true);
    await expectAll(C1, M(m), first.id, "not_found");
  });

  it("notes need only a link", async () => {
    await link(C1);
    expect(await thread(coach(C1), NOTES)).toEqual({
      comments: [],
      canReply: true,
    });
    const note = await add(coach(C1), NOTES, "note");
    const gone = await add(coach(C1), NOTES, "gone");
    expect(await deleteComment(t.db, coach(C1), gone.id)).toBe("deleted");
    expect((await thread(coach(C1), NOTES)).comments).toEqual([note]);

    expect(await unlinkStudent(t.db, C1, S, LATER)).toBeTruthy();
    await expectAll(C1, NOTES, note.id, "not_found");
  });

  it("targets", async () => {
    await link(C1);
    await share(true);
    const bad = [
      M(await meal({ status: "draft" })),
      W(await session({ ended: false })),
      M(await meal({ user: S2 })),
      M(MISSING),
      W(MISSING),
    ];
    for (const target of bad) {
      for (const v of [coach(C1), student()]) {
        expect(await readThread(t.db, v, target, NOW)).toBe("not_found");
        expect(await addComment(t.db, v, target, "x")).toBe("not_found");
      }
    }
    const w = W(await session());
    expect(await add(coach(C1), w)).toMatchObject({ author: "coach" });
    expect(await add(student(), w)).toMatchObject({ author: "student" });
    expect((await thread(student(), w)).comments).toHaveLength(2);
  });

  it("student reply rules", async () => {
    const m = await meal();
    // No coach at all.
    expect(await addComment(t.db, student(), NOTES, "x")).toBe("not_allowed");
    expect(await addComment(t.db, student(), M(m), "x")).toBe("not_allowed");

    await link(C1);
    await share(true);
    const fromCoach = await add(coach(C1), M(m), "from coach");
    expect((await thread(student(), M(m))).canReply).toBe(true);
    const fromStudent = await add(student(), M(m), "from student");
    expect(fromStudent).toMatchObject({
      author: "student",
      coachName: "Coach1",
      mine: true,
    });

    await share(false);
    const revoked = await thread(student(), M(m));
    expect(revoked.canReply).toBe(false);
    expect(revoked.comments.map((c) => c.body)).toEqual([
      "from coach",
      "from student",
    ]);
    expect(revoked.comments.map((c) => c.mine)).toEqual([false, true]);
    expect(await addComment(t.db, student(), M(m), "x")).toBe("not_allowed");
    // Notes still work on a link alone.
    expect(await add(student(), NOTES)).toMatchObject({ author: "student" });

    await share(true);
    expect((await thread(student(), M(m))).canReply).toBe(true);
    expect((await thread(coach(C1), M(m))).comments.map((c) => c.id)).toEqual([
      fromCoach.id,
      fromStudent.id,
    ]);

    expect(await unlinkStudent(t.db, C1, S, LATER)).toBeTruthy();
    expect(await addComment(t.db, student(), NOTES, "x")).toBe("not_allowed");
    expect(await addComment(t.db, student(), M(m), "x")).toBe("not_allowed");
    const after = await thread(student(), M(m));
    expect(after).toMatchObject({ canReply: false });
    expect(after.comments).toHaveLength(2);
  });

  it("relink to another coach", async () => {
    const m = await meal();
    await link(C1);
    await share(true);
    await add(coach(C1), M(m), "c1 meal");
    await add(coach(C1), NOTES, "c1 note");

    await link(C2, true);
    await share(true);
    expect(await thread(coach(C2), M(m))).toEqual({
      comments: [],
      canReply: true,
    });
    expect(await thread(coach(C2), NOTES)).toEqual({
      comments: [],
      canReply: true,
    });

    const seen = await thread(student(), M(m));
    expect(seen.canReply).toBe(true);
    expect(seen.comments).toMatchObject([
      { body: "c1 meal", coachName: "Coach1", author: "coach", mine: false },
    ]);
    await add(student(), M(m), "to c2");
    expect((await thread(coach(C2), M(m))).comments).toMatchObject([
      { body: "to c2", coachName: "Coach2", author: "student", mine: false },
    ]);
    expect(
      (await thread(student(), M(m))).comments.map((c) => c.coachName),
    ).toEqual(["Coach1", "Coach2"]);

    const notes = await readStudentNotes(t.db, S, NOW);
    expect(notes.groups).toMatchObject([
      { coachName: "Coach2", current: true, thread: { canReply: true } },
      { coachName: "Coach1", current: false, thread: { canReply: false } },
    ]);
    expect(notes.groups[0]!.thread.comments).toEqual([]);
    expect(notes.groups[1]!.thread.comments.map((c) => c.body)).toEqual([
      "c1 note",
    ]);
  });

  it("relink same coach", async () => {
    await link(C1);
    const note = await add(coach(C1), NOTES, "kept");
    expect(await unlinkStudent(t.db, C1, S, LATER)).toBeTruthy();
    expect(await readThread(t.db, coach(C1), NOTES, NOW)).toBe("not_found");
    await link(C1);
    expect((await thread(coach(C1), NOTES)).comments).toEqual([note]);
  });

  it("read marks", async () => {
    const m = await meal();
    await link(C1);
    await share(true);
    await add(student(), M(m));
    await add(student(), NOTES);
    await add(coach(C1), M(m));
    await add(coach(C1), NOTES);
    expect(await coachUnread(C1)).toBe(2);
    expect(await studentInbox(t.db, S)).toMatchObject({
      unread: 2,
      notesUnread: 1,
    });

    // A revoked grant hides the record comments from the count, not notes.
    await share(false);
    expect(await coachUnread(C1)).toBe(1);
    await share(true);
    expect(await coachUnread(C1)).toBe(2);

    await thread(coach(C1), M(m));
    expect(await coachUnread(C1)).toBe(1);
    // The coach reading does not touch the coach's own comments.
    expect((await studentInbox(t.db, S)).unread).toBe(2);

    await thread(student(), M(m));
    expect(await studentInbox(t.db, S)).toMatchObject({
      unread: 1,
      notesUnread: 1,
    });
    // The student reading does not touch the student's own comments.
    expect(await coachUnread(C1)).toBe(1);

    await readStudentNotes(t.db, S, NOW);
    expect(await studentInbox(t.db, S)).toMatchObject({
      unread: 0,
      notesUnread: 0,
    });
    await thread(coach(C1), NOTES);
    expect(await coachUnread(C1)).toBe(0);

    const [row] = await t.db
      .select({ readAt: coachComments.readAt })
      .from(coachComments)
      .where(eq(coachComments.author, "student"))
      .limit(1);
    expect(row?.readAt).toEqual(NOW);
  });

  it("delete", async () => {
    const m = await meal();
    await link(C1);
    await share(true);
    const byCoach = await add(coach(C1), M(m));
    const byStudent = await add(student(), M(m));
    const studentNote = await add(student(), NOTES);

    expect(await deleteComment(t.db, student(), byCoach.id)).toBe("not_found");
    expect(await deleteComment(t.db, coach(C1), byStudent.id)).toBe(
      "not_found",
    );
    expect(await deleteComment(t.db, student(S2), byStudent.id)).toBe(
      "not_found",
    );
    expect(await deleteComment(t.db, coach(C1), byCoach.id)).toBe("deleted");
    expect(await deleteComment(t.db, coach(C1), byCoach.id)).toBe("not_found");

    expect(await unlinkStudent(t.db, C1, S, LATER)).toBeTruthy();
    expect(await deleteComment(t.db, student(), byStudent.id)).toBe("deleted");
    expect(await deleteComment(t.db, student(), studentNote.id)).toBe(
      "deleted",
    );
    expect(await t.db.select().from(coachComments)).toEqual([]);
  });

  it("cascade", async () => {
    const m = await meal();
    const kept = await meal({ type: "dinner" });
    await link(C1);
    await share(true);
    await add(coach(C1), M(m));
    await add(student(), M(kept));
    expect(await deleteMeal(t.db, S, m)).not.toBeNull();
    const rows = await t.db.select().from(coachComments);
    expect(rows.map((r) => r.mealId)).toEqual([kept]);

    // Purging a student account removes all of its comments.
    const S3 = (await syncUser(t.db, "US3", "Gone")).userId;
    await link(C1, false, S3);
    await add(coach(C1, S3), NOTES);
    await add(student(S3), NOTES);
    await t.db.delete(users).where(eq(users.id, S3));
    const left = await t.db.select().from(coachComments);
    expect(left.map((r) => r.studentUserId)).toEqual([S]);
  });

  it("coach purge", async () => {
    const gone = (await syncUser(t.db, "UGONE", "Old Coach")).userId;
    await t.db.update(users).set({ role: "coach" }).where(eq(users.id, gone));
    const m = await meal();
    await link(gone);
    await share(true);
    await add(coach(gone), M(m), "from old");
    const mine = await add(student(), M(m), "mine");
    await t.db.delete(users).where(eq(users.id, gone));

    const seen = await thread(student(), M(m));
    expect(seen.canReply).toBe(false);
    expect(seen.comments).toMatchObject([
      { body: "from old", coachName: "Old Coach", author: "coach" },
      { body: "mine", coachName: "Old Coach", author: "student" },
    ]);
    expect(await addComment(t.db, student(), M(m), "x")).toBe("not_allowed");
    expect((await studentInbox(t.db, S)).records).toMatchObject([
      { kind: "meal", id: m, count: 2 },
    ]);
    expect(await deleteComment(t.db, student(), mine.id)).toBe("deleted");
  });

  it("threadMax", async () => {
    const m = await meal();
    await link(C1);
    await share(true);
    const base = NOW.getTime();
    await t.db.insert(coachComments).values(
      Array.from({ length: COMMENT_LIMITS.threadMax + 1 }, (_, i) => ({
        coachUserId: C1,
        coachName: "Coach1",
        studentUserId: S,
        author: "coach",
        mealId: m,
        body: `#${i}`,
        createdAt: new Date(base + i * 1000),
      })),
    );
    for (const v of [coach(C1), student()]) {
      const { comments } = await thread(v, M(m));
      expect(comments).toHaveLength(COMMENT_LIMITS.threadMax);
      expect(comments[0]!.body).toBe("#1");
      expect(comments.at(-1)!.body).toBe(`#${COMMENT_LIMITS.threadMax}`);
    }
  });

  it("inbox", async () => {
    await link(C1);
    await share(true);
    const breakfast = await meal({ type: "breakfast", day: "2026-11-30" });
    const dinner = await meal({ type: "dinner", day: DAY });
    const push = await session({ template: "Push Day", day: "2026-11-29" });
    const plain = await session({ day: "2026-11-28" });
    const base = NOW.getTime();
    const put = (
      at: number,
      target: { mealId?: string; sessionId?: string },
      author: "coach" | "student" = "coach",
    ) =>
      t.db.insert(coachComments).values({
        coachUserId: C1,
        coachName: "Coach1",
        studentUserId: S,
        author,
        body: "x",
        createdAt: new Date(base + at * 1000),
        ...target,
      });
    await put(1, { mealId: dinner });
    await put(2, { sessionId: push });
    await put(3, { mealId: breakfast });
    await put(4, { sessionId: plain }, "student");
    await put(5, { mealId: dinner }, "student");
    await put(6, { sessionId: push });
    await put(7, {});

    const inbox = await studentInbox(t.db, S);
    expect(inbox).toEqual({
      unread: 5,
      notesUnread: 1,
      records: [
        {
          kind: "session",
          id: push,
          date: "2026-11-29",
          title: "Push Day",
          count: 2,
          unread: 2,
        },
        {
          kind: "meal",
          id: dinner,
          date: DAY,
          title: "晚餐",
          count: 2,
          unread: 1,
        },
        {
          kind: "session",
          id: plain,
          date: "2026-11-28",
          title: "訓練",
          count: 1,
          unread: 0,
        },
        {
          kind: "meal",
          id: breakfast,
          date: "2026-11-30",
          title: "早餐",
          count: 1,
          unread: 1,
        },
      ],
    });
  });

  it("coach unread skips records the coach can no longer open", async () => {
    await link(C1);
    await share(true);
    const m = await meal();
    const w = await session();
    await add(student(), M(m));
    await add(student(), W(w));
    await add(student(), NOTES);
    expect(await coachUnread(C1)).toBe(3);
    // Back to draft, and the session reopened: the coach cannot open either.
    await t.db.update(meals).set({ status: "draft" }).where(eq(meals.id, m));
    await t.db
      .update(workoutSessions)
      .set({ endedAt: null })
      .where(eq(workoutSessions.id, w));
    expect(await coachUnread(C1)).toBe(1);
  });

  it("thread summaries", async () => {
    const a = await meal();
    const b = await meal({ type: "dinner" });
    const none = await meal({ type: "breakfast" });
    await link(C1);
    await share(true);
    await add(coach(C1), M(a));
    await add(student(), M(a));
    await add(student(), M(b));
    expect(
      await threadSummaries(t.db, coach(C1), "meal", [a, b, none]),
    ).toEqual({ [a]: { count: 2, unread: 1 }, [b]: { count: 1, unread: 1 } });
    expect(
      await threadSummaries(t.db, student(), "meal", [a, b, none]),
    ).toEqual({ [a]: { count: 2, unread: 1 }, [b]: { count: 1, unread: 0 } });
    // Another coach sees nothing of C1's threads.
    await link(C2, true);
    await share(true);
    expect(await threadSummaries(t.db, coach(C2), "meal", [a, b])).toEqual({});
    expect(await threadSummaries(t.db, student(), "meal", [])).toEqual({});
  });
  it("indexes coach_user_id for the unread badge and the coach purge", async () => {
    const res = (await t.db.execute(sql`
      select indexdef from pg_indexes
      where tablename = 'coach_comments' and indexname = 'coach_comments_coach_idx'
    `)) as unknown as { rows: { indexdef: string }[] };
    expect(res.rows.map((r) => r.indexdef)).toEqual([
      expect.stringContaining("(coach_user_id)"),
    ]);
  });
  it("breaks created_at ties by id", async () => {
    await link(C1);
    await share(true);
    const a = await meal({ type: "breakfast" });
    const b = await meal({ type: "dinner" });
    const at = new Date(NOW.getTime() + 60_000);
    const row = (mealId: string | null, body: string) => ({
      coachUserId: C1,
      coachName: "Coach1",
      studentUserId: S,
      author: "coach",
      body,
      createdAt: at,
      mealId,
    });
    await t.db.insert(coachComments).values([row(a, "x"), row(b, "y")]);
    const [hi, lo] = [a, b].sort().reverse();
    // Inbox: newest first, then the larger id first, as the SQL does.
    expect((await studentInbox(t.db, S)).records.map((r) => r.id)).toEqual([
      hi,
      lo,
    ]);

    const notes = await t.db
      .insert(coachComments)
      .values([row(null, "n1"), row(null, "n2")])
      .returning({ id: coachComments.id, body: coachComments.body });
    const ids = notes.map((n) => n.id).sort();
    const { comments } = await thread(coach(C1), NOTES);
    expect(comments.map((c) => c.id)).toEqual(ids);
  });
});
