import { SCHEDULE_CHANGES_LIMIT } from "@gac/shared";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  cancelByCoach,
  createCoachInvite,
  listCoachBookings,
  listScheduleChanges,
  markScheduleSeen,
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

  // Production uses postgres-js, whose execute() resolves to the rows array;
  // PGlite resolves to { rows }.
  it("reads schedule changes from a postgres-js shaped execute result", async () => {
    await getOrCreateCoachSettings(t.db, C, NOW);
    await markScheduleSeen(t.db, C, NOW);
    await rawBooking({ start: IN_3_DAYS, createdBy: "student" });
    const arrayDb = new Proxy(t.db, {
      get(target, prop) {
        if (prop === "execute") {
          return async (query: Parameters<typeof target.execute>[0]) =>
            ((await target.execute(query)) as unknown as { rows: unknown[] })
              .rows;
        }
        const value = Reflect.get(target, prop) as unknown;
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const later = new Date(NOW.getTime() + 3600_000);
    await t.db.update(bookings).set({ createdAt: later });
    const changes = await listScheduleChanges(arrayDb, C, later);
    expect(changes).toMatchObject([{ kind: "booked", startsAt: IN_3_DAYS }]);
  });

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
  describe("schedule changes", () => {
    const SEEN = new Date("2026-11-30T00:00:00Z");
    const iso = (ms: number) => new Date(ms).toISOString();
    const at = (hours: number) => iso(SEEN.getTime() + hours * 3_600_000);

    async function change(opts: {
      coach?: string;
      student?: string;
      name?: string;
      start?: string;
      status: string;
      createdBy: string;
      createdAt?: string;
      respondedAt?: string;
      cancelledAt?: string;
      cancelledBy?: string;
      expiresAt?: string;
    }) {
      const start = opts.start ?? IN_3_DAYS;
      const end = iso(Date.parse(start) + 3600_000);
      await t.db.execute(sql`
        insert into bookings
          (coach_user_id, student_user_id, coach_name, student_name, during,
           status, created_by, cancelled_by, expires_at, created_at,
           updated_at, responded_at, cancelled_at)
        values
          (${opts.coach ?? C}, ${opts.student ?? S1}, 'Coach',
           ${opts.name ?? "Student One"},
           tstzrange(${start}::timestamptz, ${end}::timestamptz, '[)'),
           ${opts.status}, ${opts.createdBy}, ${opts.cancelledBy ?? null},
           ${opts.expiresAt ?? null}::timestamptz,
           ${opts.createdAt ?? at(-48)}::timestamptz,
           ${opts.createdAt ?? at(-48)}::timestamptz,
           ${opts.respondedAt ?? null}::timestamptz,
           ${opts.cancelledAt ?? null}::timestamptz)`);
    }
    const seen = (when: Date | null, coach = C) =>
      t.db
        .update(coachSettings)
        .set({ scheduleSeenAt: when })
        .where(eq(coachSettings.coachUserId, coach));

    it("no schedule_seen_at -> changes is []", async () => {
      await change({
        status: "confirmed",
        createdBy: "student",
        createdAt: at(1),
      });
      expect(await listScheduleChanges(t.db, C, NOW)).toEqual([]);
      expect((await listCoachBookings(t.db, C, NOW)).changes).toEqual([]);
    });

    it("no coach_settings row -> []", async () => {
      await t.db.delete(coachSettings);
      expect(await listScheduleChanges(t.db, C, NOW)).toEqual([]);
    });

    it("lists booked/accepted/declined/student_cancelled after seen, newest first", async () => {
      await seen(SEEN);
      await change({
        name: "A",
        status: "confirmed",
        createdBy: "student",
        createdAt: at(1),
      });
      await change({
        name: "B",
        status: "confirmed",
        createdBy: "coach",
        respondedAt: at(2),
        start: "2026-12-05T11:00:00.000Z",
      });
      await change({
        name: "D",
        status: "declined",
        createdBy: "coach",
        respondedAt: at(3),
        start: "2026-12-06T11:00:00.000Z",
      });
      await change({
        name: "E",
        status: "cancelled",
        createdBy: "student",
        cancelledBy: "student",
        createdAt: at(-5),
        cancelledAt: at(4),
        start: "2026-12-07T11:00:00.000Z",
      });
      expect(await listScheduleChanges(t.db, C, NOW)).toEqual([
        {
          kind: "student_cancelled",
          studentName: "E",
          startsAt: "2026-12-07T11:00:00.000Z",
          at: at(4),
        },
        {
          kind: "declined",
          studentName: "D",
          startsAt: "2026-12-06T11:00:00.000Z",
          at: at(3),
        },
        {
          kind: "accepted",
          studentName: "B",
          startsAt: "2026-12-05T11:00:00.000Z",
          at: at(2),
        },
        { kind: "booked", studentName: "A", startsAt: IN_3_DAYS, at: at(1) },
      ]);
    });

    it("an event exactly at schedule_seen_at is not a change", async () => {
      await seen(SEEN);
      await change({
        status: "confirmed",
        createdBy: "student",
        createdAt: SEEN.toISOString(),
      });
      await change({
        status: "declined",
        createdBy: "coach",
        respondedAt: SEEN.toISOString(),
        start: "2026-12-05T11:00:00.000Z",
      });
      await change({
        status: "cancelled",
        createdBy: "student",
        cancelledBy: "student",
        cancelledAt: SEEN.toISOString(),
        start: "2026-12-06T11:00:00.000Z",
      });
      await change({
        status: "expired",
        createdBy: "coach",
        expiresAt: SEEN.toISOString(),
        start: "2026-12-07T11:00:00.000Z",
      });
      expect(await listScheduleChanges(t.db, C, NOW)).toEqual([]);
    });

    it("a pending that lapsed after seen (still pending in DB) is listed as expired; one not yet lapsed is not", async () => {
      await seen(SEEN);
      await change({
        status: "pending",
        createdBy: "coach",
        expiresAt: at(5),
        // updated_at is creation time, not expiry time.
      });
      await change({
        status: "expired",
        createdBy: "coach",
        expiresAt: at(6),
        start: "2026-12-05T11:00:00.000Z",
      });
      await change({
        status: "pending",
        createdBy: "coach",
        expiresAt: "2026-12-02T01:00:00.000Z",
        start: "2026-12-06T11:00:00.000Z",
      });
      const kinds = await listScheduleChanges(t.db, C, NOW);
      expect(kinds.map((c) => [c.kind, c.at])).toEqual([
        ["expired", at(6)],
        ["expired", at(5)],
      ]);
    });

    it("only the coach's own bookings", async () => {
      await seen(SEEN);
      await change({
        coach: C2,
        status: "confirmed",
        createdBy: "student",
        createdAt: at(1),
      });
      expect(await listScheduleChanges(t.db, C, NOW)).toEqual([]);
    });

    it("caps at 20", async () => {
      await seen(SEEN);
      for (let i = 0; i < 22; i++) {
        await change({
          status: "confirmed",
          createdBy: "student",
          createdAt: at(i + 1),
          start: iso(Date.parse("2026-12-05T00:00:00Z") + i * 3_600_000),
        });
      }
      const list = await listScheduleChanges(t.db, C, NOW);
      expect(list).toHaveLength(20);
      expect(list[0]!.at).toBe(at(22));
    });

    it("markScheduleSeen only updates: no settings row stays no row", async () => {
      await t.db.delete(coachSettings);
      await markScheduleSeen(t.db, C, NOW);
      expect(await t.db.select().from(coachSettings)).toEqual([]);
    });

    it("markScheduleSeen moves seen_at forward only, clamped to now, other coaches untouched", async () => {
      await getOrCreateCoachSettings(t.db, C, NOW);
      await getOrCreateCoachSettings(t.db, C2, NOW);
      await markScheduleSeen(t.db, C, NOW);
      const seenAt = async (id: string) =>
        (
          await t.db
            .select()
            .from(coachSettings)
            .where(eq(coachSettings.coachUserId, id))
        )[0]!.scheduleSeenAt;
      expect(await seenAt(C)).toEqual(NOW);
      expect(await seenAt(C2)).toBeNull();
      const earlier = new Date(NOW.getTime() - 60_000);
      await markScheduleSeen(t.db, C, NOW, earlier);
      expect(await seenAt(C)).toEqual(NOW);
      const later = new Date(NOW.getTime() + 1000);
      await markScheduleSeen(t.db, C, later);
      expect(await seenAt(C)).toEqual(later);
      await markScheduleSeen(t.db, C, later, new Date("2099-01-01T00:00:00Z"));
      expect(await seenAt(C)).toEqual(later);
    });

    it("changes with equal times come back in a stable order", async () => {
      await getOrCreateCoachSettings(t.db, C, NOW);
      await seen(SEEN);
      for (const [name, start] of [
        ["A", "2026-12-04T11:00:00.000Z"],
        ["B", "2026-12-05T11:00:00.000Z"],
      ] as const) {
        await change({
          name,
          start,
          status: "confirmed",
          createdBy: "student",
          createdAt: at(1),
        });
      }
      const names = async () =>
        (await listScheduleChanges(t.db, C, NOW)).map((c) => c.studentName);
      expect(await names()).toEqual(["B", "A"]);
      expect(await names()).toEqual(["B", "A"]);
    });

    it("carries seenUpTo = the now it was computed at, and caps at the shared limit", async () => {
      await getOrCreateCoachSettings(t.db, C, NOW);
      await seen(SEEN);
      for (let i = 0; i < SCHEDULE_CHANGES_LIMIT + 2; i++) {
        await change({
          start: iso(Date.parse(IN_3_DAYS) + i * 3_600_000),
          status: "confirmed",
          createdBy: "student",
          createdAt: at(1),
        });
      }
      const res = await listCoachBookings(t.db, C, NOW);
      expect(res.seenUpTo).toBe(NOW.toISOString());
      expect(res.changes).toHaveLength(SCHEDULE_CHANGES_LIMIT);
    });
  });
});
