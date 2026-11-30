import { Writable } from "node:stream";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { buildApp } from "../src/app.js";
import type { AppDeps, BookingNoticePayload } from "../src/deps.js";
import { issueSession } from "../src/auth/session";
import {
  availabilityExceptions,
  availabilityRules,
  bookings,
  coachSettings,
  coachStudents,
  users,
} from "../src/db/schema";
import { syncUser, type Db } from "../src/users/repo";
import {
  createTestDb,
  unusedMealParser,
  unusedPhotoStore,
  unusedAdvisor,
  unusedEquipmentIdentifier,
  unusedWorkoutAdvisor,
} from "./db";

const SECRET = new Uint8Array(32).fill(9);
// 2026-12-01 09:00 Taipei.
const NOW = new Date("2026-12-01T01:00:00Z");
const START = "2026-12-04T11:00:00.000Z";
const END = "2026-12-04T12:00:00.000Z";
const LINE = {
  c: `U${"c".repeat(32)}`,
  s1: `U${"1".repeat(32)}`,
} as const;

type Call = { lineUserId: string; notice: BookingNoticePayload };

describe("booking notifications", () => {
  let app: ReturnType<typeof buildApp>;
  let db: Db;
  let closeDb: () => Promise<void>;
  let ids: Record<"c" | "s1" | "s2", string>;
  let h: Record<"c" | "s1" | "s2", Record<string, string>>;
  let calls: Call[];
  let logs: string;
  let notify: AppDeps["notifyBooking"];

  beforeAll(async () => {
    const t = await createTestDb();
    db = t.db;
    closeDb = t.close;
    ids = {
      c: (await syncUser(db, LINE.c, "Coach Name")).userId,
      s1: (await syncUser(db, LINE.s1, "Student Name")).userId,
      s2: (await syncUser(db, `U${"2".repeat(32)}`, "Other Student")).userId,
    };
    await db.update(users).set({ role: "coach" }).where(eq(users.id, ids.c));
    const auth = async (id: string) => ({
      authorization: `Bearer ${await issueSession(SECRET, id)}`,
    });
    h = {
      c: await auth(ids.c),
      s1: await auth(ids.s1),
      s2: await auth(ids.s2),
    };
    const unused = async (): Promise<never> => {
      throw new Error("unused");
    };
    logs = "";
    const stream = new Writable({
      write(chunk, _enc, done) {
        logs += String(chunk);
        done();
      },
    });
    app = buildApp(
      {
        db,
        verifyServiceToken: unused,
        botServiceAccount: "bot@x",
        schedulerServiceAccount: "scheduler@x",
        verifyLineIdToken: unused,
        notifyWorkoutFinished: async () => {},
        notifyBooking: (...args) => notify(...args),
        notifyTimeoutMs: 50,
        mealParser: unusedMealParser,
        equipmentIdentifier: unusedEquipmentIdentifier,
        advisor: unusedAdvisor,
        workoutAdvisor: unusedWorkoutAdvisor,
        photoStore: unusedPhotoStore,
        sessionSecret: SECRET,
        corsOrigin: "http://localhost",
        now: () => NOW,
      },
      { logger: { level: "warn", stream } },
    );
  });
  afterAll(async () => {
    await app.close();
    await closeDb();
  });
  beforeEach(async () => {
    await db.delete(bookings);
    await db.delete(availabilityRules);
    await db.delete(availabilityExceptions);
    await db.delete(coachStudents);
    await db.delete(coachSettings);
    await db.insert(coachStudents).values({
      coachUserId: ids.c,
      studentUserId: ids.s1,
    });
    calls = [];
    logs = "";
    notify = async (lineUserId, notice) => {
      calls.push({ lineUserId, notice });
    };
  });

  type Who = keyof typeof ids;
  const call = (
    method: "POST" | "DELETE",
    url: string,
    who: Who,
    payload?: object,
  ) =>
    app.inject({
      method,
      url,
      headers: h[who],
      ...(payload ? { payload } : {}),
    });
  const invite = (student: Who = "s1") =>
    call("POST", "/coach/bookings", "c", {
      studentUserId: ids[student],
      startsAt: START,
    });
  async function seed(status: "pending" | "confirmed", start = START) {
    const end = new Date(Date.parse(start) + 3600_000).toISOString();
    const res = (await db.execute(sql`
      insert into bookings
        (coach_user_id, student_user_id, coach_name, student_name, during,
         status, created_by, expires_at)
      values
        (${ids.c}, ${ids.s1}, 'Coach Name', 'Student Name',
         tstzrange(${start}::timestamptz, ${end}::timestamptz, '[)'),
         ${status}, 'coach',
         ${status === "pending" ? "2026-12-02T01:00:00.000Z" : null}::timestamptz)
      returning id`)) as unknown as { rows: { id: string }[] };
    return res.rows[0]!.id;
  }

  it("POST /coach/bookings pushes invited to the student once with expiresAt", async () => {
    const res = await invite();
    expect(res.statusCode).toBe(201);
    expect(calls).toEqual([
      {
        lineUserId: LINE.s1,
        notice: {
          event: "invited",
          kind: "invite",
          reason: "action",
          coachName: "Coach Name",
          studentName: "Student Name",
          otherName: "Coach Name",
          startsAt: START,
          endsAt: END,
          expiresAt: "2026-12-02T01:00:00.000Z",
        },
      },
    ]);
  });

  it("DELETE pending → withdrawn to the student; DELETE confirmed → cancelled to the student", async () => {
    const pending = await seed("pending");
    expect(
      (await call("DELETE", `/coach/bookings/${pending}`, "c")).statusCode,
    ).toBe(204);
    const confirmed = await seed("confirmed", "2026-12-05T11:00:00.000Z");
    expect(
      (await call("DELETE", `/coach/bookings/${confirmed}`, "c")).statusCode,
    ).toBe(204);
    expect(
      calls.map((c) => [c.lineUserId, c.notice.event, c.notice.kind]),
    ).toEqual([
      [LINE.s1, "cancelled", "withdrawn"],
      [LINE.s1, "cancelled", "cancelled"],
    ]);
    expect(calls[0]!.notice).toMatchObject({
      reason: "action",
      otherName: "Coach Name",
      startsAt: START,
      endsAt: END,
      expiresAt: null,
    });
  });

  it("student DELETE /my-bookings → cancelled to the coach", async () => {
    const id = await seed("confirmed");
    const res = await call("DELETE", `/my-bookings/${id}`, "s1");
    expect(res.statusCode).toBe(204);
    expect(calls).toEqual([
      {
        lineUserId: LINE.c,
        notice: {
          event: "cancelled",
          kind: "cancelled",
          reason: "action",
          coachName: "Coach Name",
          studentName: "Student Name",
          otherName: "Student Name",
          startsAt: START,
          endsAt: END,
          expiresAt: null,
        },
      },
    ]);
  });

  it("slot_taken / 404 / too_late paths push nothing", async () => {
    expect((await invite()).statusCode).toBe(201);
    calls = [];
    expect((await invite()).statusCode).toBe(409);
    const zero = "00000000-0000-4000-8000-000000000000";
    expect(
      (await call("DELETE", `/coach/bookings/${zero}`, "c")).statusCode,
    ).toBe(404);
    expect(
      (await call("DELETE", `/my-bookings/${zero}`, "s1")).statusCode,
    ).toBe(404);
    // Confirmed lesson 12h out: the student may not cancel.
    const soon = await seed("confirmed", "2026-12-01T13:00:00.000Z");
    expect(
      (await call("DELETE", `/my-bookings/${soon}`, "s1")).statusCode,
    ).toBe(409);
    // Not the coach's student: 404, no push.
    expect((await invite("s2")).statusCode).toBe(404);
    expect(calls).toEqual([]);
  });

  it("notifier throwing, timing out, or missing LINE id still returns the normal status", async () => {
    notify = async () => {
      throw new Error("boom");
    };
    expect((await invite()).statusCode).toBe(201);

    notify = () => new Promise(() => {});
    const id = await seed("pending", "2026-12-06T11:00:00.000Z");
    expect(
      (await call("DELETE", `/coach/bookings/${id}`, "c")).statusCode,
    ).toBe(204);

    // The student's account is gone: no recipient, so nothing to push.
    notify = async (lineUserId, notice) => {
      calls.push({ lineUserId, notice });
    };
    const orphan = await seed("pending", "2026-12-07T11:00:00.000Z");
    await db
      .update(bookings)
      .set({ studentUserId: null })
      .where(eq(bookings.id, orphan));
    expect(
      (await call("DELETE", `/coach/bookings/${orphan}`, "c")).statusCode,
    ).toBe(204);
    expect(calls).toEqual([]);
  });

  it("log lines carry no LINE id or names", async () => {
    notify = async () => {
      throw new Error(`push to ${LINE.s1} Student Name failed`);
    };
    expect((await invite()).statusCode).toBe(201);
    expect(logs).toContain("booking notify failed");
    expect(logs).toContain('"name":"Error"');
    expect(logs).not.toContain(LINE.s1);
    expect(logs).not.toContain(LINE.c);
    expect(logs).not.toContain("Student Name");
    expect(logs).not.toContain("Coach Name");
  });
});
