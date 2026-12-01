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

describe("my-bookings routes", () => {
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
  const setRules = (coach: Who = "c") =>
    db.insert(availabilityRules).values(
      [2, 3].map((weekday) => ({
        coachUserId: ids[coach],
        weekday,
        startTime: "09:00",
        endTime: "12:00",
      })),
    );
  const book = (startsAt: unknown, who: Who = "s1") =>
    call("POST", "/my-bookings", who, { startsAt });
  // Wed 12-02 09:00 Taipei, exactly 24h after NOW.
  const SLOT = "2026-12-02T01:00:00.000Z";
  const insertBooking = (
    coach: Who,
    student: Who,
    startIso: string,
    status = "confirmed",
  ) =>
    db.execute(sql`
      insert into bookings
        (coach_user_id, student_user_id, coach_name, student_name, during,
         status, created_by)
      values (${ids[coach]}, ${ids[student]}, 'Coach', 'Student',
        tstzrange(${startIso}::timestamptz,
          (${startIso}::timestamptz + interval '1 hour'), '[)'),
        ${status}, 'coach')`);

  it("POST books a slot (201) and GET lists it in upcoming", async () => {
    await link("c", "s1");
    await setRules();
    const res = await book(SLOT);
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({
      coachName: "Coach",
      startsAt: SLOT,
      endsAt: "2026-12-02T02:00:00.000Z",
      status: "confirmed",
      createdBy: "student",
    });
    const list = await call("GET", "/my-bookings", "s1");
    expect(list.statusCode).toBe(200);
    expect(list.json().upcoming).toHaveLength(1);
    expect(list.json().history).toEqual([]);
    expect(list.json().upcoming[0].id).toBe(res.json().id);
  });

  it("GET never returns another student's bookings", async () => {
    await link("c", "s1");
    await link("c", "s2");
    await setRules();
    expect((await book(SLOT, "s1")).statusCode).toBe(201);
    await insertBooking("c", "s1", "2026-11-20T03:00:00Z");
    const other = await call("GET", "/my-bookings", "s2");
    expect(other.statusCode).toBe(200);
    expect(other.json()).toEqual({ upcoming: [], history: [] });
  });

  it("POST same slot twice -> second is 409 slot_taken", async () => {
    await link("c", "s1");
    await link("c", "s2");
    await setRules();
    expect((await book(SLOT)).statusCode).toBe(201);
    const again = await book(SLOT);
    expect(again.statusCode).toBe(409);
    expect(again.json()).toEqual({ error: "slot_taken" });
    const other = await book(SLOT, "s2");
    expect(other.statusCode).toBe(409);
  });

  it("POST with bad startsAt formats -> 400", async () => {
    await link("c", "s1");
    await setRules();
    for (const startsAt of [
      "nope",
      "2026-12-02T01:15:00.000Z",
      "2026-12-02T01:00:30.000Z",
      "",
      12345,
      "2026-13-45T01:00:00Z",
      "2026-12-02",
      null,
    ]) {
      expect((await book(startsAt)).statusCode).toBe(400);
    }
    const extra = await call("POST", "/my-bookings", "s1", {
      startsAt: SLOT,
      coachUserId: ids.c2,
    });
    expect(extra.statusCode).toBe(400);
    const empty = await call("POST", "/my-bookings", "s1", {});
    expect(empty.statusCode).toBe(400);
  });

  it("POST valid-format start outside slots -> 409 slot_taken", async () => {
    await link("c", "s1");
    await setRules();
    for (const startsAt of [
      "2026-12-01T02:00:00.000Z", // < 2h from now
      "2026-12-02T08:00:00.000Z", // outside rules
      "2026-12-15T01:00:00.000Z", // beyond 13 days
    ]) {
      const res = await book(startsAt);
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({ error: "slot_taken" });
    }
  });

  it("POST when unlinked or self-booking off -> 403 not_allowed", async () => {
    await setRules();
    const unlinked = await book(SLOT);
    expect(unlinked.statusCode).toBe(403);
    expect(unlinked.json()).toEqual({ error: "not_allowed" });
    await link("c", "s1");
    await call("GET", "/coach/settings", "c");
    await db
      .update(coachSettings)
      .set({ selfBookingEnabled: false })
      .where(eq(coachSettings.coachUserId, ids.c));
    const off = await book(SLOT);
    expect(off.statusCode).toBe(403);
    expect(off.json()).toEqual({ error: "not_allowed" });
  });

  it("DELETE own confirmed >=24h -> 204; within 24h -> 409 too_late; other's -> 404", async () => {
    await link("c", "s1");
    await setRules();
    const created = (await book(SLOT)).json();
    const notMine = await call("DELETE", `/my-bookings/${created.id}`, "s2");
    expect(notMine.statusCode).toBe(404);
    expect(notMine.json()).toEqual({ error: "not_found" });

    await insertBooking("c", "s1", "2026-12-01T10:00:00Z");
    const [soon] = await db
      .select({ id: bookings.id })
      .from(bookings)
      .where(
        sql`lower(${bookings.during}) = '2026-12-01T10:00:00Z'::timestamptz`,
      );
    const late = await call("DELETE", `/my-bookings/${soon!.id}`, "s1");
    expect(late.statusCode).toBe(409);
    expect(late.json()).toEqual({ error: "too_late" });

    const ok = await call("DELETE", `/my-bookings/${created.id}`, "s1");
    expect(ok.statusCode).toBe(204);
    const [row] = await db
      .select()
      .from(bookings)
      .where(eq(bookings.id, created.id));
    expect(row).toMatchObject({ status: "cancelled", cancelledBy: "student" });
    expect(
      (await call("DELETE", `/my-bookings/${created.id}`, "s1")).statusCode,
    ).toBe(404);
    expect(
      (await call("DELETE", "/my-bookings/not-a-uuid", "s1")).statusCode,
    ).toBe(400);
  });

  it("unauthenticated -> 401 on all /my-bookings routes", async () => {
    const id = "00000000-0000-4000-8000-000000000000";
    for (const [method, url] of [
      ["GET", "/my-bookings"],
      ["POST", "/my-bookings"],
      ["DELETE", `/my-bookings/${id}`],
    ] as const) {
      const res = await app.inject({
        method,
        url,
        ...(method === "POST" ? { payload: { startsAt: SLOT } } : {}),
      });
      expect(res.statusCode).toBe(401);
    }
  });
  describe("invite accept/decline", () => {
    const START = "2026-12-04T11:00:00.000Z";
    const invite = async (expiresAt: string, student: Who = "s1") => {
      await db.execute(sql`
        insert into bookings
          (coach_user_id, student_user_id, coach_name, student_name, during,
           status, created_by, expires_at)
        values (${ids.c}, ${ids[student]}, 'Coach', 'Student',
          tstzrange(${START}::timestamptz,
            (${START}::timestamptz + interval '1 hour'), '[)'),
          'pending', 'coach', ${expiresAt}::timestamptz)`);
      const [row] = await db.select({ id: bookings.id }).from(bookings);
      return row!.id;
    };
    const LIVE = "2026-12-02T01:00:00.000Z";

    it("accept -> 200 confirmed; decline -> 200 declined", async () => {
      const id = await invite(LIVE);
      const ok = await call("POST", `/my-bookings/${id}/accept`, "s1");
      expect(ok.statusCode).toBe(200);
      expect(ok.json()).toMatchObject({
        id,
        status: "confirmed",
        createdBy: "coach",
        startsAt: START,
      });
      await db.delete(bookings);
      const id2 = await invite(LIVE);
      const no = await call("POST", `/my-bookings/${id2}/decline`, "s1");
      expect(no.statusCode).toBe(200);
      expect(no.json()).toMatchObject({ id: id2, status: "declined" });
    });

    it("another student's invite -> 404; bad id -> 400; unauthenticated -> 401", async () => {
      const id = await invite(LIVE);
      const other = await call("POST", `/my-bookings/${id}/accept`, "s2");
      expect(other.statusCode).toBe(404);
      expect(other.json()).toEqual({ error: "not_found" });
      const otherNo = await call("POST", `/my-bookings/${id}/decline`, "s2");
      expect(otherNo.statusCode).toBe(404);
      expect(otherNo.json()).toEqual({ error: "not_found" });
      const [row] = await db.select().from(bookings);
      expect(row).toMatchObject({ id, status: "pending" });
      expect(
        (await call("POST", "/my-bookings/not-a-uuid/decline", "s1"))
          .statusCode,
      ).toBe(400);
      expect(
        (await app.inject({ method: "POST", url: `/my-bookings/${id}/accept` }))
          .statusCode,
      ).toBe(401);
    });

    it("expired invite -> 409 invite_expired", async () => {
      for (const answer of ["accept", "decline"]) {
        await db.delete(bookings);
        const id = await invite("2026-12-01T00:00:00.000Z");
        const res = await call("POST", `/my-bookings/${id}/${answer}`, "s1");
        expect(res.statusCode).toBe(409);
        expect(res.json()).toEqual({ error: "invite_expired" });
        const [row] = await db.select().from(bookings);
        expect(row).toMatchObject({ status: "expired" });
      }
    });

    it("works with no body and no content-type", async () => {
      const id = await invite(LIVE);
      const res = await app.inject({
        method: "POST",
        url: `/my-bookings/${id}/accept`,
        headers: h.s1,
      });
      expect(res.statusCode).toBe(200);
      expect(res.headers["content-type"]).toMatch(/json/);
    });
  });
});
