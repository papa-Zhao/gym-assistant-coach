import { displayedBinding } from "./coach-binding";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { issueSession } from "../src/auth/session";
import { getOrCreateCoachSettings, joinCoach } from "../src/coach/repo";
import {
  coachSettings,
  coachStudents,
  dataShareEvents,
  users,
} from "../src/db/schema";
import type { AppDeps } from "../src/deps.js";
import { syncUser } from "../src/users/repo";
import {
  createTestDb,
  unusedMealParser,
  unusedPhotoStore,
  unusedAdvisor,
  unusedEquipmentIdentifier,
  unusedWorkoutAdvisor,
} from "./db";

const SECRET = new Uint8Array(32).fill(9);
const NOW = new Date("2026-12-01T04:00:00Z");

describe("data share routes", () => {
  let app: ReturnType<typeof buildApp>;
  let t: Awaited<ReturnType<typeof createTestDb>>;
  let C: string;
  let S: string;
  let h: Record<string, string>;

  beforeAll(async () => {
    t = await createTestDb();
    C = (await syncUser(t.db, "UC", "Coach")).userId;
    S = (await syncUser(t.db, "US", "Student")).userId;
    await t.db.update(users).set({ role: "coach" }).where(eq(users.id, C));
    h = { authorization: `Bearer ${await issueSession(SECRET, S)}` };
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
    await t.db.delete(dataShareEvents);
    await t.db.delete(coachStudents);
    await t.db.delete(coachSettings);
  });

  const link = async () => {
    const { inviteCode } = await getOrCreateCoachSettings(t.db, C, NOW);
    const { result } = await joinCoach(t.db, inviteCode, S, false, NOW);
    expect(result).toBe("linked");
  };
  const get = () =>
    app.inject({ method: "GET", url: "/my-coach/data-share", headers: h });
  const put = async (payload?: object) =>
    app.inject({
      method: "PUT",
      url: "/my-coach/data-share",
      headers: h,
      ...(payload
        ? { payload: { binding: await displayedBinding(t.db, S), ...payload } }
        : {}),
    });
  const notGranted = {
    coach: { name: "Coach", binding: expect.any(Object) },
    granted: false,
    grantedAt: null,
  };

  it("needs a session (401)", async () => {
    for (const method of ["GET", "PUT"] as const) {
      const res = await app.inject({
        method,
        url: "/my-coach/data-share",
        ...(method === "PUT" ? { payload: { granted: true } } : {}),
      });
      expect(res.statusCode).toBe(401);
      expect(res.json()).toEqual({ error: "unauthorized" });
    }
  });

  it("without a coach: GET has coach null, PUT is 404 and writes nothing", async () => {
    const res = await get();
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      coach: null,
      granted: false,
      grantedAt: null,
    });
    for (const granted of [true, false]) {
      const r = await put({ granted });
      expect(r.statusCode).toBe(404);
      expect(r.json()).toEqual({ error: "not_found" });
    }
    expect(await t.db.select().from(dataShareEvents)).toEqual([]);
  });

  it("requires the displayed binding for consent", async () => {
    await link();
    const res = await app.inject({
      method: "PUT",
      url: "/my-coach/data-share",
      headers: h,
      payload: { granted: true },
    });
    expect(res.statusCode).toBe(400);
    expect(await t.db.select().from(dataShareEvents)).toHaveLength(0);
  });

  it("grants and revokes once linked", async () => {
    await link();
    expect((await get()).json()).toEqual(notGranted);
    const on = await put({ granted: true });
    expect(on.statusCode).toBe(200);
    expect(on.json()).toEqual({
      coach: { name: "Coach", binding: expect.any(Object) },
      granted: true,
      grantedAt: NOW.toISOString(),
    });
    expect((await get()).json()).toEqual(on.json());
    const off = await put({ granted: false });
    expect(off.statusCode).toBe(200);
    expect(off.json()).toEqual(notGranted);
  });

  it.each([
    ["extra field", { granted: true, x: 1 }],
    ["string yes", { granted: "yes" }],
    ["string true", { granted: "true" }],
    ["number 1", { granted: 1 }],
    ["null", { granted: null }],
    ["array", { granted: [true] }],
    ["missing granted", {}],
    ["no body", undefined],
  ])("rejects %s with 400 and changes nothing", async (_name, payload) => {
    await link();
    const res = await put(payload);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "bad_request" });
    expect(await t.db.select().from(dataShareEvents)).toEqual([]);
  });
});
