import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { buildApp } from "../src/app.js";
import type { AppDeps } from "../src/deps.js";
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
// 2026-12-01 09:00 Taipei, a Tuesday (weekday 2).
const NOW = new Date("2026-12-01T01:00:00Z");

describe("availability routes", () => {
  let app: ReturnType<typeof buildApp>;
  let db: Db;
  let closeDb: () => Promise<void>;
  let ids: Record<"c" | "c2" | "s1" | "s2", string>;
  let h: Record<"c" | "c2" | "s1" | "s2", Record<string, string>>;

  beforeAll(async () => {
    const t = await createTestDb();
    db = t.db;
    closeDb = t.close;
    ids = {
      c: (await syncUser(db, "UC", "Coach")).userId,
      c2: (await syncUser(db, "UC2", "Coach Two")).userId,
      s1: (await syncUser(db, "US1", "Student One")).userId,
      s2: (await syncUser(db, "US2", "Student Two")).userId,
    };
    for (const id of [ids.c, ids.c2]) {
      await db.update(users).set({ role: "coach" }).where(eq(users.id, id));
    }
    const auth = async (id: string) => ({
      authorization: `Bearer ${await issueSession(SECRET, id)}`,
    });
    h = {
      c: await auth(ids.c),
      c2: await auth(ids.c2),
      s1: await auth(ids.s1),
      s2: await auth(ids.s2),
    };
    const unused = async (): Promise<never> => {
      throw new Error("unused");
    };
    const deps: AppDeps = {
      db,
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
    app = buildApp(deps);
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
  });

  type Who = keyof typeof ids;
  const call = (
    method: "GET" | "POST" | "PUT" | "DELETE",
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
  const link = (coach: Who, student: Who) =>
    db.insert(coachStudents).values({
      coachUserId: ids[coach],
      studentUserId: ids[student],
    });
  const putRules = (rules: object[], who: Who = "c") =>
    call("PUT", "/coach/availability/rules", who, { rules });
  const NEXT_WED = "2026-12-02"; // weekday 3
  const WED_RULE = { weekday: 3, startTime: "09:00", endTime: "12:00" };

  it("non-coach gets 403 on every /coach/availability route", async () => {
    const cases: Array<[Parameters<typeof call>[0], string, object?]> = [
      ["GET", "/coach/availability/rules"],
      ["PUT", "/coach/availability/rules", { rules: [] }],
      ["GET", "/coach/availability/exceptions"],
      ["POST", "/coach/availability/exceptions", { date: NEXT_WED }],
      [
        "DELETE",
        "/coach/availability/exceptions/00000000-0000-4000-8000-000000000000",
      ],
    ];
    for (const [method, url, payload] of cases) {
      const res = await call(method, url, "s1", payload);
      expect(res.statusCode, `${method} ${url}`).toBe(403);
      expect(res.json()).toEqual({ error: "not_allowed" });
    }
  });

  it("PUT rules then GET returns them; invalid rules (overlap, 45-min step) → 400", async () => {
    const put = await putRules([WED_RULE]);
    expect(put.statusCode).toBe(200);
    expect(put.json()).toEqual({ rules: [WED_RULE], conflicts: [] });
    const got = await call("GET", "/coach/availability/rules", "c");
    expect(got.json()).toEqual({ rules: [WED_RULE], conflicts: [] });

    const overlap = await putRules([
      WED_RULE,
      { weekday: 3, startTime: "11:00", endTime: "14:00" },
    ]);
    expect(overlap.statusCode).toBe(400);
    expect(overlap.json()).toEqual({ error: "bad_request" });
    const step = await putRules([
      { weekday: 3, startTime: "09:15", endTime: "12:00" },
    ]);
    expect(step.statusCode).toBe(400);
    // failed PUT left the old rules alone
    const after = await call("GET", "/coach/availability/rules", "c");
    expect(after.json().rules).toEqual([WED_RULE]);
  });

  it("PUT rules with an extra field → 400", async () => {
    const res = await call("PUT", "/coach/availability/rules", "c", {
      rules: [],
      extra: 1,
    });
    expect(res.statusCode).toBe(400);
  });

  it("POST exception full-day and partial; one-sided time → 400; date beyond +365 → 400", async () => {
    const full = await call("POST", "/coach/availability/exceptions", "c", {
      date: NEXT_WED,
    });
    expect(full.statusCode).toBe(200);
    expect(full.json()).toEqual({
      exception: {
        id: expect.any(String),
        date: NEXT_WED,
        startTime: null,
        endTime: null,
      },
      conflicts: [],
    });
    const part = await call("POST", "/coach/availability/exceptions", "c", {
      date: NEXT_WED,
      startTime: "09:00",
      endTime: "10:30",
    });
    expect(part.statusCode).toBe(200);
    expect(part.json().exception).toMatchObject({
      startTime: "09:00",
      endTime: "10:30",
    });
    const list = await call("GET", "/coach/availability/exceptions", "c");
    expect(list.json().exceptions).toHaveLength(2);

    const bad: object[] = [
      { date: NEXT_WED, startTime: "09:00" },
      { date: NEXT_WED, endTime: "10:00" },
      { date: NEXT_WED, startTime: "09:15", endTime: "10:00" },
      { date: NEXT_WED, startTime: "10:00", endTime: "09:00" },
      { date: "2026-11-30" },
      { date: "2027-12-02" },
      { date: "2026-13-45" },
      { date: NEXT_WED, extra: 1 },
    ];
    for (const body of bad) {
      const res = await call(
        "POST",
        "/coach/availability/exceptions",
        "c",
        body,
      );
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
    }
    // +365 is allowed, +366 is not.
    const edge = await call("POST", "/coach/availability/exceptions", "c", {
      date: "2027-12-01",
    });
    expect(edge.statusCode).toBe(200);
  });

  it("POST exception reports overlapping bookings as conflicts", async () => {
    await db.execute(sql`
      insert into bookings
        (coach_user_id, student_user_id, coach_name, student_name, during,
         status, created_by)
      values (${ids.c}, ${ids.s1}, 'Coach', 'Student One',
        tstzrange('2026-12-02T02:00:00Z'::timestamptz, '2026-12-02T03:00:00Z'::timestamptz, '[)'),
        'confirmed', 'coach')`);
    const res = await call("POST", "/coach/availability/exceptions", "c", {
      date: NEXT_WED,
    });
    expect(res.json().conflicts).toEqual([
      {
        id: expect.any(String),
        studentName: "Student One",
        startsAt: "2026-12-02T02:00:00.000Z",
        status: "confirmed",
      },
    ]);
  });

  it("DELETE another coach's exception → 404", async () => {
    const created = await call("POST", "/coach/availability/exceptions", "c", {
      date: NEXT_WED,
    });
    const id = created.json().exception.id as string;
    const other = await call(
      "DELETE",
      `/coach/availability/exceptions/${id}`,
      "c2",
    );
    expect(other.statusCode).toBe(404);
    const own = await call(
      "DELETE",
      `/coach/availability/exceptions/${id}`,
      "c",
    );
    expect(own.statusCode).toBe(204);
    const again = await call(
      "DELETE",
      `/coach/availability/exceptions/${id}`,
      "c",
    );
    expect(again.statusCode).toBe(404);
  });

  it("GET /my-coach/availability returns coach null when unlinked", async () => {
    const res = await call(
      "GET",
      `/my-coach/availability?from=2026-12-01&to=2026-12-14`,
      "s1",
    );
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ coach: null, slots: [] });
  });

  it("returns slots for the linked coach within 14 days, minus exceptions and bookings", async () => {
    await link("c", "s1");
    await putRules([WED_RULE]);
    await call("POST", "/coach/availability/exceptions", "c", {
      date: "2026-12-09",
    });
    await db.execute(sql`
      insert into bookings
        (coach_user_id, student_user_id, coach_name, student_name, during,
         status, created_by)
      values (${ids.c}, ${ids.s2}, 'Coach', 'Student Two',
        tstzrange('2026-12-02T02:00:00Z'::timestamptz, '2026-12-02T03:00:00Z'::timestamptz, '[)'),
        'confirmed', 'coach')`);
    const res = await call(
      "GET",
      `/my-coach/availability?from=2026-12-01&to=2026-12-14`,
      "s1",
    );
    expect(res.statusCode).toBe(200);
    // Wed 12-02 09:00-12:00 Taipei = 01:00-04:00Z; 10:00 Taipei is booked.
    // Wed 12-09 is off.
    expect(res.json()).toEqual({
      coach: { name: "Coach", selfBookingEnabled: true },
      slots: ["2026-12-02T01:00:00.000Z", "2026-12-02T03:00:00.000Z"],
    });
  });

  it("GET /my-coach/availability excludes the student's own booking with a former coach", async () => {
    await link("c", "s1");
    await putRules([WED_RULE]);
    // s1 holds Wed 10:00 Taipei with a different (former) coach.
    await db.execute(sql`
      insert into bookings
        (coach_user_id, student_user_id, coach_name, student_name, during,
         status, created_by)
      values (${ids.c2}, ${ids.s1}, 'Coach Two', 'Student One',
        tstzrange('2026-12-02T02:00:00Z'::timestamptz, '2026-12-02T03:00:00Z'::timestamptz, '[)'),
        'confirmed', 'coach')`);
    const res = await call(
      "GET",
      `/my-coach/availability?from=2026-12-01&to=2026-12-14`,
      "s1",
    );
    const onWed = (res.json().slots as string[]).filter((s) =>
      s.startsWith("2026-12-02"),
    );
    expect(onWed).toEqual([
      "2026-12-02T01:00:00.000Z",
      "2026-12-02T03:00:00.000Z",
    ]);
  });

  it("returns empty slots and selfBookingEnabled=false when the coach turned it off", async () => {
    await link("c", "s1");
    await putRules([WED_RULE]);
    await call("GET", "/coach/settings", "c");
    await db
      .update(coachSettings)
      .set({ selfBookingEnabled: false })
      .where(eq(coachSettings.coachUserId, ids.c));
    const res = await call(
      "GET",
      `/my-coach/availability?from=2026-12-01&to=2026-12-14`,
      "s1",
    );
    expect(res.json()).toEqual({
      coach: { name: "Coach", selfBookingEnabled: false },
      slots: [],
    });
  });

  it("rejects from before today and to after today+13 with 400", async () => {
    await link("c", "s1");
    const q = (from: string, to: string) =>
      call("GET", `/my-coach/availability?from=${from}&to=${to}`, "s1");
    expect((await q("2026-11-30", "2026-12-05")).statusCode).toBe(400);
    expect((await q("2026-12-01", "2026-12-15")).statusCode).toBe(400);
    expect((await q("2026-12-05", "2026-12-04")).statusCode).toBe(400);
    expect((await q("nope", "2026-12-04")).statusCode).toBe(400);
    expect((await q("2026-12-01", "2026-12-14")).statusCode).toBe(200);
    const missing = await call("GET", "/my-coach/availability", "s1");
    expect(missing.statusCode).toBe(400);
  });

  it("my-coach/availability needs a session (401)", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/my-coach/availability?from=2026-12-01&to=2026-12-02",
    });
    expect(res.statusCode).toBe(401);
  });

  it("after unlink the student gets coach null (cannot see the old coach)", async () => {
    await link("c", "s1");
    await putRules([WED_RULE]);
    const url = `/my-coach/availability?from=2026-12-01&to=2026-12-14`;
    expect((await call("GET", url, "s1")).json().coach).not.toBeNull();
    await call("DELETE", `/coach/students/${ids.s1}`, "c");
    expect(await call("GET", url, "s1").then((r) => r.json())).toEqual({
      coach: null,
      slots: [],
    });
  });
});
