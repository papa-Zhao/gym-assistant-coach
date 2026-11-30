import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  addException,
  deleteException,
  getBusy,
  getRules,
  getStudentCoach,
  listExceptions,
  replaceRules,
} from "../src/coach/availability-repo";
import { joinCoach, setSelfBooking } from "../src/coach/repo";
import {
  availabilityExceptions,
  availabilityRules,
  bookings,
  coachSettings,
  coachStudents,
  users,
} from "../src/db/schema";
import { syncUser } from "../src/users/repo";
import { createTestDb } from "./db";

// 2026-12-01 08:00 Taipei
const NOW = new Date("2026-12-01T00:00:00Z");

describe("availability repo", () => {
  let t: Awaited<ReturnType<typeof createTestDb>>;
  let C: string;
  let C2: string;
  let S1: string;
  let S2: string;

  beforeAll(async () => {
    t = await createTestDb();
    C = (await syncUser(t.db, "UC", "Coach")).userId;
    C2 = (await syncUser(t.db, "UC2", "Coach Two")).userId;
    S1 = (await syncUser(t.db, "US1", "Student One")).userId;
    S2 = (await syncUser(t.db, "US2", "Student Two")).userId;
    for (const id of [C, C2]) {
      await t.db.update(users).set({ role: "coach" }).where(eq(users.id, id));
    }
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(async () => {
    await t.db.delete(bookings);
    await t.db.delete(availabilityRules);
    await t.db.delete(availabilityExceptions);
    await t.db.delete(coachStudents);
    await t.db.delete(coachSettings);
    await t.db.update(users).set({ status: "active", deletedAt: null });
  });

  async function insertBooking(opts: {
    coach?: string;
    student?: string;
    start: string;
    end: string;
    status?: string;
    createdBy?: string;
    expiresAt?: string | null;
  }) {
    await t.db.execute(sql`
      insert into bookings
        (coach_user_id, student_user_id, coach_name, student_name, during,
         status, created_by, expires_at)
      values
        (${opts.coach ?? C}, ${opts.student ?? S1}, 'Coach', 'Student One',
         tstzrange(${opts.start}::timestamptz, ${opts.end}::timestamptz, '[)'),
         ${opts.status ?? "confirmed"}, ${opts.createdBy ?? "student"},
         ${opts.expiresAt ?? null}::timestamptz)`);
  }

  it("replaceRules replaces the whole week and getRules returns HH:MM sorted", async () => {
    await replaceRules(
      t.db,
      C,
      [
        { weekday: 3, startTime: "09:00", endTime: "12:00" },
        { weekday: 1, startTime: "14:00", endTime: "18:00" },
        { weekday: 1, startTime: "09:30", endTime: "12:00" },
      ],
      NOW,
    );
    expect(await getRules(t.db, C)).toEqual([
      { weekday: 1, startTime: "09:30", endTime: "12:00" },
      { weekday: 1, startTime: "14:00", endTime: "18:00" },
      { weekday: 3, startTime: "09:00", endTime: "12:00" },
    ]);
    await replaceRules(
      t.db,
      C,
      [{ weekday: 5, startTime: "10:00", endTime: "11:00" }],
      NOW,
    );
    expect(await getRules(t.db, C)).toEqual([
      { weekday: 5, startTime: "10:00", endTime: "11:00" },
    ]);
    expect(await getRules(t.db, C2)).toEqual([]);
  });

  it("replaceRules stores and returns 24:00", async () => {
    await replaceRules(
      t.db,
      C,
      [{ weekday: 2, startTime: "20:00", endTime: "24:00" }],
      NOW,
    );
    expect(await getRules(t.db, C)).toEqual([
      { weekday: 2, startTime: "20:00", endTime: "24:00" },
    ]);
  });

  it("replaceRules returns future student-made bookings outside the new rules, ignores coach-made and past ones", async () => {
    // 2026-12-07 is a Monday (weekday 1). 10:00 Taipei = 02:00Z.
    await insertBooking({
      start: "2026-12-07T02:00:00Z",
      end: "2026-12-07T03:00:00Z",
    }); // inside
    await insertBooking({
      student: S2,
      start: "2026-12-08T02:00:00Z",
      end: "2026-12-08T03:00:00Z",
      status: "pending",
      expiresAt: "2026-12-05T00:00:00Z",
    }); // Tuesday, outside
    await insertBooking({
      start: "2026-12-09T02:00:00Z",
      end: "2026-12-09T03:00:00Z",
      createdBy: "coach",
    }); // coach-made, outside: ignored
    await insertBooking({
      start: "2026-11-30T02:00:00Z",
      end: "2026-11-30T03:00:00Z",
    }); // past, outside: ignored
    const conflicts = await replaceRules(
      t.db,
      C,
      [{ weekday: 1, startTime: "09:00", endTime: "12:00" }],
      NOW,
    );
    expect(conflicts).toEqual([
      {
        id: expect.any(String),
        studentName: "Student One",
        startsAt: "2026-12-08T02:00:00.000Z",
        status: "pending",
      },
    ]);
  });

  it("listExceptions hides past dates", async () => {
    await addException(
      t.db,
      C,
      { date: "2026-11-30", startTime: null, endTime: null },
      NOW,
    );
    await addException(
      t.db,
      C,
      { date: "2026-12-05", startTime: "10:00", endTime: "12:00" },
      NOW,
    );
    await addException(
      t.db,
      C,
      { date: "2026-12-01", startTime: null, endTime: null },
      NOW,
    );
    const list = await listExceptions(t.db, C, "2026-12-01");
    expect(list.map((e) => [e.date, e.startTime, e.endTime])).toEqual([
      ["2026-12-01", null, null],
      ["2026-12-05", "10:00", "12:00"],
    ]);
  });

  it("addException returns overlapping future bookings regardless of creator", async () => {
    await insertBooking({
      start: "2026-12-05T02:00:00Z", // 10:00-11:00 Taipei
      end: "2026-12-05T03:00:00Z",
      createdBy: "coach",
    });
    await insertBooking({
      student: S2,
      start: "2026-12-05T06:00:00Z", // 14:00-15:00 Taipei, outside
      end: "2026-12-05T07:00:00Z",
    });
    const r = await addException(
      t.db,
      C,
      { date: "2026-12-05", startTime: "10:30", endTime: "12:00" },
      NOW,
    );
    expect(r.exception).toMatchObject({
      date: "2026-12-05",
      startTime: "10:30",
      endTime: "12:00",
    });
    expect(r.conflicts.map((c) => c.startsAt)).toEqual([
      "2026-12-05T02:00:00.000Z",
    ]);

    const whole = await addException(
      t.db,
      C,
      { date: "2026-12-05", startTime: null, endTime: null },
      NOW,
    );
    expect(whole.conflicts).toHaveLength(2);
  });

  it("deleteException only deletes the caller's own exception", async () => {
    const { exception } = await addException(
      t.db,
      C,
      { date: "2026-12-05", startTime: null, endTime: null },
      NOW,
    );
    expect(await deleteException(t.db, C2, exception.id)).toBe(false);
    expect(await listExceptions(t.db, C, "2026-12-01")).toHaveLength(1);
    expect(await deleteException(t.db, C, exception.id)).toBe(true);
    expect(await deleteException(t.db, C, exception.id)).toBe(false);
    expect(await listExceptions(t.db, C, "2026-12-01")).toHaveLength(0);
  });

  it("getBusy includes confirmed and unexpired pending, excludes expired pending and cancelled", async () => {
    const h = (n: number) => `2026-12-03T0${n}:00:00Z`;
    await insertBooking({ start: h(1), end: h(2) }); // confirmed
    await insertBooking({
      student: S2,
      start: h(2),
      end: h(3),
      status: "pending",
      expiresAt: "2026-12-02T00:00:00Z",
    }); // unexpired pending
    await insertBooking({
      start: h(3),
      end: h(4),
      status: "pending",
      expiresAt: "2026-11-30T00:00:00Z",
    }); // expired pending
    await insertBooking({ start: h(4), end: h(5), status: "cancelled" });
    await insertBooking({ start: h(6), end: h(7) }); // outside range
    await insertBooking({ coach: C2, student: S2, start: h(1), end: h(2) }); // other coach
    expect(
      await getBusy(
        t.db,
        C,
        "2026-12-03T00:00:00Z",
        "2026-12-03T05:00:00Z",
        NOW,
      ),
    ).toEqual([
      { start: "2026-12-03T01:00:00.000Z", end: "2026-12-03T02:00:00.000Z" },
      { start: "2026-12-03T02:00:00.000Z", end: "2026-12-03T03:00:00.000Z" },
    ]);
  });

  it("getStudentCoach returns null when unlinked or coach deleted", async () => {
    expect(await getStudentCoach(t.db, S1)).toBeNull();
    const { getOrCreateCoachSettings } = await import("../src/coach/repo");
    const { inviteCode } = await getOrCreateCoachSettings(t.db, C, NOW);
    await joinCoach(t.db, inviteCode, S1, false, NOW);
    expect(await getStudentCoach(t.db, S1)).toEqual({
      coachUserId: C,
      coachName: "Coach",
      selfBookingEnabled: true,
    });
    await setSelfBooking(t.db, C, false, NOW);
    expect(await getStudentCoach(t.db, S1)).toMatchObject({
      selfBookingEnabled: false,
    });
    await t.db.update(users).set({ status: "deleted" }).where(eq(users.id, C));
    expect(await getStudentCoach(t.db, S1)).toBeNull();
    await t.db.update(users).set({ status: "active" }).where(eq(users.id, C));
    await t.db
      .update(coachStudents)
      .set({ unlinkedAt: NOW })
      .where(eq(coachStudents.studentUserId, S1));
    expect(await getStudentCoach(t.db, S1)).toBeNull();
  });
});
