import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  cancelByCoach,
  createCoachInvite,
  listCoachBookings,
} from "../src/bookings/coach-repo";
import { replaceRules } from "../src/coach/availability-repo";
import { getOrCreateCoachSettings, joinCoach } from "../src/coach/repo";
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

// 2026-12-01 09:00 Taipei (Tuesday)
const NOW = new Date("2026-12-01T01:00:00Z");
const IN_3_DAYS = "2026-12-04T11:00:00.000Z";
const IN_5_HOURS = "2026-12-01T06:00:00.000Z";

describe("coach bookings repo", () => {
  let t: Awaited<ReturnType<typeof createTestDb>>;
  let C: string;
  let C2: string;
  let S1: string;
  let S2: string;
  let S3: string;

  beforeAll(async () => {
    t = await createTestDb();
    C = (await syncUser(t.db, "UC", "Coach")).userId;
    C2 = (await syncUser(t.db, "UC2", "Coach Two")).userId;
    S1 = (await syncUser(t.db, "US1", "Student One")).userId;
    S2 = (await syncUser(t.db, "US2", "Student Two")).userId;
    S3 = (await syncUser(t.db, "US3", "Student Three")).userId;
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
  }) {
    const end = new Date(Date.parse(opts.start) + 3600_000).toISOString();
    const res = (await t.db.execute(sql`
      insert into bookings
        (coach_user_id, student_user_id, coach_name, student_name, during,
         status, created_by, expires_at)
      values
        (${opts.coach ?? C}, ${opts.student ?? S1}, 'Coach', 'Student One',
         tstzrange(${opts.start}::timestamptz, ${end}::timestamptz, '[)'),
         ${opts.status ?? "confirmed"}, ${opts.createdBy ?? "coach"},
         ${opts.expiresAt ?? null}::timestamptz)
      returning id`)) as unknown as { rows: { id: string }[] };
    return res.rows[0]!.id;
  }

  it("creates a pending invite with expires_at = created+24h for a lesson 3 days out", async () => {
    const r = await createCoachInvite(t.db, C, S1, IN_3_DAYS, NOW);
    expect(r).toMatchObject({
      ok: true,
      booking: {
        studentUserId: S1,
        studentName: "Student One",
        startsAt: IN_3_DAYS,
        endsAt: "2026-12-04T12:00:00.000Z",
        status: "pending",
        createdBy: "coach",
        cancelledBy: null,
        expiresAt: "2026-12-02T01:00:00.000Z",
      },
    });
    const [row] = await t.db.select().from(bookings);
    expect(row).toMatchObject({
      coachName: "Coach",
      studentName: "Student One",
      status: "pending",
      createdBy: "coach",
    });
  });

  it("expires_at = lesson start when the lesson is in 5 hours", async () => {
    const r = await createCoachInvite(t.db, C, S1, IN_5_HOURS, NOW);
    expect(r).toMatchObject({
      ok: true,
      booking: { expiresAt: IN_5_HOURS },
    });
  });

  it("rejects a non-student or unlinked student (not_student) and off-grid/past/>60 days (out_of_range)", async () => {
    expect(await createCoachInvite(t.db, C, S3, IN_3_DAYS, NOW)).toEqual({
      ok: false,
      reason: "not_student",
    });
    await t.db
      .update(coachStudents)
      .set({ unlinkedAt: NOW })
      .where(eq(coachStudents.studentUserId, S2));
    expect(await createCoachInvite(t.db, C, S2, IN_3_DAYS, NOW)).toEqual({
      ok: false,
      reason: "not_student",
    });
    for (const bad of [
      "2026-12-04T11:15:00.000Z", // off grid
      "2026-12-01T01:00:00.000Z", // == now
      "2026-11-30T11:00:00.000Z", // past
      "2027-01-31T11:00:00.000Z", // Taipei 2027-01-31 > today+60 (01-30)
      "garbage",
    ]) {
      expect(await createCoachInvite(t.db, C, S1, bad, NOW)).toEqual({
        ok: false,
        reason: "out_of_range",
      });
    }
    // exactly today+60 Taipei (2027-01-30) is allowed
    expect(
      await createCoachInvite(t.db, C, S1, "2027-01-30T11:00:00.000Z", NOW),
    ).toMatchObject({ ok: true });
    expect(await t.db.select().from(bookings)).toHaveLength(1);
  });

  it("not bound by weekly rules or the 2h lead: 1h from now outside rules succeeds", async () => {
    const r = await createCoachInvite(
      t.db,
      C,
      S1,
      "2026-12-01T02:00:00.000Z",
      NOW,
    );
    expect(r).toMatchObject({ ok: true });
  });

  it("slot_taken when the coach already holds the time or the student holds it with another coach", async () => {
    await rawBooking({ student: S2, start: IN_3_DAYS });
    expect(await createCoachInvite(t.db, C, S1, IN_3_DAYS, NOW)).toEqual({
      ok: false,
      reason: "slot_taken",
    });
    // overlapping by 30 minutes
    expect(
      await createCoachInvite(t.db, C, S1, "2026-12-04T11:30:00.000Z", NOW),
    ).toEqual({ ok: false, reason: "slot_taken" });
    const other = "2026-12-05T11:00:00.000Z";
    await rawBooking({ coach: C2, student: S1, start: other });
    expect(await createCoachInvite(t.db, C, S1, other, NOW)).toEqual({
      ok: false,
      reason: "slot_taken",
    });
  });

  it("an expired pending at the same time is swept and the invite succeeds", async () => {
    await rawBooking({
      student: S2,
      start: IN_3_DAYS,
      status: "pending",
      expiresAt: "2026-12-01T00:00:00.000Z",
    });
    expect(await createCoachInvite(t.db, C, S1, IN_3_DAYS, NOW)).toMatchObject({
      ok: true,
    });
    const rows = await t.db.select().from(bookings);
    expect(rows.map((r) => r.status).sort()).toEqual(["expired", "pending"]);
  });

  it("listCoachBookings: upcoming holding+future ascending; history newest first max 30; stale pending reported expired", async () => {
    const later = await rawBooking({ start: "2026-12-06T11:00:00.000Z" });
    const sooner = await rawBooking({
      student: S2,
      start: "2026-12-04T11:00:00.000Z",
      status: "pending",
      expiresAt: "2026-12-02T01:00:00.000Z",
    });
    const stale = await rawBooking({
      student: S2,
      start: "2026-12-08T11:00:00.000Z",
      status: "pending",
      expiresAt: "2026-12-01T00:00:00.000Z",
    });
    const past = await rawBooking({ start: "2026-11-20T11:00:00.000Z" });
    const cancelled = await rawBooking({
      start: "2026-12-10T11:00:00.000Z",
      status: "cancelled",
    });
    await rawBooking({ coach: C2, start: "2026-12-05T11:00:00.000Z" });

    const r = await listCoachBookings(t.db, C, NOW);
    expect(r.upcoming.map((b) => b.id)).toEqual([sooner, later]);
    expect(r.upcoming[0]).toMatchObject({
      status: "pending",
      studentUserId: S2,
    });
    expect(r.history.map((b) => b.id)).toEqual([cancelled, stale, past]);
    expect(r.history[1]!.status).toBe("expired");
  });

  it("listCoachBookings caps history at 30", async () => {
    for (let i = 0; i < 32; i++) {
      await rawBooking({
        start: new Date(
          Date.parse("2026-10-01T00:00:00Z") + i * 86400_000,
        ).toISOString(),
      });
    }
    const r = await listCoachBookings(t.db, C, NOW);
    expect(r.history).toHaveLength(30);
    expect(r.upcoming).toHaveLength(0);
  });

  it("cancelByCoach: pending → cancelled (withdraw), confirmed 1h ahead → cancelled, started lesson → not_found, other coach's → not_found", async () => {
    const pending = await rawBooking({
      start: IN_3_DAYS,
      status: "pending",
      expiresAt: "2026-12-02T01:00:00.000Z",
    });
    expect(await cancelByCoach(t.db, C, pending, NOW)).toMatchObject({
      result: "cancelled",
    });
    const [p] = await t.db
      .select()
      .from(bookings)
      .where(eq(bookings.id, pending));
    expect(p).toMatchObject({ status: "cancelled", cancelledBy: "coach" });
    expect(p!.cancelledAt).not.toBeNull();

    const soon = await rawBooking({
      student: S2,
      start: "2026-12-01T02:00:00.000Z",
    });
    expect(await cancelByCoach(t.db, C, soon, NOW)).toMatchObject({
      result: "cancelled",
    });

    const started = await rawBooking({ start: "2026-11-30T11:00:00.000Z" });
    expect(await cancelByCoach(t.db, C, started, NOW)).toMatchObject({
      result: "not_found",
    });

    const theirs = await rawBooking({ coach: C2, start: IN_3_DAYS });
    expect(await cancelByCoach(t.db, C, theirs, NOW)).toMatchObject({
      result: "not_found",
    });

    // already cancelled
    expect(await cancelByCoach(t.db, C, pending, NOW)).toMatchObject({
      result: "not_found",
    });
  });

  it("cancelByCoach: expired-but-unswept pending → not_found and row unchanged", async () => {
    const id = await rawBooking({
      start: IN_3_DAYS,
      status: "pending",
      expiresAt: NOW.toISOString(),
    });
    expect(await cancelByCoach(t.db, C, id, NOW)).toMatchObject({
      result: "not_found",
    });
    const [row] = await t.db.select().from(bookings).where(eq(bookings.id, id));
    expect(row).toMatchObject({ status: "pending", cancelledBy: null });
    expect(row!.cancelledAt).toBeNull();
  });
});
