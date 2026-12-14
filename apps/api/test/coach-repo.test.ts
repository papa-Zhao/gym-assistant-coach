import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  findInvite,
  getOrCreateCoachSettings,
  getUserRole,
  joinCoach,
  listStudents,
  newInviteCode,
  rotateInviteCode,
  setSelfBooking,
  unlinkStudent,
} from "../src/coach/repo";
import {
  bookings,
  coachSettings,
  coachStudents,
  users,
} from "../src/db/schema";
import { requestAccountDeletion, syncUser } from "../src/users/repo";
import { createTestDb } from "./db";

const NOW = new Date("2026-12-01T00:00:00Z");

/** The outcome only; the withdrawn list is covered in booking-notify. */
const join = async (...args: Parameters<typeof joinCoach>) =>
  (await joinCoach(...args)).result;

describe("coach repo", () => {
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
    S2 = (await syncUser(t.db, "US2", null)).userId;
    for (const id of [C, C2]) {
      await t.db.update(users).set({ role: "coach" }).where(eq(users.id, id));
    }
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(async () => {
    await t.db.delete(bookings);
    await t.db.delete(coachStudents);
    await t.db.delete(coachSettings);
    await t.db.update(users).set({ status: "active" });
    await t.db
      .update(users)
      .set({ role: "coach", status: "active" })
      .where(eq(users.id, C));
  });

  async function insertBooking(
    coach: string,
    student: string,
    during: string,
    status: string,
  ) {
    await t.db.execute(sql`
      insert into bookings
        (coach_user_id, student_user_id, coach_name, student_name, during, status, created_by, expires_at)
      values
        (${coach}, ${student}, 'Coach', 'Student', ${during}::tstzrange, ${status}, 'student',
         ${status === "pending" ? "2099-01-01T00:00:00Z" : null}::timestamptz)`);
  }

  it("getUserRole returns role or null", async () => {
    expect(await getUserRole(t.db, C)).toBe("coach");
    expect(await getUserRole(t.db, S1)).toBe("user");
    expect(
      await getUserRole(t.db, "00000000-0000-0000-0000-000000000000"),
    ).toBeNull();
  });

  it("creates settings once with selfBookingEnabled=true and a 10-char code", async () => {
    const a = await getOrCreateCoachSettings(t.db, C, NOW);
    const b = await getOrCreateCoachSettings(t.db, C, NOW);
    expect(a.selfBookingEnabled).toBe(true);
    expect(a.inviteCode).toMatch(/^[A-HJKMNP-Z2-9]{10}$/);
    expect(b.inviteCode).toBe(a.inviteCode);
  });

  it("setSelfBooking toggles the flag", async () => {
    await setSelfBooking(t.db, C, false, NOW);
    expect(
      (await getOrCreateCoachSettings(t.db, C, NOW)).selfBookingEnabled,
    ).toBe(false);
  });

  it("newInviteCode uses only the unambiguous alphabet", () => {
    for (let i = 0; i < 200; i++) {
      expect(newInviteCode()).toMatch(/^[A-HJKMNP-Z2-9]{10}$/);
    }
  });

  it("rotateInviteCode invalidates the old code", async () => {
    const { inviteCode: old } = await getOrCreateCoachSettings(t.db, C, NOW);
    const fresh = await rotateInviteCode(t.db, C, NOW);
    expect(fresh).not.toBe(old);
    expect(await findInvite(t.db, old, S1)).toBeNull();
    expect((await findInvite(t.db, fresh, S1))?.coachUserId).toBe(C);
  });

  it("findInvite is case-insensitive", async () => {
    const { inviteCode } = await getOrCreateCoachSettings(t.db, C, NOW);
    const found = await findInvite(t.db, inviteCode.toLowerCase(), S1);
    expect(found).toEqual({
      coachUserId: C,
      coachName: "Coach",
      currentCoachName: null,
      alreadyLinked: false,
    });
  });

  it("joinCoach links, then returns already_linked without a second row", async () => {
    const { inviteCode } = await getOrCreateCoachSettings(t.db, C, NOW);
    expect(await join(t.db, inviteCode, S1, false, NOW)).toBe("linked");
    expect(await join(t.db, inviteCode, S1, false, NOW)).toBe("already_linked");
    expect(await t.db.select().from(coachStudents)).toHaveLength(1);
    expect((await findInvite(t.db, inviteCode, S1))?.alreadyLinked).toBe(true);
  });

  it("joinCoach returns needs_replace when linked elsewhere, and replace=true moves the link and cancels pending invites from the old coach", async () => {
    const a = await getOrCreateCoachSettings(t.db, C, NOW);
    const b = await getOrCreateCoachSettings(t.db, C2, NOW);
    await joinCoach(t.db, a.inviteCode, S1, false, NOW);
    await insertBooking(
      C,
      S1,
      "[2026-12-03 19:00+08,2026-12-03 20:00+08)",
      "pending",
    );
    await insertBooking(
      C,
      S1,
      "[2026-12-04 19:00+08,2026-12-04 20:00+08)",
      "confirmed",
    );

    expect(await join(t.db, b.inviteCode, S1, false, NOW)).toBe(
      "needs_replace",
    );
    expect((await findInvite(t.db, b.inviteCode, S1))?.currentCoachName).toBe(
      "Coach",
    );
    expect(await join(t.db, b.inviteCode, S1, true, NOW)).toBe("linked");

    expect(await listStudents(t.db, C)).toHaveLength(0);
    expect((await listStudents(t.db, C2)).map((s) => s.userId)).toEqual([S1]);
    const rows = await t.db.select().from(bookings);
    expect(rows.find((r) => r.status === "cancelled")?.cancelledBy).toBe(
      "coach",
    );
    expect(rows.filter((r) => r.status === "confirmed")).toHaveLength(1);
  });

  it("joinCoach revives a past link with the same coach", async () => {
    const { inviteCode } = await getOrCreateCoachSettings(t.db, C, NOW);
    await joinCoach(t.db, inviteCode, S1, false, NOW);
    await unlinkStudent(t.db, C, S1, NOW);
    expect(await join(t.db, inviteCode, S1, false, NOW)).toBe("linked");
    expect(await listStudents(t.db, C)).toHaveLength(1);
  });

  it("joinCoach returns self when the coach opens their own link", async () => {
    const { inviteCode } = await getOrCreateCoachSettings(t.db, C, NOW);
    expect(await join(t.db, inviteCode, C, false, NOW)).toBe("self");
  });

  it("joinCoach returns not_found for unknown code", async () => {
    expect(await join(t.db, "NOSUCHCODE", S1, false, NOW)).toBe("not_found");
  });

  it("findInvite returns null when the inviter is no longer a coach", async () => {
    const { inviteCode } = await getOrCreateCoachSettings(t.db, C, NOW);
    await t.db.update(users).set({ role: "user" }).where(eq(users.id, C));
    expect(await findInvite(t.db, inviteCode, S1)).toBeNull();
    expect(await join(t.db, inviteCode, S1, false, NOW)).toBe("not_found");
  });

  it("listStudents hides unlinked and deleted students, newest first, with fallback name", async () => {
    const { inviteCode } = await getOrCreateCoachSettings(t.db, C, NOW);
    const S3 = (await syncUser(t.db, "US3", "Gone")).userId;
    await joinCoach(
      t.db,
      inviteCode,
      S1,
      false,
      new Date("2026-12-01T01:00:00Z"),
    );
    await joinCoach(
      t.db,
      inviteCode,
      S2,
      false,
      new Date("2026-12-01T02:00:00Z"),
    );
    await joinCoach(
      t.db,
      inviteCode,
      S3,
      false,
      new Date("2026-12-01T03:00:00Z"),
    );
    await t.db.update(users).set({ status: "deleted" }).where(eq(users.id, S3));
    const list = await listStudents(t.db, C);
    expect(list.map((s) => [s.userId, s.displayName])).toEqual([
      [S2, "LINE 使用者"],
      [S1, "Student One"],
    ]);
    await unlinkStudent(t.db, C, S1, NOW);
    expect((await listStudents(t.db, C)).map((s) => s.userId)).toEqual([S2]);
  });

  it("findInvite returns null when the coach account is deleted", async () => {
    const { inviteCode } = await getOrCreateCoachSettings(t.db, C, NOW);
    await t.db.update(users).set({ status: "deleted" }).where(eq(users.id, C));
    expect(await findInvite(t.db, inviteCode, S1)).toBeNull();
  });

  it("concurrent joinCoach for one student does not throw and leaves one active link", async () => {
    const { inviteCode } = await getOrCreateCoachSettings(t.db, C, NOW);
    const results = await Promise.all([
      join(t.db, inviteCode, S1, false, NOW),
      join(t.db, inviteCode, S1, false, NOW),
    ]);
    expect(results).toContain("linked");
    expect(results.every((r) => r === "linked" || r === "already_linked")).toBe(
      true,
    );
    expect(await t.db.select().from(coachStudents)).toHaveLength(1);
  });

  it("unlinkStudent cancels pending but keeps confirmed bookings", async () => {
    const { inviteCode } = await getOrCreateCoachSettings(t.db, C, NOW);
    await joinCoach(t.db, inviteCode, S1, false, NOW);
    await insertBooking(
      C,
      S1,
      "[2026-12-03 19:00+08,2026-12-03 20:00+08)",
      "pending",
    );
    await insertBooking(
      C,
      S1,
      "[2026-12-04 19:00+08,2026-12-04 20:00+08)",
      "confirmed",
    );
    expect(await unlinkStudent(t.db, C, S1, NOW)).toMatchObject([
      { prior: "pending", studentUserId: S1, coachUserId: C },
    ]);
    const rows = await t.db.select().from(bookings);
    const pending = rows.find((r) => r.cancelledBy === "coach");
    expect(pending?.status).toBe("cancelled");
    expect(pending?.cancelledAt).toEqual(NOW);
    expect(rows.filter((r) => r.status === "confirmed")).toHaveLength(1);
  });

  it("unlinkStudent returns false when there is no active link", async () => {
    expect(await unlinkStudent(t.db, C, S1, NOW)).toBeNull();
  });

  describe("account deletion", () => {
    const P1 = "[2026-12-03 19:00+08,2026-12-03 20:00+08)";
    const CF = "[2026-12-04 19:00+08,2026-12-04 20:00+08)";
    const statuses = async () =>
      (await t.db.select().from(bookings)).map((b) => b.status).sort();
    const active = async () =>
      (await t.db.select().from(coachStudents))
        .filter((l) => l.unlinkedAt === null)
        .map((l) => l.studentUserId);

    it("deleting a student unlinks and cancels pending and future confirmed", async () => {
      const { inviteCode } = await getOrCreateCoachSettings(t.db, C, NOW);
      await joinCoach(t.db, inviteCode, S1, false, NOW);
      await insertBooking(C, S1, P1, "pending");
      await insertBooking(C, S1, CF, "confirmed");
      await requestAccountDeletion(t.db, S1, NOW, new Uint8Array(32));
      expect(await active()).toEqual([]);
      expect(await statuses()).toEqual(["cancelled", "cancelled"]);
      const rows = await t.db.select().from(bookings);
      expect(rows.map((b) => b.cancelledBy).sort()).toEqual([
        "coach",
        "student",
      ]);
    });

    it("account deletion cancels future confirmed bookings as student (cancelled_by student) and as coach (cancelled_by coach)", async () => {
      await insertBooking(C, S1, P1, "confirmed");
      await insertBooking(C2, S2, CF, "confirmed");
      await requestAccountDeletion(t.db, S1, NOW, new Uint8Array(32));
      await requestAccountDeletion(t.db, C2, NOW, new Uint8Array(32));
      const rows = await t.db.select().from(bookings);
      expect(rows).toHaveLength(2);
      const byStudent = rows.find((b) => b.studentUserId === S1);
      const byCoach = rows.find((b) => b.studentUserId === S2);
      expect(byStudent?.status).toBe("cancelled");
      expect(byStudent?.cancelledBy).toBe("student");
      expect(byStudent?.cancelledAt).toEqual(NOW);
      expect(byStudent?.updatedAt).toEqual(NOW);
      expect(byCoach?.status).toBe("cancelled");
      expect(byCoach?.cancelledBy).toBe("coach");
      expect(byCoach?.cancelledAt).toEqual(NOW);
    });

    it("account deletion leaves past confirmed bookings untouched and stays idempotent", async () => {
      const PAST = "[2026-11-30 19:00+08,2026-11-30 20:00+08)";
      await insertBooking(C, S1, PAST, "confirmed");
      await requestAccountDeletion(t.db, S1, NOW, new Uint8Array(32));
      await requestAccountDeletion(
        t.db,
        S1,
        new Date(NOW.getTime() + 1000),
        new Uint8Array(32),
      );
      const [b] = await t.db.select().from(bookings);
      expect(b?.status).toBe("confirmed");
      expect(b?.cancelledBy).toBeNull();
      expect(b?.cancelledAt).toBeNull();
    });

    it("account deletion does not cancel a confirmed lesson that already started", async () => {
      // NOW is 08:00 Taipei; this lesson runs 07:30-08:30.
      await insertBooking(
        C,
        S1,
        "[2026-12-01 07:30+08,2026-12-01 08:30+08)",
        "confirmed",
      );
      await requestAccountDeletion(t.db, S1, NOW, new Uint8Array(32));
      const [b] = await t.db.select().from(bookings);
      expect(b?.status).toBe("confirmed");
      expect(b?.cancelledBy).toBeNull();
    });

    it("deleting a coach unlinks all their students; twice is fine", async () => {
      const { inviteCode } = await getOrCreateCoachSettings(t.db, C, NOW);
      await joinCoach(t.db, inviteCode, S1, false, NOW);
      await joinCoach(t.db, inviteCode, S2, false, NOW);
      await insertBooking(C, S2, P1, "pending");
      await requestAccountDeletion(t.db, C, NOW, new Uint8Array(32));
      await requestAccountDeletion(
        t.db,
        C,
        new Date(NOW.getTime() + 1000),
        new Uint8Array(32),
      );
      expect(await active()).toEqual([]);
      expect(await statuses()).toEqual(["cancelled"]);
      const links = await t.db.select().from(coachStudents);
      expect(
        links.every((l) => l.unlinkedAt?.getTime() === NOW.getTime()),
      ).toBe(true);
    });

    it("currentCoachName ignores a deleted coach", async () => {
      const a = await getOrCreateCoachSettings(t.db, C, NOW);
      const b = await getOrCreateCoachSettings(t.db, C2, NOW);
      await joinCoach(t.db, a.inviteCode, S1, false, NOW);
      await t.db
        .update(users)
        .set({ status: "deleted" })
        .where(eq(users.id, C));
      expect(
        (await findInvite(t.db, b.inviteCode, S1))?.currentCoachName,
      ).toBeNull();
    });
  });
});
