import { shareWithCurrentCoach } from "./coach-binding";
import { PROGRAM_LIMITS, type ProgramInput, type Template } from "@gac/shared";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { issueSession } from "../src/auth/session";

import { listBuiltinStrength } from "../src/coach/program-repo";
import {
  getOrCreateCoachSettings,
  joinCoach,
  unlinkStudent,
} from "../src/coach/repo";
import {
  coachSettings,
  coachStudents,
  dataAccessLog,
  dataShareEvents,
  exercises,
  users,
  workoutTemplates,
} from "../src/db/schema";
import type { AppDeps } from "../src/deps.js";
import { requestAccountDeletion, syncUser } from "../src/users/repo";
import { createCustomExercise, deleteTemplate } from "../src/workouts/repo";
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
const MISSING = "00000000-0000-4000-8000-000000000000";

describe("coach program routes", () => {
  let app: ReturnType<typeof buildApp>;
  let t: Awaited<ReturnType<typeof createTestDb>>;
  let C: string;
  let C2: string;
  let S: string;
  let coachH: Record<string, string>;
  let coach2H: Record<string, string>;
  let studentH: Record<string, string>;
  let strength: string[];
  let cardio: string;

  beforeAll(async () => {
    t = await createTestDb();
    C = (await syncUser(t.db, "UC", "Coach")).userId;
    C2 = (await syncUser(t.db, "UC2", "Coach Two")).userId;
    S = (await syncUser(t.db, "US", "Student")).userId;
    coachH = { authorization: `Bearer ${await issueSession(SECRET, C)}` };
    coach2H = { authorization: `Bearer ${await issueSession(SECRET, C2)}` };
    studentH = { authorization: `Bearer ${await issueSession(SECRET, S)}` };
    strength = (await listBuiltinStrength(t.db)).map((e) => e.id);
    const [c] = await t.db
      .select({ id: exercises.id })
      .from(exercises)
      .where(and(eq(exercises.kind, "cardio"), eq(exercises.isCustom, false)))
      .limit(1);
    cardio = c!.id;
    const unused = async (): Promise<never> => {
      throw new Error("unused");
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
      photoStore: unusedPhotoStore,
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
    await t.db.delete(workoutTemplates);
    await t.db.delete(dataAccessLog);
    await t.db.delete(dataShareEvents);
    await t.db.delete(coachStudents);
    await t.db.delete(coachSettings);
    await t.db.update(users).set({ status: "active", deletedAt: null });
    for (const id of [C, C2]) {
      await t.db.update(users).set({ role: "coach" }).where(eq(users.id, id));
    }
  });

  async function link(coach = C, replace = false) {
    const { inviteCode } = await getOrCreateCoachSettings(t.db, coach, NOW);
    const { result } = await joinCoach(t.db, inviteCode, S, replace, NOW);
    expect(result).toBe("linked");
  }

  const input = (name = "Day A", ids = strength.slice(0, 2)): ProgramInput => ({
    name,
    items: ids.map((exerciseId) => ({ exerciseId, sets: 3, reps: 10 })),
  });

  const base = (id = S) => `/coach/students/${id}/programs`;
  const call = (
    method: "GET" | "POST" | "PUT" | "DELETE",
    url: string,
    payload?: unknown,
    headers = coachH,
  ) =>
    app.inject({
      method,
      url,
      headers,
      ...(payload === undefined ? {} : { payload: payload as object }),
    });

  async function create(name = "Day A", headers = coachH) {
    const res = await call("POST", base(), input(name), headers);
    expect(res.statusCode).toBe(201);
    return res.json<Template>();
  }

  /** Every route once; a fresh program id where one is needed. */
  const routes: [string, (id: string) => ReturnType<typeof call>][] = [
    ["GET list", () => call("GET", base())],
    ["POST", () => call("POST", base(), input())],
    ["PUT", (id) => call("PUT", `${base()}/${id}`, input("x"))],
    ["DELETE", (id) => call("DELETE", `${base()}/${id}`)],
  ];

  it("rejects a student calling the coach routes", async () => {
    await link();
    for (const url of ["/coach/exercises", base()]) {
      const res = await call("GET", url, undefined, studentH);
      expect(res.statusCode).toBe(403);
    }
    const res = await call("POST", base(), { bad: true }, studentH);
    expect(res.statusCode).toBe(403);
  });

  it.each(routes)(
    "%s works for a linked student without a grant",
    async (_, run) => {
      await link();
      const program = await create("first");
      const res = await run(program.id);
      expect([200, 201, 204]).toContain(res.statusCode);
    },
  );

  it.each(routes)("%s works with an active grant too", async (_, run) => {
    await link();
    await shareWithCurrentCoach(t.db, S, true, NOW);
    const program = await create("first");
    expect([200, 201, 204]).toContain((await run(program.id)).statusCode);
  });

  it.each(routes)("%s is 404 without a live link", async (_, run) => {
    // Never linked.
    expect((await run(MISSING)).statusCode).toBe(404);

    // Removed by the coach.
    await link();
    const program = await create();
    expect(await unlinkStudent(t.db, C, S, NOW)).toBeTruthy();
    expect((await run(program.id)).statusCode).toBe(404);

    // The student moved to another coach.
    await link();
    await link(C2, true);
    expect((await run(program.id)).statusCode).toBe(404);

    // The student asked to delete the account.
    await t.db.delete(coachStudents);
    await link();
    await requestAccountDeletion(t.db, S, NOW, new Uint8Array(32));
    expect((await run(program.id)).statusCode).toBe(404);
  });

  it("lists built-in strength exercises, not the coach's own", async () => {
    const custom = await createCustomExercise(t.db, C, {
      nameZh: "教練自訂",
      kind: "strength",
      muscleGroup: "chest",
      equipment: "barbell",
    });
    const res = await call("GET", "/coach/exercises");
    expect(res.statusCode).toBe(200);
    const ids = res.json<{ id: string; kind: string }[]>().map((e) => e.id);
    expect(ids).toEqual(strength);
    expect(ids).not.toContain(custom.id);
    expect(ids).not.toContain(cardio);
  });

  it("creates, lists, updates and deletes", async () => {
    await link();
    const created = await create();
    expect(created).toMatchObject({ name: "Day A", assignedBy: "Coach" });

    const list = await call("GET", base());
    expect(list.json()).toEqual({ programs: [created] });

    const put = await call("PUT", `${base()}/${created.id}`, {
      name: "  Day B  ",
      items: [{ exerciseId: strength[3], sets: 5, reps: 5 }],
    });
    expect(put.statusCode).toBe(200);
    expect(put.json<Template>()).toMatchObject({
      id: created.id,
      name: "Day B",
    });

    const del = await call("DELETE", `${base()}/${created.id}`);
    expect(del.statusCode).toBe(204);
    expect((await call("GET", base())).json()).toEqual({ programs: [] });
  });

  it("rejects bad input with 400", async () => {
    await link();
    const custom = await createCustomExercise(t.db, C, {
      nameZh: "自訂",
      kind: "strength",
      muscleGroup: "chest",
      equipment: "barbell",
    });
    const one = (over: Record<string, unknown>) => ({
      name: "x",
      items: [{ exerciseId: strength[0], sets: 3, reps: 10, ...over }],
    });
    const bad: unknown[] = [
      { ...input(), name: "   " },
      { ...input(), name: "x".repeat(PROGRAM_LIMITS.nameMax + 1) },
      { name: "x", items: [] },
      input("x", strength.slice(0, PROGRAM_LIMITS.items + 1)),
      one({ sets: 0 }),
      one({ sets: PROGRAM_LIMITS.sets.max + 1 }),
      one({ reps: 0 }),
      one({ reps: 101 }),
      one({ sets: 2.5 }),
      input("x", [strength[0]!, strength[0]!]),
      input("x", [cardio]),
      input("x", [custom.id]),
      input("x", [MISSING]),
    ];
    for (const payload of bad) {
      const res = await call("POST", base(), payload);
      expect(res.statusCode, JSON.stringify(payload)).toBe(400);
      expect(res.json()).toEqual({ error: "bad_request" });
    }
    expect((await call("GET", base())).json()).toEqual({ programs: [] });
  });

  it("answers 409 program_limit past the cap", async () => {
    await link();
    await t.db.insert(workoutTemplates).values(
      Array.from({ length: PROGRAM_LIMITS.perStudent }, (_, i) => ({
        userId: S,
        name: `D${i}`,
        assignedByCoachId: C,
        assignedByCoachName: "Coach",
      })),
    );
    const res = await call("POST", base(), input());
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "program_limit" });
  });

  it("is 404 for templates the coach did not assign to this student", async () => {
    await link(C2);
    const fromC2 = await create("from C2", coach2H);
    await link(C, true);
    const [own] = await t.db
      .insert(workoutTemplates)
      .values({ userId: S, name: "own" })
      .returning({ id: workoutTemplates.id });
    for (const id of [fromC2.id, own!.id, MISSING]) {
      expect((await call("PUT", `${base()}/${id}`, input())).statusCode).toBe(
        404,
      );
      expect((await call("DELETE", `${base()}/${id}`)).statusCode).toBe(404);
    }
    expect((await call("GET", base())).json()).toEqual({ programs: [] });
  });

  it("is 404 on edit after the student deleted the template", async () => {
    await link();
    const created = await create();
    await deleteTemplate(t.db, S, created.id);
    const res = await call("PUT", `${base()}/${created.id}`, input("x"));
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: "not_found" });
    // The link itself is fine: the list still answers.
    expect((await call("GET", base())).statusCode).toBe(200);
  });

  it("never writes the access log", async () => {
    await link();
    await shareWithCurrentCoach(t.db, S, true, NOW);
    const created = await create();
    await call("GET", base());
    await call("PUT", `${base()}/${created.id}`, input("x"));
    await call("DELETE", `${base()}/${created.id}`);
    expect(await t.db.select().from(dataAccessLog)).toEqual([]);
  });
});
