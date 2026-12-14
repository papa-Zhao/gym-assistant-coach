import { shareWithCurrentCoach } from "./coach-binding";
import { CONSENT_VERSION, type DataExport } from "@gac/shared";
import { eq, sql } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import type { AppDeps } from "../src/deps.js";
import { issueSession } from "../src/auth/session";
import { createProgram } from "../src/ask/programs";
import {
  aiConversations,
  aiMessages,
  aiUsageDaily,
  bodyMetrics,
  coachComments,
  dataAccessLog,
  exercises,
  foods,
  mealItems,
  mealPhotos,
  meals,
  templateItems,
  userProfiles,
  users,
  workoutSessions,
  workoutSets,
  workoutTemplates,
} from "../src/db/schema";
import {
  getOrCreateCoachSettings,
  joinCoach,
  unlinkStudent,
} from "../src/coach/repo";

import {
  reviewApplication,
  submitApplication,
} from "../src/coach-application/repo";
import { exportUserData } from "../src/users/export";
import { recordConsent, syncUser, type Db } from "../src/users/repo";
import {
  createTestDb,
  unusedAdvisor,
  unusedEquipmentIdentifier,
  unusedMealParser,
  unusedPhotoStore,
  unusedWorkoutAdvisor,
} from "./db";

const NOW = new Date("2026-10-22T04:00:00Z");
const SECRET = new Uint8Array(32).fill(7);
const LINE_A = `U${"a".repeat(32)}`;
const LINE_B = `U${"b".repeat(32)}`;

function must<T>(v: T | undefined): T {
  if (v === undefined) throw new Error("expected a value");
  return v;
}

/** One of everything for `userId`; returns the ids it created. */
async function seed(db: Db, userId: string, tag: string) {
  const [bench] = await db
    .select({ id: exercises.id })
    .from(exercises)
    .where(eq(exercises.slug, "barbell-bench-press"));
  const benchId = must(bench).id;
  await db.insert(bodyMetrics).values({
    userId,
    measuredOn: "2026-10-20",
    weightKg: "70.5",
  });
  const [custom] = await db
    .insert(exercises)
    .values({
      nameZh: `自訂動作${tag}`,
      kind: "strength",
      muscleGroup: "chest",
      equipment: "selectorized_machine",
      isCustom: true,
      ownerUserId: userId,
      photoThumb: Buffer.from("thumb-bytes"),
    })
    .returning({ id: exercises.id });
  const [template] = await db
    .insert(workoutTemplates)
    .values({
      userId,
      name: `範本${tag}`,
      assignedByCoachId: null,
      assignedByCoachName: tag === "A" ? "王教練" : null,
    })
    .returning({ id: workoutTemplates.id });
  await db.insert(templateItems).values({
    templateId: must(template).id,
    exerciseId: must(custom).id,
    position: 0,
    sets: 3,
    reps: 10,
  });
  const [session] = await db
    .insert(workoutSessions)
    .values({
      userId,
      performedOn: "2026-10-21",
      endedAt: NOW,
      aiAdvice: {
        title: "建議A",
        points: ["重點A"],
        createdAt: NOW.toISOString(),
      },
    })
    .returning({ id: workoutSessions.id });
  await db.insert(workoutSets).values({
    sessionId: must(session).id,
    exerciseId: benchId,
    setIndex: 1,
    reps: 8,
    weightKg: "60",
  });
  const [food] = await db
    .insert(foods)
    .values({
      source: "custom",
      name: `自訂食物${tag}`,
      kcalPer100g: "100",
      ownerUserId: userId,
    })
    .returning({ id: foods.id });
  const [meal] = await db
    .insert(meals)
    .values({
      userId,
      eatenOn: "2026-10-21",
      mealType: "lunch",
      status: "confirmed",
      source: "photo",
    })
    .returning({ id: meals.id });
  await db.insert(mealItems).values({
    mealId: must(meal).id,
    position: 0,
    foodId: must(food).id,
    name: `品項${tag}`,
    grams: "150",
    quantity: "150",
    unit: "g",
    kcal: 150,
    proteinG: "10",
    carbG: "20",
    fatG: "3",
  });
  await db.insert(mealPhotos).values({
    mealId: must(meal).id,
    objectKey: `meals/${userId}/photo.jpg`,
    expiresAt: NOW,
  });
  const [conv] = await db
    .insert(aiConversations)
    .values({ userId })
    .returning({ id: aiConversations.id });
  await db.insert(aiMessages).values([
    { conversationId: must(conv).id, role: "user", content: `問題${tag}` },
    { conversationId: must(conv).id, role: "assistant", content: `回答${tag}` },
  ]);
  const programId = await createProgram(
    db,
    userId,
    [
      {
        name: `第一天${tag}`,
        items: [{ exerciseId: benchId, sets: 3, reps: 8 }],
      },
    ],
    NOW,
  );
  await db
    .insert(aiUsageDaily)
    .values({ userId, day: "2026-10-21", kind: "chat", count: 2 });
  return {
    customId: must(custom).id,
    templateId: must(template).id,
    sessionId: must(session).id,
    foodId: must(food).id,
    mealId: must(meal).id,
    conversationId: must(conv).id,
    programId,
  };
}

