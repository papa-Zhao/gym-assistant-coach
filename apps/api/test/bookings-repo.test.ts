import { canStudentCancel } from "@gac/shared";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  cancelStudentBooking,
  createStudentBooking,
  getStudentBooking,
  insertStudentBooking,
  listStudentBookings,
  respondToInvite,
} from "../src/bookings/repo";
import { replaceRules } from "../src/coach/availability-repo";
import {
  getOrCreateCoachSettings,
  joinCoach,
  setSelfBooking,
} from "../src/coach/repo";
import {
  availabilityExceptions,
  availabilityRules,
  bookings,
  coachSettings,
  coachStudents,
  users,
} from "../src/db/schema";
import { requestAccountDeletion, syncUser } from "../src/users/repo";
import { createTestDb } from "./db";

// 2026-12-01 09:00 Taipei (Tuesday)
const NOW = new Date("2026-12-01T01:00:00Z");
// Wed 2026-12-02 19:00 / 20:00 / 21:00 Taipei
const SLOT_19 = "2026-12-02T11:00:00.000Z";
const SLOT_20 = "2026-12-02T12:00:00.000Z";

describe("bookings repo", () => {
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
    await replaceRules(
      t.db,
      C,
      [{ weekday: 3, startTime: "19:00", endTime: "22:00" }],
      NOW,
    );
    const { inviteCode } = await getOrCreateCoachSettings(t.db, C, NOW);
    await joinCoach(t.db, inviteCode, S1, false, NOW);
    await joinCoach(t.db, inviteCode, S2, false, NOW);
  });

  async function rawBooking(opts: {
    coach?: string;
    student?: string;
    start: string;
    status?: string;
    createdBy?: string;
    expiresAt?: string | null;
    cancelledBy?: string | null;
  }) {
    const end = new Date(Date.parse(opts.start) + 3600_000).toISOString();
    await t.db.execute(sql`
      insert into bookings
        (coach_user_id, student_user_id, coach_name, student_name, during,
         status, created_by, expires_at, cancelled_by)
      values
        (${opts.coach ?? C}, ${opts.student ?? S1}, 'Coach', 'Student One',
         tstzrange(${opts.start}::timestamptz, ${end}::timestamptz, '[)'),
         ${opts.status ?? "confirmed"}, ${opts.createdBy ?? "student"},
         ${opts.expiresAt ?? null}::timestamptz, ${opts.cancelledBy ?? null})`);
  }

  it("books a free slot as confirmed with name snapshots and created_by student", async () => {
    const r = await createStudentBooking(t.db, S1, SLOT_19, NOW);
    expect(r).toMatchObject({
      ok: true,
      booking: {
        coachName: "Coach",
        startsAt: SLOT_19,
        endsAt: "2026-12-02T12:00:00.000Z",
        status: "confirmed",
        createdBy: "student",
        cancelledBy: null,
        expiresAt: null,
      },
    });
    const [row] = await t.db.select().from(bookings);
    expect(row).toMatchObject({
      coachUserId: C,
      studentUserId: S1,
      coachName: "Coach",
      studentName: "Student One",
      status: "confirmed",
      createdBy: "student",
      expiresAt: null,
    });
  });

  it("returns no_coach when unlinked and self_booking_off when the coach disabled it", async () => {
    const S3 = (await syncUser(t.db, "US3", "Student Three")).userId;
    expect(await createStudentBooking(t.db, S3, SLOT_19, NOW)).toEqual({
      ok: false,
      reason: "no_coach",
    });
    await setSelfBooking(t.db, C, false, NOW);
    expect(await createStudentBooking(t.db, S1, SLOT_19, NOW)).toEqual({
      ok: false,
      reason: "self_booking_off",
    });
    expect(await t.db.select().from(bookings)).toHaveLength(0);
  });

  it.each(["coach", "student"])(
    "leaves no confirmed booking when the %s deletes concurrently",
    async (side) => {
      await Promise.all([
        createStudentBooking(t.db, S1, SLOT_19, NOW),
        requestAccountDeletion(
          t.db,
          side === "coach" ? C : S1,
          NOW,
          new Uint8Array(32),
        ),
      ]);
      expect(
        await t.db
          .select()
          .from(bookings)
          .where(eq(bookings.status, "confirmed")),
      ).toHaveLength(0);
    },
  );

  it.each(["coach", "student"])(
    "checks the %s account before confirming a still-linked slot",
    async (side) => {
      await t.db
        .update(users)
        .set({ status: "deleted", deletedAt: NOW })
        .where(eq(users.id, side === "coach" ? C : S1));
      expect(await createStudentBooking(t.db, S1, SLOT_19, NOW)).toEqual({
        ok: false,
        reason: "no_coach",
      });
      expect(await t.db.select().from(bookings)).toHaveLength(0);
    },
  );

  it("returns slot_taken for a start not in computed slots (not on the hour, outside rules, <2h, >13 days)", async () => {
    const taken = { ok: false, reason: "slot_taken" };
    // not on the hour
    expect(
      await createStudentBooking(t.db, S1, "2026-12-02T11:30:00.000Z", NOW),
    ).toEqual(taken);
    // outside rules (Wed 18:00 Taipei)
    expect(
      await createStudentBooking(t.db, S1, "2026-12-02T10:00:00.000Z", NOW),
    ).toEqual(taken);
    // <2h lead: now is Wed 18:30 Taipei, 19:00 is 30 minutes away
    expect(
      await createStudentBooking(
        t.db,
        S1,
        SLOT_19,
        new Date("2026-12-02T10:30:00Z"),
      ),
    ).toEqual(taken);
    // beyond the window: Wed 2026-12-16
    expect(
      await createStudentBooking(t.db, S1, "2026-12-16T11:00:00.000Z", NOW),
    ).toEqual(taken);
    expect(await t.db.select().from(bookings)).toHaveLength(0);
  });

  it("second student booking the same slot gets slot_taken (sequential)", async () => {
    expect((await createStudentBooking(t.db, S1, SLOT_19, NOW)).ok).toBe(true);
    expect(await createStudentBooking(t.db, S2, SLOT_19, NOW)).toEqual({
      ok: false,
      reason: "slot_taken",
    });
    expect(await t.db.select().from(bookings)).toHaveLength(1);
  });

  it("insertStudentBooking maps an exclusion violation (23P01) to slot_taken", async () => {
    await rawBooking({ coach: C, student: S1, start: SLOT_19 });
    const res = await insertStudentBooking(
      t.db,
      {
        coachUserId: C,
        studentUserId: S2,
        coachName: "Coach",
        studentName: "Student Two",
        startsAt: SLOT_19,
      },
      NOW,
    );
    expect(res).toBe("slot_taken");
    expect(await t.db.select().from(bookings)).toHaveLength(1);
  });

  it("insertStudentBooking returns slot_taken when the student already holds that time with another coach (student exclusion)", async () => {
    await rawBooking({ coach: C, student: S1, start: SLOT_19 });
    const res = await insertStudentBooking(
      t.db,
      {
        coachUserId: C2,
        studentUserId: S1,
        coachName: "Coach Two",
        studentName: "Student One",
        startsAt: SLOT_19,
      },
      NOW,
    );
    expect(res).toBe("slot_taken");
    expect(await t.db.select().from(bookings)).toHaveLength(1);
  });

  it("listStudentBookings reports an expired pending as expired, in history", async () => {
    await rawBooking({
      coach: C2,
      start: "2026-12-03T11:00:00Z",
      status: "pending",
      createdBy: "coach",
      expiresAt: "2026-12-01T01:00:00Z", // == now: expired
    });
    const res = await listStudentBookings(t.db, S1, NOW);
    expect(res.upcoming).toEqual([]);
    expect(res.history.map((b) => [b.startsAt, b.status])).toEqual([
      ["2026-12-03T11:00:00.000Z", "expired"],
    ]);
    // read does not write
    const rows = await t.db.select().from(bookings);
    expect(rows.every((r) => r.status === "pending")).toBe(true);
  });

  it("sweeps an expired pending so it no longer blocks the slot", async () => {
    await rawBooking({
      coach: C,
      student: S2,
      start: SLOT_19,
      status: "pending",
      createdBy: "coach",
      expiresAt: "2026-11-30T00:00:00Z",
    });
    expect((await createStudentBooking(t.db, S1, SLOT_19, NOW)).ok).toBe(true);
    const rows = await t.db.select().from(bookings);
    expect(rows.map((r) => [r.studentUserId === S2, r.status]).sort()).toEqual(
      [
        [false, "confirmed"],
        [true, "expired"],
      ].sort(),
    );
  });

  it("books on the last day of the 14-day window and rejects the day after", async () => {
    // Thu 2026-12-03 09:00 Taipei: window ends Wed 2026-12-16.
    const thu = new Date("2026-12-03T01:00:00Z");
    await replaceRules(
      t.db,
      C,
      [
        { weekday: 3, startTime: "19:00", endTime: "22:00" },
        { weekday: 4, startTime: "19:00", endTime: "22:00" },
      ],
      thu,
    );
    expect(
      await createStudentBooking(t.db, S1, "2026-12-17T11:00:00.000Z", thu),
    ).toEqual({ ok: false, reason: "slot_taken" });
    expect(
      (await createStudentBooking(t.db, S1, "2026-12-16T11:00:00.000Z", thu))
        .ok,
    ).toBe(true);
  });

  it("returns slot_taken when the student already holds that time with a former coach", async () => {
    await rawBooking({ coach: C2, student: S1, start: SLOT_19 });
    expect(await createStudentBooking(t.db, S1, SLOT_19, NOW)).toEqual({
      ok: false,
      reason: "slot_taken",
    });
    // a different free slot still works
    expect((await createStudentBooking(t.db, S1, SLOT_20, NOW)).ok).toBe(true);
  });

  it("listStudentBookings splits upcoming (holding, future) and history (newest first, max 20)", async () => {
    // upcoming: confirmed future, live pending
    await rawBooking({ coach: C, start: "2026-12-02T11:00:00Z" });
    await rawBooking({
      coach: C2,
      start: "2026-12-03T11:00:00Z",
      status: "pending",
      createdBy: "coach",
      expiresAt: "2026-12-02T00:00:00Z",
    });
    // history: expired pending, past confirmed, cancelled, declined
    await rawBooking({
      coach: C2,
      start: "2026-12-04T11:00:00Z",
      status: "pending",
      createdBy: "coach",
      expiresAt: "2026-11-30T00:00:00Z",
    });
    await rawBooking({ coach: C, start: "2026-11-20T11:00:00Z" });
    await rawBooking({
      coach: C,
      start: "2026-12-05T11:00:00Z",
      status: "cancelled",
      cancelledBy: "student",
    });
    await rawBooking({
      coach: C2,
      start: "2026-12-06T11:00:00Z",
      status: "declined",
      createdBy: "coach",
    });
    // someone else's booking is never listed
    await rawBooking({ coach: C, student: S2, start: "2026-12-07T11:00:00Z" });

    const res = await listStudentBookings(t.db, S1, NOW);
    expect(res.upcoming.map((b) => [b.startsAt, b.status])).toEqual([
      ["2026-12-02T11:00:00.000Z", "confirmed"],
      ["2026-12-03T11:00:00.000Z", "pending"],
    ]);
    expect(res.upcoming[1]?.expiresAt).toBe("2026-12-02T00:00:00.000Z");
    expect(res.history.map((b) => b.startsAt)).toEqual([
      "2026-12-06T11:00:00.000Z",
      "2026-12-05T11:00:00.000Z",
      "2026-12-04T11:00:00.000Z",
      "2026-11-20T11:00:00.000Z",
    ]);
    expect(res.history[1]).toMatchObject({
      status: "cancelled",
      cancelledBy: "student",
    });

    for (let i = 0; i < 25; i++) {
      await rawBooking({
        coach: C,
        start: new Date(
          Date.parse("2026-10-01T00:00:00Z") + i * 3600_000 * 2,
        ).toISOString(),
      });
    }
    const big = await listStudentBookings(t.db, S1, NOW);
    expect(big.history).toHaveLength(20);
    expect(big.history[0]?.startsAt).toBe("2026-12-06T11:00:00.000Z");
  });

  async function bookedId(start = "2026-12-03T11:00:00Z", student = S1) {
    await rawBooking({ coach: C, student, start });
    const rows = await t.db
      .select({ id: bookings.id })
      .from(bookings)
      .where(eq(bookings.studentUserId, student));
    return rows[0]!.id;
  }

  it("cancel: confirmed ≥24h ahead → cancelled with cancelled_by student", async () => {
    const id = await bookedId("2026-12-03T11:00:00Z");
    expect(await cancelStudentBooking(t.db, S1, id, NOW)).toMatchObject({
      result: "cancelled",
    });
    const [row] = await t.db.select().from(bookings);
    expect(row).toMatchObject({ status: "cancelled", cancelledBy: "student" });
    expect(row?.cancelledAt).toBeInstanceOf(Date);
    // the slot is free again
    expect(await createStudentBooking(t.db, S2, SLOT_19, NOW)).toMatchObject({
      ok: true,
    });
  });

  it("cancel: exactly 24h ahead is allowed; 23h59m → too_late", async () => {
    const id = await bookedId("2026-12-02T01:00:00Z"); // NOW + 24h exactly
    expect(await cancelStudentBooking(t.db, S1, id, NOW)).toMatchObject({
      result: "cancelled",
    });
    await t.db.delete(bookings);
    const id2 = await bookedId("2026-12-02T00:59:00Z"); // NOW + 23h58m
    expect(await cancelStudentBooking(t.db, S1, id2, NOW)).toMatchObject({
      result: "too_late",
    });
    const [row] = await t.db.select().from(bookings);
    expect(row?.status).toBe("confirmed");
  });

  it("cancel: someone else's booking, already cancelled, or pending → not_found", async () => {
    const other = await bookedId("2026-12-03T11:00:00Z", S2);
    expect(await cancelStudentBooking(t.db, S1, other, NOW)).toMatchObject({
      result: "not_found",
    });
    expect(await cancelStudentBooking(t.db, S2, other, NOW)).toMatchObject({
      result: "cancelled",
    });
    expect(await cancelStudentBooking(t.db, S2, other, NOW)).toMatchObject({
      result: "not_found",
    });
    await rawBooking({
      coach: C,
      start: "2026-12-04T11:00:00Z",
      status: "pending",
      createdBy: "coach",
      expiresAt: "2026-12-03T00:00:00Z",
    });
    const [pending] = await t.db
      .select({ id: bookings.id })
      .from(bookings)
      .where(eq(bookings.status, "pending"));
    expect(
      await cancelStudentBooking(t.db, S1, pending!.id, NOW),
    ).toMatchObject({ result: "not_found" });
    expect(
      await cancelStudentBooking(
        t.db,
        S1,
        "00000000-0000-0000-0000-000000000000",
        NOW,
      ),
    ).toMatchObject({ result: "not_found" });
  });

  it("canStudentCancel matches the 24h rule", () => {
    const at = (iso: string) => ({
      status: "confirmed" as const,
      startsAt: iso,
    });
    expect(canStudentCancel(at("2026-12-02T01:00:00Z"), NOW)).toBe(true);
    expect(canStudentCancel(at("2026-12-02T00:59:59Z"), NOW)).toBe(false);
    expect(
      canStudentCancel(
        { status: "pending", startsAt: "2026-12-10T00:00:00Z" },
        NOW,
      ),
    ).toBe(false);
    expect(
      canStudentCancel(
        { status: "cancelled", startsAt: "2026-12-10T00:00:00Z" },
        NOW,
      ),
    ).toBe(false);
  });
  describe("getStudentBooking", () => {
    it("returns own booking, null for another student's or unknown id", async () => {
      await rawBooking({ start: "2026-12-04T11:00:00.000Z" });
      const [b] = await t.db.select().from(bookings);
      expect(await getStudentBooking(t.db, S1, b!.id, NOW)).toMatchObject({
        id: b!.id,
        coachName: "Coach",
        status: "confirmed",
        startsAt: "2026-12-04T11:00:00.000Z",
      });
      expect(await getStudentBooking(t.db, S2, b!.id, NOW)).toBeNull();
      expect(
        await getStudentBooking(
          t.db,
          S1,
          "00000000-0000-4000-8000-000000000000",
          NOW,
        ),
      ).toBeNull();
    });
  });

  describe("respondToInvite", () => {
    const START = "2026-12-04T11:00:00.000Z";

    it("accept → confirmed with responded_at; decline → declined", async () => {
      await rawBooking({
        start: START,
        status: "pending",
        createdBy: "coach",
        expiresAt: "2026-12-02T01:00:00.000Z",
      });
      const [b] = await t.db.select().from(bookings);
      expect(await respondToInvite(t.db, S1, b!.id, "accept", NOW)).toBe(
        "confirmed",
      );
      const [after] = await t.db.select().from(bookings);
      expect(after).toMatchObject({ status: "confirmed" });
      expect(after!.respondedAt).toEqual(NOW);
      expect(after!.updatedAt).toEqual(NOW);

      await t.db.delete(bookings);
      await rawBooking({
        start: START,
        status: "pending",
        createdBy: "coach",
        expiresAt: "2026-12-02T01:00:00.000Z",
      });
      const [d] = await t.db.select().from(bookings);
      expect(await respondToInvite(t.db, S1, d!.id, "decline", NOW)).toBe(
        "declined",
      );
      const [declined] = await t.db.select().from(bookings);
      expect(declined).toMatchObject({ status: "declined" });
      expect(declined!.respondedAt).toEqual(NOW);
    });

    it("at expires_at == now → invite_expired and row becomes expired", async () => {
      await rawBooking({
        start: START,
        status: "pending",
        createdBy: "coach",
        expiresAt: NOW.toISOString(),
      });
      const [b] = await t.db.select().from(bookings);
      expect(await respondToInvite(t.db, S1, b!.id, "accept", NOW)).toBe(
        "invite_expired",
      );
      const [after] = await t.db.select().from(bookings);
      expect(after!.status).toBe("expired");
    });

    it("someone else's / confirmed / declined booking → not_found", async () => {
      const pendingOpts = {
        start: START,
        status: "pending",
        createdBy: "coach",
        expiresAt: "2026-12-02T01:00:00.000Z",
      };
      await rawBooking(pendingOpts);
      const [mine] = await t.db.select().from(bookings);
      expect(await respondToInvite(t.db, S2, mine!.id, "accept", NOW)).toBe(
        "not_found",
      );
      expect(
        await respondToInvite(
          t.db,
          S1,
          "00000000-0000-0000-0000-000000000000",
          "accept",
          NOW,
        ),
      ).toBe("not_found");
      for (const status of ["confirmed", "declined"]) {
        await t.db.update(bookings).set({ status });
        expect(await respondToInvite(t.db, S1, mine!.id, "accept", NOW)).toBe(
          "not_found",
        );
      }
    });
  });
});
