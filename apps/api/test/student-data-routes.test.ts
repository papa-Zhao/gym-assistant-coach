import { shareWithCurrentCoach } from "./coach-binding";
import { asc, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { issueSession } from "../src/auth/session";

import {
  getOrCreateCoachSettings,
  joinCoach,
  unlinkStudent,
} from "../src/coach/repo";
import {
  bodyMetrics,
  coachSettings,
  coachStudents,
  dataAccessLog,
  dataShareEvents,
  foods,
  mealItems,
  mealPhotos,
  meals,
  userProfiles,
  users,
  workoutSessions,
} from "../src/db/schema";
import type { AppDeps } from "../src/deps.js";
import type { PhotoStore } from "../src/photos/store";
import { saveProfile } from "../src/profile/repo";
import { requestAccountDeletion, syncUser } from "../src/users/repo";
import {
  createTestDb,
  unusedAdvisor,
  unusedEquipmentIdentifier,
  unusedMealParser,
  unusedPhotoStore,
  unusedWorkoutAdvisor,
} from "./db";

const SECRET = new Uint8Array(32).fill(9);
const NOW = new Date("2026-12-01T04:00:00Z");
const TODAY = "2026-12-01";

describe("coach student data routes", () => {
  let app: ReturnType<typeof buildApp>;
  let t: Awaited<ReturnType<typeof createTestDb>>;
  let C: string;
  let C2: string;
  let S: string;
  let S2: string;
  let coachH: Record<string, string>;
  let studentH: Record<string, string>;
  let failSign = false;

  beforeAll(async () => {
    t = await createTestDb();
    C = (await syncUser(t.db, "UC", "Coach")).userId;
    C2 = (await syncUser(t.db, "UC2", "Coach Two")).userId;
    S = (await syncUser(t.db, "US", "Student")).userId;
    S2 = (await syncUser(t.db, "US2", "Other Student")).userId;
    coachH = { authorization: `Bearer ${await issueSession(SECRET, C)}` };
    studentH = { authorization: `Bearer ${await issueSession(SECRET, S)}` };
    const unused = async (): Promise<never> => {
      throw new Error("unused");
    };
    const photoStore: PhotoStore = {
      ...unusedPhotoStore,
      signedUrl: async (key) => {
        if (failSign) throw new Error("boom");
        return `https://signed/${key}`;
      },
    };
    const deps: AppDeps = {
      db: t.db,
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
      photoStore,
      sessionSecret: SECRET,
      corsOrigin: "http://localhost",
      now: () => NOW,
    };
    app = buildApp(deps);
  });
  afterAll(async () => {
    await app.close();
    await t.close();
  });
  beforeEach(async () => {
    failSign = false;
    await t.db.delete(dataAccessLog);
    await t.db.delete(dataShareEvents);
    await t.db.delete(coachStudents);
    await t.db.delete(coachSettings);
    await t.db.delete(meals);
    await t.db.delete(workoutSessions);
    await t.db.delete(bodyMetrics);
    await t.db.delete(userProfiles);
    await t.db.update(users).set({ status: "active" });
    for (const id of [C, C2]) {
      await t.db.update(users).set({ role: "coach" }).where(eq(users.id, id));
    }
    await t.db
      .update(users)
      .set({ displayName: "Coach" })
      .where(eq(users.id, C));
  });

  async function link(coach = C, student = S, replace = false) {
    const { inviteCode } = await getOrCreateCoachSettings(t.db, coach, NOW);
    const { result } = await joinCoach(t.db, inviteCode, student, replace, NOW);
    expect(result).toBe("linked");
  }
  const grant = async () => {
    await link();
    await shareWithCurrentCoach(t.db, S, true, NOW);
  };
  const url = (resource: string, id = S) => `/coach/students/${id}/${resource}`;
  const getAs = (path: string, headers = coachH) =>
    app.inject({ method: "GET", url: path, headers });
  const logRows = () =>
    t.db
      .select()
      .from(dataAccessLog)
      .orderBy(asc(dataAccessLog.accessedAt), asc(dataAccessLog.id));

  async function meal(
    status: "confirmed" | "draft",
    eatenOn = TODAY,
    userId = S,
  ) {
    const [m] = await t.db
      .insert(meals)
      .values({ userId, eatenOn, mealType: "lunch", status, source: "text" })
      .returning({ id: meals.id });
    const [f] = await t.db.select({ id: foods.id }).from(foods).limit(1);
    await t.db.insert(mealItems).values({
      mealId: m!.id,
      position: 0,
      foodId: f?.id ?? null,
      name: "x",
      grams: "100",
      quantity: "1",
      unit: "g",
      kcal: 200,
      proteinG: "10",
      carbG: "20",
      fatG: "5",
    });
    return m!.id;
  }
  const session = async (
    performedOn: string,
    endedAt: string | null,
    userId = S,
  ) => {
    const [row] = await t.db
      .insert(workoutSessions)
      .values({
        userId,
        performedOn,
        startedAt: new Date(`${performedOn}T01:00:00Z`),
        endedAt: endedAt ? new Date(endedAt) : null,
      })
      .returning({ id: workoutSessions.id });
    return row!.id;
  };

  const resources = [
    ["overview", "overview"],
    ["workouts", "workouts"],
    ["meals", `meals:${TODAY}`],
  ] as const;

  describe.each(resources)("%s access", (path) => {
    const cases: [string, () => Promise<void>, number][] = [
      ["unlinked student", async () => {}, 404],
      ["linked, not granted", () => link(), 403],
      [
        "revoked",
        async () => {
          await grant();
          await shareWithCurrentCoach(t.db, S, false, NOW);
        },
        403,
      ],
      [
        "removed",
        async () => {
          await grant();
          await unlinkStudent(t.db, C, S, NOW);
        },
        404,
      ],
      [
        "moved to another coach",
        async () => {
          await grant();
          await link(C2, S, true);
        },
        404,
      ],
      [
        "student deleted",
        async () => {
          await grant();
          await requestAccountDeletion(t.db, S, NOW, new Uint8Array(32));
        },
        404,
      ],
    ];
    it.each(cases)("%s", async (_name, setup, status) => {
      await setup();
      const res = await getAs(url(path));
      expect(res.statusCode).toBe(status);
      expect(res.json()).toEqual({
        error: status === 404 ? "not_found" : "not_allowed",
      });
      expect(await logRows()).toEqual([]);
    });

    it("the student is not a coach: 403, no log", async () => {
      await grant();
      const res = await getAs(url(path), studentH);
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual({ error: "not_allowed" });
      expect(await logRows()).toEqual([]);
    });

    it("a non-coach with a bad id gets 403, not 400", async () => {
      const res = await getAs(url(path, "nope"), studentH);
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual({ error: "not_allowed" });
    });

    it("granted: 200", async () => {
      await grant();
      expect((await getAs(url(path))).statusCode).toBe(200);
    });

    it("needs a session (401) and a uuid id (400)", async () => {
      await grant();
      const anon = await app.inject({ method: "GET", url: url(path) });
      expect(anon.statusCode).toBe(401);
      expect((await getAs(url(path, "nope"))).statusCode).toBe(400);
      expect(await logRows()).toEqual([]);
    });
  });

  it("writes one access row per request", async () => {
    await grant();
    for (const [path] of resources) await getAs(url(path));
    const rows = await logRows();
    // The clock is fixed, so the rows share a timestamp: compare as a set.
    expect(rows.map((r) => r.resource).sort()).toEqual([
      "meals:2026-12-01",
      "overview",
      "workouts",
    ]);
    for (const r of rows) {
      expect(r.coachName).toBe("Coach");
      expect(r.coachUserId).toBe(C);
      expect(r.studentUserId).toBe(S);
    }
  });

  describe("overview", () => {
    it("returns profile, metrics and week without birthYear", async () => {
      await grant();
      await saveProfile(
        t.db,
        S,
        {
          sex: "male",
          birthYear: 1996,
          heightCm: 175,
          weightKg: 70,
          activityLevel: "moderate",
          goal: "maintain",
          goalNote: "三個月深蹲 100kg",
        },
        TODAY,
      );
      await t.db
        .insert(bodyMetrics)
        .values({ userId: S, measuredOn: "2026-11-25", weightKg: "71" });
      await session("2026-12-01", "2026-12-01T03:00:00Z");
      const res = await getAs(url("overview"));
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.displayName).toBe("Student");
      expect(body.profile.age).toBe(30);
      expect(body.profile).not.toHaveProperty("birthYear");
      expect(body.profile.goalNote).toBe("三個月深蹲 100kg");
      expect(body.targets).not.toBeNull();
      expect(body.metrics.points).toHaveLength(2);
      expect(body.week.sessions).toBe(1);
    });

    it("no profile: profile and targets are null", async () => {
      await grant();
      const body = (await getAs(url("overview"))).json();
      expect(body.profile).toBeNull();
      expect(body.targets).toBeNull();
      expect(body.lastWorkoutOn).toBeNull();
      expect(body.lastMealOn).toBeNull();
    });

    it("rejects days outside 7/30/90", async () => {
      await grant();
      const res = await getAs(`${url("overview")}?days=14`);
      expect(res.statusCode).toBe(400);
      expect(await logRows()).toEqual([]);
      expect((await getAs(`${url("overview")}?days=7`)).statusCode).toBe(200);
    });

    it("lastWorkoutOn ignores unfinished sessions, lastMealOn ignores drafts", async () => {
      await grant();
      await session("2026-11-20", "2026-11-20T03:00:00Z");
      await session("2026-11-28", "2026-11-28T03:00:00Z");
      await session("2026-11-30", null);
      await meal("confirmed", "2026-11-27");
      await meal("confirmed", "2026-11-29");
      await meal("draft", "2026-11-30");
      // Another student's newer data must not leak in.
      await session("2026-12-01", "2026-12-01T03:00:00Z", S2);
      await meal("confirmed", "2026-12-01", S2);
      const body = (await getAs(url("overview"))).json();
      expect(body.lastWorkoutOn).toBe("2026-11-28");
      expect(body.lastMealOn).toBe("2026-11-29");
    });
  });

  describe("workouts", () => {
    it("lists this student's finished sessions only, paged by before", async () => {
      await grant();
      const a = await session("2026-11-28", "2026-11-28T03:00:00Z");
      const b = await session("2026-11-29", "2026-11-29T03:00:00Z");
      await session("2026-11-30", null);
      await session("2026-11-30", "2026-11-30T03:00:00Z", S2);
      const all = (await getAs(url("workouts"))).json();
      expect(all.entries.map((e: { id: string }) => e.id)).toEqual([b, a]);
      const older = (
        await getAs(`${url("workouts")}?before=2026-11-29T03:00:00.000Z`)
      ).json();
      expect(older.entries.map((e: { id: string }) => e.id)).toEqual([a]);
      expect((await getAs(`${url("workouts")}?before=nope`)).statusCode).toBe(
        400,
      );
    });
  });

  describe("meals", () => {
    it("shows confirmed meals with signed photo urls", async () => {
      await grant();
      const id = await meal("confirmed");
      await meal("draft");
      await t.db.insert(mealPhotos).values({
        mealId: id,
        objectKey: "k1",
        expiresAt: new Date("2027-01-01T00:00:00Z"),
      });
      const body = (await getAs(url("meals"))).json();
      expect(body.date).toBe(TODAY);
      expect(body.meals).toHaveLength(1);
      expect(body.meals[0].photoUrl).toBe("https://signed/k1");
      expect(body.meals[0]).not.toHaveProperty("photoKey");
      expect(body.consumed.kcal).toBe(200);
    });

    it("a signing failure leaves photoUrl null and still 200", async () => {
      await grant();
      const id = await meal("confirmed");
      await t.db.insert(mealPhotos).values({
        mealId: id,
        objectKey: "k1",
        expiresAt: new Date("2027-01-01T00:00:00Z"),
      });
      failSign = true;
      const res = await getAs(url("meals"));
      expect(res.statusCode).toBe(200);
      expect(res.json().meals[0].photoUrl).toBeNull();
    });

    it("a day without meals is 200 and still logged", async () => {
      await grant();
      const res = await getAs(`${url("meals")}?date=2027-06-01`);
      expect(res.statusCode).toBe(200);
      expect(res.json().meals).toEqual([]);
      expect((await logRows()).map((r) => r.resource)).toEqual([
        "meals:2027-06-01",
      ]);
    });

    it("a bad date is 400 and not logged", async () => {
      await grant();
      expect((await getAs(`${url("meals")}?date=abc`)).statusCode).toBe(400);
      expect(await logRows()).toEqual([]);
    });
  });

  it("a failed access-log write fails the request and returns no data", async () => {
    await grant();
    await meal("confirmed");
    await t.db.execute(sql`
      create function fail_access_log() returns trigger as $$
      begin raise exception 'log down'; end $$ language plpgsql`);
    await t.db.execute(sql`
      create trigger fail_access_log before insert on data_access_log
      for each row execute function fail_access_log()`);
    try {
      for (const [path] of resources) {
        const res = await getAs(url(path));
        expect(res.statusCode).toBe(500);
        expect(res.body).not.toContain("kcal");
      }
    } finally {
      await t.db.execute(sql`drop trigger fail_access_log on data_access_log`);
      await t.db.execute(sql`drop function fail_access_log()`);
    }
    expect(await logRows()).toEqual([]);
  });

  it("has no write routes", async () => {
    await grant();
    for (const method of ["PUT", "POST", "DELETE", "PATCH"] as const) {
      const res = await app.inject({
        method,
        url: url("meals"),
        headers: coachH,
        ...(method === "DELETE" ? {} : { payload: {} }),
      });
      expect(res.statusCode).toBe(404);
    }
    expect(await logRows()).toEqual([]);
  });
});
