import { shareWithCurrentCoach, displayedBinding } from "./coach-binding";
import type {
  Comment,
  CommentTarget,
  CommentThread,
  CoachStudentsResponse,
  StudentCommentsInbox,
} from "@gac/shared";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { issueSession } from "../src/auth/session";

import {
  getOrCreateCoachSettings,
  joinCoach,
  unlinkStudent,
} from "../src/coach/repo";
import { addComment, type Viewer } from "../src/comments/repo";
import {
  coachComments,
  coachSettings,
  coachStudents,
  dataAccessLog,
  dataShareEvents,
  meals,
  users,
  workoutSessions,
} from "../src/db/schema";
import type { AppDeps } from "../src/deps.js";
import { syncUser } from "../src/users/repo";
import {
  createTestDb,
  unusedAdvisor,
  unusedEquipmentIdentifier,
  unusedMealParser,
  unusedPhotoStore,
  unusedWorkoutAdvisor,
} from "./db";

const SECRET = new Uint8Array(32).fill(9);
const NOW = new Date("2026-12-02T04:00:00Z");
const DAY = "2026-12-02";
const MISSING = "00000000-0000-4000-8000-000000000000";
const SECRET_BODY = "do-not-log-this-body";

describe("comment routes", () => {
  let app: ReturnType<typeof buildApp>;
  let t: Awaited<ReturnType<typeof createTestDb>>;
  const logLines: string[] = [];
  let C: string;
  let C2: string;
  let S: string;
  let S2: string;
  let coachH: Record<string, string>;
  let studentH: Record<string, string>;

  beforeAll(async () => {
    t = await createTestDb();
    C = (await syncUser(t.db, "UC", "Coach")).userId;
    C2 = (await syncUser(t.db, "UC2", "Coach Two")).userId;
    S = (await syncUser(t.db, "US", "Student")).userId;
    S2 = (await syncUser(t.db, "US2", "Other")).userId;
    const bearer = async (id: string) => ({
      authorization: `Bearer ${await issueSession(SECRET, id)}`,
    });
    coachH = await bearer(C);
    studentH = await bearer(S);
    const unused = async (): Promise<never> => {
      throw new Error("unused");
    };
    const deps: AppDeps = {
      db: t.db,
      verifyServiceToken: unused,
      botServiceAccount: "bot@x",
      schedulerServiceAccount: "scheduler@x",
      verifyLineIdToken: unused,
      notifyWorkoutFinished: async () => {},
      notifyBooking: async () => {},
      notifyCoachApplication: async () => {},
      mealParser: unusedMealParser,
      equipmentIdentifier: unusedEquipmentIdentifier,
      advisor: unusedAdvisor,
      workoutAdvisor: unusedWorkoutAdvisor,
      photoStore: unusedPhotoStore,
      sessionSecret: SECRET,
      corsOrigin: "http://localhost",
      now: () => NOW,
    };
    const stream = { write: (l: string) => void logLines.push(l) };
    app = buildApp(deps, { logger: { level: "info", stream } });
  });
  afterAll(async () => {
    await app.close();
    await t.close();
  });
  beforeEach(async () => {
    await t.db.delete(coachComments);
    await t.db.delete(meals);
    await t.db.delete(workoutSessions);
    await t.db.delete(dataAccessLog);
    await t.db.delete(dataShareEvents);
    await t.db.delete(coachStudents);
    await t.db.delete(coachSettings);
    await t.db.update(users).set({ status: "active", deletedAt: null });
    for (const id of [C, C2]) {
      await t.db.update(users).set({ role: "coach" }).where(eq(users.id, id));
    }
    logLines.length = 0;
  });

  async function link(coach = C, replace = false, student = S) {
    const { inviteCode } = await getOrCreateCoachSettings(t.db, coach, NOW);
    const { result } = await joinCoach(t.db, inviteCode, student, replace, NOW);
    expect(result).toBe("linked");
  }
  const share = (on: boolean, student = S) =>
    shareWithCurrentCoach(t.db, student, on, NOW);

  async function meal(user = S, type: "lunch" | "dinner" = "lunch") {
    const [m] = await t.db
      .insert(meals)
      .values({
        userId: user,
        eatenOn: DAY,
        mealType: type,
        status: "confirmed",
        source: "text",
      })
      .returning({ id: meals.id });
    return m!.id;
  }
  async function session(endedAt: Date | null = NOW) {
    const [w] = await t.db
      .insert(workoutSessions)
      .values({ userId: S, performedOn: DAY, endedAt })
      .returning({ id: workoutSessions.id });
    return w!.id;
  }

  async function seed(v: Viewer, target: CommentTarget, body = "hi") {
    const c = await addComment(
      t.db,
      v,
      target,
      body,
      await displayedBinding(t.db, v.studentUserId),
    );
    if (typeof c === "string") throw new Error(c);
    return c;
  }
  const asCoach = (c = C, s = S): Viewer => ({
    role: "coach",
    coachUserId: c,
    studentUserId: s,
  });
  const asStudent = (s = S): Viewer => ({ role: "student", studentUserId: s });

  const call = async (
    method: "GET" | "POST" | "DELETE",
    url: string,
    headers: Record<string, string>,
    payload?: unknown,
  ) =>
    app.inject({
      method,
      url,
      headers,
      ...(payload === undefined
        ? {}
        : {
            payload: {
              ...(method === "POST" && url.startsWith("/comments/")
                ? { binding: await displayedBinding(t.db, S) }
                : {}),
              ...(payload as object),
            },
          }),
    });

  const coachBase = (s = S) => `/coach/students/${s}`;

  interface Ctx {
    meal: string;
    notesComment: string;
    recordComment: string;
  }
  /** Every coach route once; `notes` routes need only a link. */
  const coachRoutes: [
    string,
    "notes" | "record",
    (c: Ctx) => ReturnType<typeof call>,
  ][] = [
    ["GET notes", "notes", () => call("GET", `${coachBase()}/notes`, coachH)],
    [
      "POST notes",
      "notes",
      () => call("POST", `${coachBase()}/notes`, coachH, { body: "x" }),
    ],
    [
      "DELETE notes comment",
      "notes",
      (c) =>
        call("DELETE", `${coachBase()}/comments/${c.notesComment}`, coachH),
    ],
    [
      "GET record",
      "record",
      (c) => call("GET", `${coachBase()}/comments/meals/${c.meal}`, coachH),
    ],
    [
      "POST record",
      "record",
      (c) =>
        call("POST", `${coachBase()}/comments/meals/${c.meal}`, coachH, {
          body: "x",
        }),
    ],
    [
      "DELETE record comment",
      "record",
      (c) =>
        call("DELETE", `${coachBase()}/comments/${c.recordComment}`, coachH),
    ],
  ];

  /** Linked and granted, with one coach comment on the notes and a meal. */
  async function setup(): Promise<Ctx> {
    await link();
    await share(true);
    const m = await meal();
    const notesComment = (await seed(asCoach(), { kind: "notes" })).id;
    const recordComment = (await seed(asCoach(), { kind: "meal", id: m })).id;
    return { meal: m, notesComment, recordComment };
  }

  it("binds notes and consent to the displayed coach and link generation", async () => {
    await link();
    const old = (await call("GET", "/comments/notes", studentH)).json()
      .groups[0].thread.binding;
    expect(old).toMatchObject({
      coachUserId: C,
      bindingVersion: expect.any(String),
    });
    for (const coach of [C2, C]) {
      await link(coach, true);
      const note = await call("POST", "/comments/notes", studentH, {
        body: "private",
        binding: old,
      });
      expect(note.statusCode).toBe(403);
      const grant = await app.inject({
        method: "PUT",
        url: "/my-coach/data-share",
        headers: studentH,
        payload: { granted: true, binding: old },
      });
      expect(grant.statusCode).toBe(404);
    }
    expect(await t.db.select().from(coachComments)).toHaveLength(0);
    expect(await t.db.select().from(dataShareEvents)).toHaveLength(0);
  });

  it("rejects a record reply from the previous grant even if the new coach also has a grant", async () => {
    const ctx = await setup();
    const url = `/comments/meals/${ctx.meal}`;
    const { binding } = (
      await call("GET", url, studentH)
    ).json<CommentThread>();
    await link(C2, true);
    await share(true);
    const denied = await call("POST", url, studentH, {
      body: "private reply",
      binding,
    });
    expect(denied.statusCode).toBe(403);
    const unbound = await app.inject({
      method: "POST",
      url,
      headers: studentH,
      payload: { body: "private reply" },
    });
    expect(unbound.statusCode).toBe(400);
    expect(
      await t.db
        .select()
        .from(coachComments)
        .where(eq(coachComments.body, "private reply")),
    ).toHaveLength(0);
  });

  it("rejects a student calling the coach routes", async () => {
    const ctx = await setup();
    const urls: ["GET" | "POST" | "DELETE", string][] = [
      ["GET", `${coachBase()}/notes`],
      ["POST", `${coachBase()}/notes`],
      ["GET", `${coachBase()}/comments/meals/${ctx.meal}`],
      ["POST", `${coachBase()}/comments/meals/${ctx.meal}`],
      ["DELETE", `${coachBase()}/comments/${ctx.notesComment}`],
    ];
    for (const [method, url] of urls) {
      const res = await call(
        method,
        url,
        studentH,
        method === "POST" ? { bad: true } : undefined,
      );
      expect(res.statusCode, `${method} ${url}`).toBe(403);
      expect(res.json()).toEqual({ error: "not_allowed" });
    }
  });

  it.each(coachRoutes)("%s works with an active grant", async (_, __, run) => {
    const ctx = await setup();
    expect([200, 201, 204]).toContain((await run(ctx)).statusCode);
  });

  it.each(coachRoutes)(
    "%s without a grant: notes work, records 403",
    async (_, scope, run) => {
      const ctx = await setup();
      await share(false);
      const res = await run(ctx);
      if (scope === "notes") {
        expect([200, 201, 204]).toContain(res.statusCode);
      } else {
        expect(res.statusCode).toBe(403);
        expect(res.json()).toEqual({ error: "not_allowed" });
      }
    },
  );

  it.each(coachRoutes)("%s is 404 without a live link", async (_, __, run) => {
    const ctx = await setup();
    expect(await unlinkStudent(t.db, C, S, NOW)).toBeTruthy();
    expect((await run(ctx)).statusCode).toBe(404);

    // The student moved to another coach.
    const again = await setup();
    await link(C2, true);
    await share(true);
    const res = await run(again);
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: "not_found" });
  });

  it("coach is 404 when never linked", async () => {
    const m = await meal();
    for (const res of [
      await call("GET", `${coachBase()}/notes`, coachH),
      await call("GET", `${coachBase()}/comments/meals/${m}`, coachH),
      await call("DELETE", `${coachBase()}/comments/${MISSING}`, coachH),
    ]) {
      expect(res.statusCode).toBe(404);
    }
  });

  it("coach adds, reads and deletes on a session", async () => {
    await link();
    await share(true);
    const w = await session();
    const url = `${coachBase()}/comments/sessions/${w}`;
    const post = await call("POST", url, coachH, { body: "  nice  " });
    expect(post.statusCode).toBe(201);
    const created = post.json<Comment>();
    expect(created).toMatchObject({
      author: "coach",
      coachName: "Coach",
      body: "nice",
      mine: true,
    });
    const get = await call("GET", url, coachH);
    expect(get.json<CommentThread>()).toEqual({
      comments: [created],
      canReply: true,
    });
    const del = await call(
      "DELETE",
      `${coachBase()}/comments/${created.id}`,
      coachH,
    );
    expect(del.statusCode).toBe(204);
    expect(
      (await call("GET", url, coachH)).json<CommentThread>().comments,
    ).toEqual([]);
    // An unfinished session is not a target.
    const open = await session(null);
    const res = await call(
      "GET",
      `${coachBase()}/comments/sessions/${open}`,
      coachH,
    );
    expect(res.statusCode).toBe(404);
  });

  describe("student side", () => {
    it("reads after revoke but cannot reply", async () => {
      const ctx = await setup();
      await share(false);
      const url = `/comments/meals/${ctx.meal}`;
      const get = await call("GET", url, studentH);
      expect(get.statusCode).toBe(200);
      expect(get.json<CommentThread>()).toMatchObject({ canReply: false });
      expect(get.json<CommentThread>().comments).toHaveLength(1);
      const post = await call("POST", url, studentH, { body: "x" });
      expect(post.statusCode).toBe(403);
      expect(post.json()).toEqual({ error: "not_allowed" });
    });

    it("adds and deletes own comments", async () => {
      const ctx = await setup();
      const post = await call("POST", `/comments/meals/${ctx.meal}`, studentH, {
        body: "thanks",
      });
      expect(post.statusCode).toBe(201);
      const mine = post.json<Comment>();
      expect(mine).toMatchObject({ author: "student", body: "thanks" });
      const notes = await call("POST", "/comments/notes", studentH, {
        body: "note",
      });
      expect(notes.statusCode).toBe(201);
      const list = await call("GET", "/comments/notes", studentH);
      expect(list.statusCode).toBe(200);
      expect(list.json()).toMatchObject({
        groups: [{ coachName: "Coach", current: true }],
      });
      expect(
        (await call("DELETE", `/comments/${mine.id}`, studentH)).statusCode,
      ).toBe(204);
      // The coach's comment is not the student's to delete.
      const res = await call(
        "DELETE",
        `/comments/${ctx.recordComment}`,
        studentH,
      );
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: "not_found" });
    });

    it("cannot add notes without a coach", async () => {
      const res = await call("POST", "/comments/notes", studentH, {
        body: "x",
      });
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual({ error: "not_allowed" });
    });

    it("is 404 on another user's meal and comment", async () => {
      await setup();
      await link(C, false, S2);
      await share(true, S2);
      const other = await meal(S2);
      const theirs = await seed(asStudent(S2), { kind: "meal", id: other });
      for (const res of [
        await call("GET", `/comments/meals/${other}`, studentH),
        await call("POST", `/comments/meals/${other}`, studentH, {
          body: "x",
        }),
        await call("DELETE", `/comments/${theirs.id}`, studentH),
      ]) {
        expect(res.statusCode).toBe(404);
        expect(res.json()).toEqual({ error: "not_found" });
      }
    });
  });

  it("rejects bad bodies and params with 400", async () => {
    const ctx = await setup();
    const posts = [
      `${coachBase()}/notes`,
      `${coachBase()}/comments/meals/${ctx.meal}`,
    ].map((url) => [url, coachH] as const);
    const studentPosts = ["/comments/notes", `/comments/meals/${ctx.meal}`].map(
      (url) => [url, studentH] as const,
    );
    const bad: unknown[] = [
      { body: "   " },
      { body: "x".repeat(1001) },
      { body: "x", extra: 1 },
      { body: null },
      {},
    ];
    for (const [url, headers] of [...posts, ...studentPosts]) {
      for (const payload of bad) {
        const res = await call("POST", url, headers, payload);
        expect(res.statusCode, `${url} ${JSON.stringify(payload)}`).toBe(400);
        expect(res.json()).toEqual({ error: "bad_request" });
      }
    }
    // The longest body is fine.
    const ok = await call("POST", "/comments/notes", studentH, {
      body: "x".repeat(1000),
    });
    expect(ok.statusCode).toBe(201);
    for (const [method, url, headers] of [
      ["GET", `${coachBase()}/comments/workouts/${ctx.meal}`, coachH],
      ["GET", `${coachBase()}/comments/meals/not-a-uuid`, coachH],
      ["GET", `/coach/students/not-a-uuid/notes`, coachH],
      ["DELETE", `${coachBase()}/comments/not-a-uuid`, coachH],
      ["GET", `/comments/workouts/${ctx.meal}`, studentH],
      ["GET", `/comments/meals/not-a-uuid`, studentH],
      ["DELETE", `/comments/not-a-uuid`, studentH],
    ] as const) {
      const res = await call(method, url, headers);
      expect(res.statusCode, `${method} ${url}`).toBe(400);
    }
    expect(
      (await t.db.select().from(coachComments)).filter((c) => c.body === "x"),
    ).toEqual([]);
  });

  it("reading a thread clears the unread counts", async () => {
    const ctx = await setup();
    const inbox = async () =>
      (await call("GET", "/comments", studentH)).json<StudentCommentsInbox>();
    expect((await inbox()).unread).toBe(2);
    await call("GET", `/comments/meals/${ctx.meal}`, studentH);
    expect((await inbox()).unread).toBe(1);
    await call("GET", "/comments/notes", studentH);
    expect((await inbox()).unread).toBe(0);

    await seed(asStudent(), { kind: "meal", id: ctx.meal });
    await seed(asStudent(), { kind: "notes" });
    const unread = async () =>
      (await call("GET", "/coach/students", coachH))
        .json<CoachStudentsResponse>()
        .students.find((s) => s.userId === S)!.unreadComments;
    expect(await unread()).toBe(2);
    await call("GET", `${coachBase()}/comments/meals/${ctx.meal}`, coachH);
    expect(await unread()).toBe(1);
    await call("GET", `${coachBase()}/notes`, coachH);
    expect(await unread()).toBe(0);
  });

  it("logs coach reads of record threads only", async () => {
    const ctx = await setup();
    const w = await session();
    await call("GET", `${coachBase()}/notes`, coachH);
    await call("POST", `${coachBase()}/notes`, coachH, { body: "x" });
    await call("POST", `${coachBase()}/comments/meals/${ctx.meal}`, coachH, {
      body: "x",
    });
    await call("GET", `${coachBase()}/comments/meals/${MISSING}`, coachH);
    await call("GET", `/comments/meals/${ctx.meal}`, studentH);
    expect(await t.db.select().from(dataAccessLog)).toEqual([]);

    await call("GET", `${coachBase()}/comments/meals/${ctx.meal}`, coachH);
    await call("GET", `${coachBase()}/comments/sessions/${w}`, coachH);
    const rows = await t.db
      .select({
        coach: dataAccessLog.coachUserId,
        student: dataAccessLog.studentUserId,
        resource: dataAccessLog.resource,
      })
      .from(dataAccessLog)
      .orderBy(dataAccessLog.resource);
    expect(rows).toEqual([
      { coach: C, student: S, resource: `comments:meal:${ctx.meal}` },
      { coach: C, student: S, resource: `comments:session:${w}` },
    ]);
  });

  it("adds comment summaries to the meal and workout lists", async () => {
    // A former coach's comment: the student sees it, the new coach does not.
    await link(C2);
    await share(true);
    const lunch = await meal();
    const dinner = await meal(S, "dinner");
    const w = await session();
    const quiet = await session(new Date(NOW.getTime() - 1000));
    await seed(asCoach(C2), { kind: "meal", id: lunch });
    await link(C, true);
    await share(true);
    await seed(asCoach(), { kind: "meal", id: lunch });
    await seed(asStudent(), { kind: "meal", id: lunch });
    await seed(asStudent(), { kind: "meal", id: dinner });
    await seed(asCoach(), { kind: "session", id: w });

    const mine = await call("GET", `/meals?date=${DAY}`, studentH);
    expect(mine.statusCode).toBe(200);
    expect(mine.json().comments).toEqual({
      [lunch]: { count: 3, unread: 2 },
      [dinner]: { count: 1, unread: 0 },
    });
    const history = await call("GET", "/workouts/history", studentH);
    expect(history.json().comments).toEqual({ [w]: { count: 1, unread: 1 } });

    const coachMeals = await call(
      "GET",
      `${coachBase()}/meals?date=${DAY}`,
      coachH,
    );
    expect(coachMeals.statusCode).toBe(200);
    expect(coachMeals.json().comments).toEqual({
      [lunch]: { count: 2, unread: 1 },
      [dinner]: { count: 1, unread: 1 },
    });
    const coachWorkouts = await call("GET", `${coachBase()}/workouts`, coachH);
    expect(coachWorkouts.json().comments).toEqual({
      [w]: { count: 1, unread: 0 },
    });
    expect(coachWorkouts.json().comments[quiet]).toBeUndefined();
  });

  it("keeps comment bodies out of logs and list responses", async () => {
    const ctx = await setup();
    for (const [url, headers] of [
      [`${coachBase()}/notes`, coachH],
      [`${coachBase()}/comments/meals/${ctx.meal}`, coachH],
      ["/comments/notes", studentH],
      [`/comments/meals/${ctx.meal}`, studentH],
    ] as const) {
      const res = await call("POST", url, headers, { body: SECRET_BODY });
      expect(res.statusCode).toBe(201);
    }
    for (const [url, headers] of [
      ["/comments", studentH],
      [`/meals?date=${DAY}`, studentH],
      ["/coach/students", coachH],
      [`${coachBase()}/meals?date=${DAY}`, coachH],
    ] as const) {
      const res = await call("GET", url, headers);
      expect(res.statusCode, url).toBe(200);
      expect(res.body).not.toContain(SECRET_BODY);
    }
    // Reading the thread is the one place the body appears.
    const thread = await call("GET", `/comments/meals/${ctx.meal}`, studentH);
    expect(thread.body).toContain(SECRET_BODY);
    expect(logLines.length).toBeGreaterThan(0);
    expect(logLines.join("\n")).not.toContain(SECRET_BODY);
  });
});
