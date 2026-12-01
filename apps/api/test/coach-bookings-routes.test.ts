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

describe("coach bookings routes", () => {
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
    method: "GET" | "POST" | "DELETE",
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
  const invite = (startsAt: unknown, student: Who = "s1", who: Who = "c") =>
    call("POST", "/coach/bookings", who, {
      studentUserId: ids[student],
      startsAt,
    });
  // Fri 12-04 19:00 Taipei, 3 days after NOW.
  const START = "2026-12-04T11:00:00.000Z";

  it("coach POST invite (201 pending), GET lists it, DELETE withdraws (204)", async () => {
    await link("c", "s1");
    const res = await invite(START);
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      studentUserId: ids.s1,
      studentName: "Student One",
      startsAt: START,
      endsAt: "2026-12-04T12:00:00.000Z",
      status: "pending",
      createdBy: "coach",
      expiresAt: "2026-12-02T01:00:00.000Z",
    });
    const list = await call("GET", "/coach/bookings", "c");
    expect(list.statusCode).toBe(200);
    expect(list.json().upcoming.map((b: { id: string }) => b.id)).toEqual([
      res.json().id,
    ]);
    expect(list.json().history).toEqual([]);
    const del = await call("DELETE", `/coach/bookings/${res.json().id}`, "c");
    expect(del.statusCode).toBe(204);
    const [row] = await db.select().from(bookings);
    expect(row).toMatchObject({ status: "cancelled", cancelledBy: "coach" });
    expect(
      (await call("DELETE", `/coach/bookings/${res.json().id}`, "c"))
        .statusCode,
    ).toBe(404);
  });

  it("non-coach -> 403 on every /coach/bookings route; unauthenticated -> 401", async () => {
    await link("c", "s1");
    const id = "00000000-0000-4000-8000-000000000000";
    for (const [method, url] of [
      ["GET", "/coach/bookings"],
      ["POST", "/coach/bookings"],
      ["DELETE", `/coach/bookings/${id}`],
    ] as const) {
      const res = await call(
        method,
        url,
        "s1",
        method === "POST"
          ? { studentUserId: ids.s1, startsAt: START }
          : undefined,
      );
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual({ error: "not_allowed" });
      expect((await app.inject({ method, url })).statusCode).toBe(401);
    }
    expect(await db.select().from(bookings)).toEqual([]);
  });

  it("coach A cannot DELETE coach B's booking (404) nor invite B's student (404)", async () => {
    await link("c2", "s2");
    const mine = await invite(START, "s2", "c2");
    expect(mine.statusCode).toBe(201);
    const del = await call("DELETE", `/coach/bookings/${mine.json().id}`, "c");
    expect(del.statusCode).toBe(404);
    expect(del.json()).toEqual({ error: "not_found" });
    const steal = await invite(START, "s2", "c");
    expect(steal.statusCode).toBe(404);
    expect(steal.json()).toEqual({ error: "not_found" });
    const [row] = await db.select().from(bookings);
    expect(row).toMatchObject({ status: "pending" });
    expect((await call("GET", "/coach/bookings", "c")).json()).toEqual({
      upcoming: [],
      history: [],
      changes: [],
      seenUpTo: NOW.toISOString(),
    });
  });

  it("POST bad formats -> 400; > 60 days -> 400; overlap -> 409 slot_taken", async () => {
    await link("c", "s1");
    await link("c", "s2");
    for (const startsAt of [
      "nope",
      "2026-12-04T11:15:00.000Z",
      "2026-12-04T11:00:30.000Z",
      "",
      12345,
      "2026-13-45T01:00:00Z",
      "2026-12-04",
      null,
      "2026-11-30T11:00:00.000Z", // past
      "2027-03-01T11:00:00.000Z", // > 60 days
    ]) {
      expect((await invite(startsAt)).statusCode).toBe(400);
    }
    const extra = await call("POST", "/coach/bookings", "c", {
      studentUserId: ids.s1,
      startsAt: START,
      coachUserId: ids.c2,
    });
    expect(extra.statusCode).toBe(400);
    const badId = await call("POST", "/coach/bookings", "c", {
      studentUserId: "nope",
      startsAt: START,
    });
    expect(badId.statusCode).toBe(400);
    expect(
      (await call("POST", "/coach/bookings", "c", { startsAt: START }))
        .statusCode,
    ).toBe(400);
    expect(
      (await call("DELETE", "/coach/bookings/not-a-uuid", "c")).statusCode,
    ).toBe(400);

    expect((await invite(START)).statusCode).toBe(201);
    const clash = await invite("2026-12-04T11:30:00.000Z", "s2");
    expect(clash.statusCode).toBe(409);
    expect(clash.json()).toEqual({ error: "slot_taken" });
  });
  it("POST /coach/schedule-seen sets seen_at (204); GET /coach/bookings includes changes", async () => {
    await link("c", "s1");
    const before = await call("GET", "/coach/bookings", "c");
    expect(before.json().changes).toEqual([]);
    await db.insert(coachSettings).values({
      coachUserId: ids.c,
      inviteCode: "SEENCODE",
    });
    expect((await call("POST", "/coach/schedule-seen", "c")).statusCode).toBe(
      204,
    );
    const [row] = await db.select().from(coachSettings);
    expect(row).toMatchObject({ coachUserId: ids.c, scheduleSeenAt: NOW });
    await db.insert(bookings).values({
      coachUserId: ids.c,
      studentUserId: ids.s1,
      coachName: "Coach",
      studentName: "Student One",
      during: sql`tstzrange('2026-12-04T11:00:00Z'::timestamptz, '2026-12-04T12:00:00Z'::timestamptz, '[)')`,
      status: "confirmed",
      createdBy: "student",
      createdAt: new Date("2026-12-01T00:30:00Z"),
    });
    expect((await call("GET", "/coach/bookings", "c")).json().changes).toEqual(
      [],
    );
    await db
      .update(coachSettings)
      .set({ scheduleSeenAt: new Date("2026-11-30T00:00:00Z") });
    expect((await call("GET", "/coach/bookings", "c")).json().changes).toEqual([
      {
        kind: "booked",
        studentName: "Student One",
        startsAt: START,
        at: "2026-12-01T00:30:00.000Z",
      },
    ]);
  });

  it("POST /coach/schedule-seen: non-coach 403, unauthenticated 401, no write", async () => {
    const res = await call("POST", "/coach/schedule-seen", "s1");
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: "not_allowed" });
    expect(
      (await app.inject({ method: "POST", url: "/coach/schedule-seen" }))
        .statusCode,
    ).toBe(401);
    expect(await db.select().from(coachSettings)).toEqual([]);
  });

  describe("POST /coach/schedule-seen body", () => {
    const seenAt = async () =>
      (await db.select().from(coachSettings))[0]?.scheduleSeenAt;
    beforeEach(async () => {
      await db.insert(coachSettings).values({
        coachUserId: ids.c,
        inviteCode: "SEENCODE",
        scheduleSeenAt: new Date("2026-11-30T00:00:00Z"),
      });
    });

    it("GET /coach/bookings returns seenUpTo = now", async () => {
      const res = await call("GET", "/coach/bookings", "c");
      expect(res.json().seenUpTo).toBe(NOW.toISOString());
    });

    it("accepts seenUpTo before now and sets exactly that", async () => {
      const res = await call("POST", "/coach/schedule-seen", "c", {
        seenUpTo: "2026-12-01T00:30:00.000Z",
      });
      expect(res.statusCode).toBe(204);
      expect(await seenAt()).toEqual(new Date("2026-12-01T00:30:00.000Z"));
    });

    it("clamps a future seenUpTo to now and never moves backwards", async () => {
      await call("POST", "/coach/schedule-seen", "c", {
        seenUpTo: "2099-01-01T00:00:00Z",
      });
      expect(await seenAt()).toEqual(NOW);
      await call("POST", "/coach/schedule-seen", "c", {
        seenUpTo: "2026-12-01T00:00:00Z",
      });
      expect(await seenAt()).toEqual(NOW);
    });

    it.each([
      { seenUpTo: "12345" },
      { seenUpTo: "not a date" },
      { seenUpTo: 5 },
      { seenUpTo: "2026-12-01T00:00:00Z", extra: 1 },
      { extra: 1 },
    ])("rejects bad body %j with 400, no write", async (body) => {
      const res = await call("POST", "/coach/schedule-seen", "c", body);
      expect(res.statusCode).toBe(400);
      expect(await seenAt()).toEqual(new Date("2026-11-30T00:00:00Z"));
    });
  });
});