describe("exportUserData", () => {
  let close: (() => Promise<void>) | undefined;
  afterEach(async () => {
    await close?.();
    close = undefined;
  });

  async function setup() {
    const t = await createTestDb();
    close = t.close;
    const a = (await syncUser(t.db, LINE_A, "Amy")).userId;
    const b = (await syncUser(t.db, LINE_B, "Bob")).userId;
    await recordConsent(t.db, LINE_A, CONSENT_VERSION);
    await recordConsent(t.db, LINE_B, CONSENT_VERSION);
    const seededA = await seed(t.db, a, "A");
    const seededB = await seed(t.db, b, "B");
    return { db: t.db, a, b, seededA, seededB };
  }

  it("contains only the user's own records, with names", async () => {
    const { db, a } = await setup();
    const out = await exportUserData(db, a, NOW);
    expect(out.exportedAt).toBe(NOW.toISOString());
    expect(out.account.displayName).toBe("Amy");
    expect(out.consents.length).toBeGreaterThan(0);
    expect(out.consents[0]).toMatchObject({ version: CONSENT_VERSION });
    expect(out.bodyMetrics).toEqual([
      expect.objectContaining({ measuredOn: "2026-10-20", weightKg: 70.5 }),
    ]);
    expect(out.workoutSessions).toHaveLength(1);
    expect(out.workoutSessions[0]).toMatchObject({
      performedOn: "2026-10-21",
      sets: [expect.objectContaining({ exercise: "槓鈴臥推", reps: 8 })],
      aiAdvice: { title: "建議A", points: ["重點A"] },
    });
    expect(out.workoutTemplates).toEqual([
      expect.objectContaining({
        name: "範本A",
        assignedByCoachName: "王教練",
        items: [expect.objectContaining({ exercise: "自訂動作A", sets: 3 })],
      }),
    ]);
    expect(out.customExercises).toEqual([
      expect.objectContaining({ nameZh: "自訂動作A" }),
    ]);
    expect(out.meals).toEqual([
      expect.objectContaining({
        mealType: "lunch",
        items: [
          expect.objectContaining({
            name: "品項A",
            food: "自訂食物A",
            quantity: 150,
            unit: "g",
            grams: 150,
          }),
        ],
      }),
    ]);
    expect(out.customFoods).toEqual([
      expect.objectContaining({ name: "自訂食物A" }),
    ]);
    expect(out.aiConversations).toEqual([
      expect.objectContaining({
        messages: [
          expect.objectContaining({ role: "user", content: "問題A" }),
          expect.objectContaining({ role: "assistant", content: "回答A" }),
        ],
      }),
    ]);
    expect(out.aiPrograms).toEqual([
      expect.objectContaining({
        days: [
          {
            name: "第一天A",
            items: [{ exercise: "槓鈴臥推", sets: 3, reps: 8 }],
          },
        ],
      }),
    ]);
    expect(out.aiUsage).toEqual([
      { day: "2026-10-21", kind: "chat", count: 2 },
    ]);
  });

  it("leaks no LINE id, photo key or other user's ids", async () => {
    const { db, a, b, seededB } = await setup();
    const json = JSON.stringify(await exportUserData(db, a, NOW));
    expect(json).not.toContain(LINE_A);
    expect(json).not.toContain("meals/");
    expect(json).not.toContain(b);
    for (const id of Object.values(seededB)) expect(json).not.toContain(id);
    expect(json).not.toContain("Bob");
    expect(json).not.toMatch(/[一-鿿]B"/);
  });

  it("export does not include photo bytes", async () => {
    const { db, a } = await setup();
    const json = JSON.stringify(await exportUserData(db, a, NOW));
    // meals legitimately carry source: "photo"; only thumbnail fields matter.
    for (const bad of ["photoUrl", "photoThumb", "photo_thumb", "data:image"])
      expect(json).not.toContain(bad);
    expect(json).not.toContain(Buffer.from("thumb-bytes").toString("base64"));
  });

  it("a new user gets a null profile and empty lists", async () => {
    const t = await createTestDb();
    close = t.close;
    const { userId } = await syncUser(t.db, LINE_A, null);
    const out = await exportUserData(t.db, userId, NOW);
    expect(out.profile).toBeNull();
    expect(out.account.displayName).toBeNull();
    expect(out.coachSettings).toBeNull();
    for (const key of [
      "consents",
      "bodyMetrics",
      "workoutSessions",
      "workoutTemplates",
      "customExercises",
      "meals",
      "customFoods",
      "aiConversations",
      "aiPrograms",
      "aiUsage",
      "coachLinks",
      "bookings",
      "dataShareEvents",
      "dataAccessLog",
      "comments",
      "commentsAsCoach",
    ] as const) {
      expect(out[key], key).toEqual([]);
    }
  });
});

describe("exportUserData coach data", () => {
  let close: (() => Promise<void>) | undefined;
  afterEach(async () => {
    await close?.();
    close = undefined;
  });

  it("exports the user's coach application without the reviewer", async () => {
    const t = await createTestDb();
    close = t.close;
    const applicant = (await syncUser(t.db, LINE_A, "Amy")).userId;
    const admin = (await syncUser(t.db, LINE_B, "Admin")).userId;
    expect((await exportUserData(t.db, applicant, NOW)).coachApplication).toBe(
      null,
    );
    const input = { fullName: "王小明", gym: "World Gym", intro: "經驗" };
    await submitApplication(t.db, applicant, input, NOW);
    const later = new Date(NOW.getTime() + 3_600_000);
    await reviewApplication(t.db, {
      userId: applicant,
      reviewerId: admin,
      submittedAt: NOW,
      decision: "rejected",
      reason: "請補場館",
      now: later,
    });
    const out = await exportUserData(t.db, applicant, later);
    expect(out.coachApplication).toEqual({
      status: "rejected",
      ...input,
      rejectReason: "請補場館",
      submittedAt: NOW.toISOString(),
      reviewedAt: later.toISOString(),
    });
    expect(JSON.stringify(out)).not.toContain(admin);
    expect(JSON.stringify(out)).not.toContain("reviewedBy");
  });

  it("exports coach links from both sides without the invite code", async () => {
    const t = await createTestDb();
    close = t.close;
    const coach = (await syncUser(t.db, LINE_A, "教練小王")).userId;
    const student = (await syncUser(t.db, LINE_B, "學員小李")).userId;
    await t.db.update(users).set({ role: "coach" }).where(eq(users.id, coach));
    const { inviteCode } = await getOrCreateCoachSettings(t.db, coach, NOW);
    await joinCoach(t.db, inviteCode, student, false, NOW);

    const studentOut = await exportUserData(t.db, student, NOW);
    expect(studentOut.coachLinks).toEqual([
      {
        role: "coach",
        otherName: "教練小王",
        linkedAt: NOW.toISOString(),
        unlinkedAt: null,
      },
    ]);
    expect(studentOut.coachSettings).toBeNull();

    const coachOut = await exportUserData(t.db, coach, NOW);
    expect(coachOut.coachLinks).toEqual([
      {
        role: "student",
        otherName: "學員小李",
        linkedAt: NOW.toISOString(),
        unlinkedAt: null,
      },
    ]);
    expect(coachOut.coachSettings).toEqual({
      selfBookingEnabled: true,
      updatedAt: NOW.toISOString(),
    });
    expect(JSON.stringify(coachOut)).not.toContain(inviteCode);
    expect(JSON.stringify(coachOut)).not.toContain("inviteCode");
    expect(JSON.stringify(studentOut)).not.toContain(inviteCode);
  });

  it("keeps unlinked links with their unlinkedAt", async () => {
    const t = await createTestDb();
    close = t.close;
    const coach = (await syncUser(t.db, LINE_A, "教練小王")).userId;
    const student = (await syncUser(t.db, LINE_B, null)).userId;
    await t.db.update(users).set({ role: "coach" }).where(eq(users.id, coach));
    const { inviteCode } = await getOrCreateCoachSettings(t.db, coach, NOW);
    await joinCoach(t.db, inviteCode, student, false, NOW);
    const later = new Date("2026-10-23T04:00:00Z");
    await unlinkStudent(t.db, coach, student, later);

    const out = await exportUserData(t.db, coach, NOW);
    expect(out.coachLinks).toEqual([
      {
        role: "student",
        otherName: "LINE 使用者",
        linkedAt: NOW.toISOString(),
        unlinkedAt: later.toISOString(),
      },
    ]);
  });
});

describe("exportUserData data sharing", () => {
  let close: (() => Promise<void>) | undefined;
  afterEach(async () => {
    await close?.();
    close = undefined;
  });

  it("exports the student's consent history, access log and goal note, and no one else's", async () => {
    const t = await createTestDb();
    close = t.close;
    const coach = (await syncUser(t.db, LINE_A, "教練小王")).userId;
    const student = (await syncUser(t.db, LINE_B, "學員小李")).userId;
    const other = (await syncUser(t.db, `U${"c".repeat(32)}`, "學員小陳"))
      .userId;
    await t.db.update(users).set({ role: "coach" }).where(eq(users.id, coach));
    const { inviteCode } = await getOrCreateCoachSettings(t.db, coach, NOW);
    await joinCoach(t.db, inviteCode, student, false, NOW);
    await joinCoach(t.db, inviteCode, other, false, NOW);
    const later = new Date("2026-10-23T04:00:00Z");
    await shareWithCurrentCoach(t.db, student, true, NOW);
    await shareWithCurrentCoach(t.db, student, false, later);
    await shareWithCurrentCoach(t.db, other, true, NOW);
    await t.db.insert(userProfiles).values({
      userId: student,
      sex: "female",
      birthYear: 1995,
      heightCm: "165",
      activityLevel: "moderate",
      goal: "bulk",
      goalNote: "三個月深蹲 100kg",
      targetKcal: 2000,
      targetProteinG: 100,
      targetCarbG: 250,
      targetFatG: 60,
    });
    await t.db.insert(dataAccessLog).values([
      {
        coachUserId: coach,
        coachName: "教練小王",
        studentUserId: student,
        resource: "workouts",
        accessedAt: NOW,
      },
      {
        coachUserId: coach,
        coachName: "教練小王",
        studentUserId: other,
        resource: "meals",
        accessedAt: NOW,
      },
    ]);

    const out = await exportUserData(t.db, student, NOW);
    expect(out.dataShareEvents).toEqual([
      {
        coachName: "教練小王",
        event: "granted",
        privacyVersion: CONSENT_VERSION,
        at: NOW.toISOString(),
      },
      {
        coachName: "教練小王",
        event: "revoked",
        privacyVersion: CONSENT_VERSION,
        at: later.toISOString(),
      },
    ]);
    expect(out.dataAccessLog).toEqual([
      {
        coachName: "教練小王",
        resource: "workouts",
        accessedAt: NOW.toISOString(),
      },
    ]);
    expect(out.profile?.goalNote).toBe("三個月深蹲 100kg");

    // "As a student" only: the coach's export carries no student's history.
    const coachOut = await exportUserData(t.db, coach, NOW);
    expect(coachOut.dataShareEvents).toEqual([]);
    expect(coachOut.dataAccessLog).toEqual([]);
  });
});

describe("exportUserData comments", () => {
  let close: (() => Promise<void>) | undefined;
  afterEach(async () => {
    await close?.();
    close = undefined;
  });

  it("exports the student's threads from every coach and only the coach's own words", async () => {
    const t = await createTestDb();
    close = t.close;
    const coach = (await syncUser(t.db, LINE_A, "教練小王")).userId;
    const former = (await syncUser(t.db, `U${"d".repeat(32)}`, "前任")).userId;
    const student = (await syncUser(t.db, LINE_B, "學員小李")).userId;
    const other = (await syncUser(t.db, `U${"c".repeat(32)}`, "學員小陳"))
      .userId;
    const [meal] = await t.db
      .insert(meals)
      .values({
        userId: student,
        eatenOn: "2026-10-21",
        mealType: "lunch",
        status: "confirmed",
        source: "text",
      })
      .returning({ id: meals.id });
    const [session] = await t.db
      .insert(workoutSessions)
      .values({ userId: student, performedOn: "2026-10-20", endedAt: NOW })
      .returning({ id: workoutSessions.id });
    const at = (s: number) => new Date(NOW.getTime() + s * 1000);
    const later = new Date("2026-10-23T04:00:00Z");
    await t.db.insert(coachComments).values([
      {
        coachUserId: former,
        coachName: "前任",
        studentUserId: student,
        author: "coach",
        body: "舊建議",
        sessionId: must(session).id,
        createdAt: at(1),
        readAt: later,
      },
      {
        coachUserId: coach,
        coachName: "教練小王",
        studentUserId: student,
        author: "coach",
        body: "蛋白質不夠",
        mealId: must(meal).id,
        createdAt: at(2),
      },
      {
        coachUserId: coach,
        coachName: "教練小王",
        studentUserId: student,
        author: "student",
        body: "好的",
        createdAt: at(3),
      },
      {
        coachUserId: coach,
        coachName: "教練小王",
        studentUserId: other,
        author: "student",
        body: "別人的",
        createdAt: at(4),
      },
    ]);

    const out = await exportUserData(t.db, student, NOW);
    expect(out.comments).toEqual([
      {
        author: "coach",
        coachName: "前任",
        target: { kind: "session", date: "2026-10-20" },
        body: "舊建議",
        createdAt: at(1).toISOString(),
        readAt: later.toISOString(),
      },
      {
        author: "coach",
        coachName: "教練小王",
        target: { kind: "meal", date: "2026-10-21" },
        body: "蛋白質不夠",
        createdAt: at(2).toISOString(),
        readAt: null,
      },
      {
        author: "student",
        coachName: "教練小王",
        target: { kind: "notes" },
        body: "好的",
        createdAt: at(3).toISOString(),
        readAt: null,
      },
    ]);

    // A coach gets only what they wrote: no student comment, name or date.
    const coachOut = await exportUserData(t.db, coach, NOW);
    expect(coachOut.comments).toEqual([]);
    expect(coachOut.commentsAsCoach).toEqual([
      {
        author: "coach",
        kind: "meal",
        body: "蛋白質不夠",
        createdAt: at(2).toISOString(),
      },
    ]);
    // The student's read time is the student's data too.
    for (const row of coachOut.commentsAsCoach) {
      expect(row).not.toHaveProperty("readAt");
    }
    const coachJson = JSON.stringify(coachOut);
    for (const leaked of ["好的", "別人的", "2026-10-21", "學員小李"]) {
      expect(coachJson).not.toContain(leaked);
    }
    // Unlinked long ago, the former coach still sees only their own words.
    const formerOut = await exportUserData(t.db, former, NOW);
    expect(formerOut.commentsAsCoach).toEqual([
      {
        author: "coach",
        kind: "session",
        body: "舊建議",
        createdAt: at(1).toISOString(),
      },
    ]);
    expect(formerOut.commentsAsCoach[0]).not.toHaveProperty("readAt");
    expect(JSON.stringify(formerOut)).not.toContain("2026-10-20");
    expect(JSON.stringify(formerOut)).not.toContain(later.toISOString());
  });
});

describe("exportUserData bookings", () => {
  let close: (() => Promise<void>) | undefined;
  afterEach(async () => {
    await close?.();
    close = undefined;
  });

  it("export lists bookings from both sides with the other party's snapshot name", async () => {
    const t = await createTestDb();
    close = t.close;
    const coach = (await syncUser(t.db, LINE_A, "教練小王")).userId;
    const student = (await syncUser(t.db, LINE_B, "學員小李")).userId;
    // Snapshot names differ from the current display names on purpose.
    await t.db.execute(sql`
      insert into bookings
        (coach_user_id, student_user_id, coach_name, student_name, during, status, created_by, cancelled_by, created_at)
      values
        (${coach}, ${student}, '舊教練名', '舊學員名',
         '[2026-12-05 19:00+08,2026-12-05 20:00+08)'::tstzrange, 'confirmed', 'student', null, ${NOW.toISOString()}),
        (${coach}, ${student}, '舊教練名', '舊學員名',
         '[2026-12-03 19:00+08,2026-12-03 20:00+08)'::tstzrange, 'cancelled', 'coach', 'student', ${NOW.toISOString()})`);

    const studentOut = await exportUserData(t.db, student, NOW);
    expect(studentOut.bookings).toEqual([
      {
        role: "coach",
        otherName: "舊教練名",
        startsAt: "2026-12-03T11:00:00.000Z",
        endsAt: "2026-12-03T12:00:00.000Z",
        status: "cancelled",
        createdBy: "coach",
        cancelledBy: "student",
        createdAt: NOW.toISOString(),
      },
      {
        role: "coach",
        otherName: "舊教練名",
        startsAt: "2026-12-05T11:00:00.000Z",
        endsAt: "2026-12-05T12:00:00.000Z",
        status: "confirmed",
        createdBy: "student",
        cancelledBy: null,
        createdAt: NOW.toISOString(),
      },
    ]);
    const coachOut = await exportUserData(t.db, coach, NOW);
    expect(coachOut.bookings.map((b) => [b.role, b.otherName])).toEqual([
      ["student", "舊學員名"],
      ["student", "舊學員名"],
    ]);
  });
});

describe("GET /me/export", () => {
  it("returns the export, then 401 after deletion", async () => {
    const t = await createTestDb();
    const { userId } = await syncUser(t.db, LINE_A, "Amy");
    await recordConsent(t.db, LINE_A, CONSENT_VERSION);
    const deps: AppDeps = {
      db: t.db,
      verifyServiceToken: async () => {
        throw new Error("unused");
      },
      botServiceAccount: "bot@x",
      schedulerServiceAccount: "scheduler@x",
      verifyLineIdToken: async () => {
        throw new Error("unused");
      },
      notifyWorkoutFinished: async () => {},
      notifyBooking: async () => {},
      notifyCoachApplication: async () => {},
      mealParser: unusedMealParser,
      equipmentIdentifier: unusedEquipmentIdentifier,
      advisor: unusedAdvisor,
      workoutAdvisor: unusedWorkoutAdvisor,
      photoStore: unusedPhotoStore,
      sessionSecret: SECRET,
      corsOrigin: "https://liff.example",
      now: () => NOW,
    };
    const app = buildApp(deps);
    try {
      const token = await issueSession(SECRET, userId);
      const headers = { authorization: `Bearer ${token}` };
      const res = await app.inject({
        method: "GET",
        url: "/me/export",
        headers,
      });
      expect(res.statusCode).toBe(200);
      const body = res.json() as DataExport;
      expect(body.account.displayName).toBe("Amy");
      expect(body.exportedAt).toBe(NOW.toISOString());
      await app.inject({ method: "DELETE", url: "/me", headers });
      const after = await app.inject({
        method: "GET",
        url: "/me/export",
        headers,
      });
      expect(after.statusCode).toBe(401);
      const none = await app.inject({ method: "GET", url: "/me/export" });
      expect(none.statusCode).toBe(401);
    } finally {
      await app.close();
      await t.close();
    }
  });
});
