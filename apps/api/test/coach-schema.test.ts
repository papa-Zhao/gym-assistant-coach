import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  bookings,
  coachStudents,
  dataAccessLog,
  dataShareEvents,
  userProfiles,
  users,
} from "../src/db/schema";
import { syncUser } from "../src/users/repo";
import { createTestDb } from "./db";

/** Drizzle wraps driver errors; the constraint name lives in `cause`. */
async function expectConstraint(p: Promise<unknown>, name: string) {
  const err = await p.then(
    () => undefined,
    (e: unknown) => e as { message: string; cause?: { message?: string } },
  );
  expect(err, `expected violation of ${name}`).toBeDefined();
  expect(`${err!.message} ${err!.cause?.message ?? ""}`).toContain(name);
}

describe("coach booking schema", () => {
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
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(async () => {
    await t.db.delete(bookings);
    await t.db.delete(coachStudents);
  });

  async function insertBooking(o: {
    coach: string;
    student: string;
    during: string;
    status: string;
    /** Pending rows must have one; `null` forces it absent. */
    expiresAt?: string | null;
  }) {
    const expiresAt =
      o.expiresAt === undefined
        ? o.status === "pending"
          ? "2099-01-01T00:00:00Z"
          : null
        : o.expiresAt;
    await t.db.execute(sql`
      insert into bookings
        (coach_user_id, student_user_id, coach_name, student_name, during, status, created_by, expires_at)
      values
        (${o.coach}, ${o.student}, 'Coach', 'Student', ${o.during}::tstzrange, ${o.status}, 'student', ${expiresAt}::timestamptz)`);
  }
  const link = (coach: string, student: string) =>
    t.db
      .insert(coachStudents)
      .values({ coachUserId: coach, studentUserId: student });
  const unlinkRaw = (coach: string, student: string) =>
    t.db.execute(sql`
      update coach_students set unlinked_at = now()
      where coach_user_id = ${coach} and student_user_id = ${student}`);

  it("rejects overlapping active bookings for one coach", async () => {
    await insertBooking({
      coach: C,
      student: S1,
      during: "[2026-12-03 19:00+08,2026-12-03 20:00+08)",
      status: "confirmed",
    });
    await expectConstraint(
      insertBooking({
        coach: C,
        student: S2,
        during: "[2026-12-03 19:30+08,2026-12-03 20:30+08)",
        status: "pending",
      }),
      "bookings_coach_no_overlap",
    );
  });

  it.each(["cancelled", "declined", "expired"])(
    "allows overlap when the earlier booking is %s",
    async (status) => {
      await insertBooking({
        coach: C,
        student: S1,
        during: "[2026-12-03 19:00+08,2026-12-03 20:00+08)",
        status,
      });
      await expect(
        insertBooking({
          coach: C,
          student: S2,
          during: "[2026-12-03 19:30+08,2026-12-03 20:30+08)",
          status: "pending",
        }),
      ).resolves.toBeUndefined();
    },
  );

  it("allows back-to-back bookings", async () => {
    await insertBooking({
      coach: C,
      student: S1,
      during: "[2026-12-03 19:00+08,2026-12-03 20:00+08)",
      status: "confirmed",
    });
    await expect(
      insertBooking({
        coach: C,
        student: S2,
        during: "[2026-12-03 20:00+08,2026-12-03 21:00+08)",
        status: "confirmed",
      }),
    ).resolves.toBeUndefined();
  });

  it("rejects overlapping active bookings for one student across coaches", async () => {
    await insertBooking({
      coach: C,
      student: S1,
      during: "[2026-12-03 19:00+08,2026-12-03 20:00+08)",
      status: "confirmed",
    });
    await expectConstraint(
      insertBooking({
        coach: C2,
        student: S1,
        during: "[2026-12-03 19:30+08,2026-12-03 20:30+08)",
        status: "pending",
      }),
      "bookings_student_no_overlap",
    );
  });

  it("allows only one active coach per student", async () => {
    await link(C, S1);
    await expectConstraint(link(C2, S1), "coach_students_one_active_coach");
    await unlinkRaw(C, S1);
    await expect(link(C2, S1)).resolves.toBeDefined();
  });

  it("rejects a coach linking themself", async () => {
    await expectConstraint(link(C, C), "coach_students_not_self");
  });

  it("keeps the other side's booking when a user row is deleted", async () => {
    const u = (await syncUser(t.db, "UDEL", "Doomed")).userId;
    await insertBooking({
      coach: C,
      student: u,
      during: "[2026-12-04 19:00+08,2026-12-04 20:00+08)",
      status: "confirmed",
    });
    await t.db.delete(users).where(eq(users.id, u));
    const rows = await t.db.select().from(bookings);
    expect(rows).toHaveLength(1);
    const row = rows[0];
    if (!row) throw new Error("booking row missing");
    expect(row.studentUserId).toBeNull();
    expect(row.studentName).toBe("Student");
  });

  it("rejects an empty booking range", async () => {
    for (const during of [
      "empty",
      "[2026-12-03 19:00+08,2026-12-03 19:00+08)",
    ]) {
      await expectConstraint(
        insertBooking({ coach: C, student: S1, during, status: "pending" }),
        "bookings_during_not_empty",
      );
    }
  });

  it("rejects a pending booking without expires_at (bookings_pending_has_expiry)", async () => {
    await expectConstraint(
      insertBooking({
        coach: C,
        student: S1,
        during: "[2026-12-03 19:00+08,2026-12-03 20:00+08)",
        status: "pending",
        expiresAt: null,
      }),
      "bookings_pending_has_expiry",
    );
  });

  it.each(["confirmed", "cancelled", "declined", "expired"])(
    "allows %s without expires_at",
    async (status) => {
      await insertBooking({
        coach: C,
        student: S1,
        during: "[2026-12-03 19:00+08,2026-12-03 20:00+08)",
        status,
        expiresAt: null,
      });
      expect(await t.db.select().from(bookings)).toHaveLength(1);
    },
  );

  /** A fresh coach/student pair with one share event and one access row. */
  async function seedShareRows(tag: string) {
    const coach = (await syncUser(t.db, `UC-${tag}`, "Coach")).userId;
    const student = (await syncUser(t.db, `US-${tag}`, "Student")).userId;
    const who = {
      coachUserId: coach,
      coachName: "Coach",
      studentUserId: student,
    };
    await t.db
      .insert(dataShareEvents)
      .values({ ...who, event: "granted", privacyVersion: "v1" });
    await t.db.insert(dataAccessLog).values({ ...who, resource: "workouts" });
    return { coach, student };
  }
  const shareRows = async (student: string) => [
    ...(await t.db
      .select()
      .from(dataShareEvents)
      .where(eq(dataShareEvents.studentUserId, student))),
    ...(await t.db
      .select()
      .from(dataAccessLog)
      .where(eq(dataAccessLog.studentUserId, student))),
  ];

  it("data_share_events rejects an unknown event", async () => {
    await expectConstraint(
      t.db.insert(dataShareEvents).values({
        coachUserId: C,
        coachName: "Coach",
        studentUserId: S1,
        event: "paused",
        privacyVersion: "v1",
      }),
      "data_share_events_event_check",
    );
  });

  it("data share rows survive the coach purge", async () => {
    const { coach, student } = await seedShareRows("purge");
    await t.db.delete(users).where(eq(users.id, coach));
    const rows = await shareRows(student);
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.coachUserId).toBeNull();
      expect(row.coachName).toBe("Coach");
    }
  });

  it("data share rows go with the student", async () => {
    const { student } = await seedShareRows("gone");
    expect(await shareRows(student)).toHaveLength(2);
    await t.db.delete(users).where(eq(users.id, student));
    expect(await shareRows(student)).toHaveLength(0);
  });

  it("goal_note longer than 200 chars is rejected", async () => {
    const profile = {
      userId: S2,
      sex: "male",
      birthYear: 1990,
      heightCm: "175.0",
      activityLevel: "light",
      goal: "cut",
      targetKcal: 2000,
      targetProteinG: 150,
      targetCarbG: 200,
      targetFatG: 60,
    };
    await expectConstraint(
      t.db
        .insert(userProfiles)
        .values({ ...profile, goalNote: "字".repeat(201) }),
      "user_profiles_goal_note_check",
    );
    await t.db
      .insert(userProfiles)
      .values({ ...profile, goalNote: "字".repeat(200) });
  });
});
