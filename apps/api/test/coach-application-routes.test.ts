import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import type { AppDeps } from "../src/deps.js";
import { issueSession } from "../src/auth/session";
import { coachProfiles, users } from "../src/db/schema";
import { syncUser, type Db } from "../src/users/repo";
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
const INPUT = {
  fullName: "王小明",
  gym: "World Gym 中山店",
  intro: "五年經驗",
};

type Who = "u" | "c" | "admin";

describe("coach application routes", () => {
  let app: ReturnType<typeof buildApp>;
  let db: Db;
  let closeDb: () => Promise<void>;
  let ids: Record<Who, string>;
  let h: Record<Who, Record<string, string>>;
  let clock = NOW;
  let pushes: Parameters<AppDeps["notifyCoachApplication"]>[];
  let pushImpl: AppDeps["notifyCoachApplication"];

  beforeAll(async () => {
    const t = await createTestDb();
    db = t.db;
    closeDb = t.close;
    ids = {
      u: (await syncUser(db, "UU", "User")).userId,
      c: (await syncUser(db, "UC", "Coach")).userId,
      admin: (await syncUser(db, "UADMIN", "Admin")).userId,
    };
    await db.update(users).set({ role: "coach" }).where(eq(users.id, ids.c));
    await db
      .update(users)
      .set({ isAdmin: true })
      .where(eq(users.id, ids.admin));
    const auth = async (id: string) => ({
      authorization: `Bearer ${await issueSession(SECRET, id)}`,
    });
    h = {
      u: await auth(ids.u),
      c: await auth(ids.c),
      admin: await auth(ids.admin),
    };
    const unused = async (): Promise<never> => {
      throw new Error("unused");
    };
    const deps: AppDeps = {
      db,
      verifyServiceToken: unused,
      botServiceAccount: "bot@x",
      schedulerServiceAccount: "scheduler@x",
      verifyLineIdToken: unused,
      notifyWorkoutFinished: async () => {},
      notifyBooking: async () => {},
      notifyCoachApplication: (...args) => {
        pushes.push(args);
        return pushImpl(...args);
      },
      notifyTimeoutMs: 20,
      mealParser: unusedMealParser,
      equipmentIdentifier: unusedEquipmentIdentifier,
      advisor: unusedAdvisor,
      workoutAdvisor: unusedWorkoutAdvisor,
      photoStore: unusedPhotoStore,
      sessionSecret: SECRET,
      corsOrigin: "http://localhost",
      now: () => clock,
    };
    app = buildApp(deps);
  });
  afterAll(async () => {
    await app.close();
    await closeDb();
  });
  beforeEach(async () => {
    clock = NOW;
    pushes = [];
    pushImpl = async () => {};
    await db.delete(coachProfiles);
    await db.update(users).set({ role: "user" }).where(eq(users.id, ids.u));
  });

  const call = (
    method: "GET" | "PUT" | "POST",
    url: string,
    who: Who | null,
    payload?: object,
  ) =>
    app.inject({
      method,
      url,
      headers: who ? h[who] : {},
      ...(payload ? { payload } : {}),
    });

  const approveUrl = (id: string) => `/admin/coach-applications/${id}/approve`;
  const rejectUrl = (id: string) => `/admin/coach-applications/${id}/reject`;
  const submittedAt = NOW.toISOString();

  it("401 without a token", async () => {
    for (const [m, url] of [
      ["GET", "/coach-application"],
      ["PUT", "/coach-application"],
      ["GET", "/admin/coach-applications"],
      ["POST", approveUrl(ids.u)],
      ["POST", rejectUrl(ids.u)],
    ] as const) {
      expect((await call(m, url, null, {})).statusCode).toBe(401);
    }
  });

  it("403 on admin routes for users and coaches", async () => {
    for (const who of ["u", "c"] as const) {
      const list = await call("GET", "/admin/coach-applications", who);
      expect(list.statusCode).toBe(403);
      expect(list.json()).toEqual({ error: "not_allowed" });
      expect(
        (await call("POST", approveUrl(ids.u), who, { submittedAt }))
          .statusCode,
      ).toBe(403);
      expect(
        (await call("POST", rejectUrl(ids.u), who, { submittedAt })).statusCode,
      ).toBe(403);
    }
  });

  it("submits a trimmed application once", async () => {
    const res = await call("PUT", "/coach-application", "u", {
      fullName: "  王小明 ",
      gym: " World Gym 中山店",
      intro: "五年經驗\n",
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      status: "pending",
      application: INPUT,
      rejectReason: null,
    });
    expect((await call("GET", "/coach-application", "u")).json()).toEqual(
      res.json(),
    );
    const again = await call("PUT", "/coach-application", "u", INPUT);
    expect(again.statusCode).toBe(409);
    expect(again.json()).toEqual({ error: "conflict" });
  });

  it("409 for a coach", async () => {
    expect(
      (await call("PUT", "/coach-application", "c", INPUT)).statusCode,
    ).toBe(409);
  });

  it("400 for bad input, 200 at the limits", async () => {
    for (const bad of [
      { gym: "g", intro: "i" },
      { ...INPUT, fullName: "   " },
      { ...INPUT, fullName: "字".repeat(31) },
      { ...INPUT, gym: "字".repeat(51) },
      { ...INPUT, intro: "字".repeat(501) },
      { ...INPUT, extra: 1 },
    ]) {
      expect(
        (await call("PUT", "/coach-application", "u", bad)).statusCode,
      ).toBe(400);
    }
    const ok = await call("PUT", "/coach-application", "u", {
      fullName: "字".repeat(30),
      gym: "字".repeat(50),
      intro: "字".repeat(500),
    });
    expect(ok.statusCode).toBe(200);
  });

  it("lists pending applications for the admin", async () => {
    await call("PUT", "/coach-application", "u", INPUT);
    const res = await call("GET", "/admin/coach-applications", "admin");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      applications: [
        { userId: ids.u, displayName: "User", submittedAt, ...INPUT },
      ],
    });
  });

  it("approves once and the user becomes a coach", async () => {
    await call("PUT", "/coach-application", "u", INPUT);
    const res = await call("POST", approveUrl(ids.u), "admin", {
      submittedAt,
    });
    expect(res.statusCode).toBe(204);
    expect((await call("GET", "/me", "u")).json()).toMatchObject({
      role: "coach",
    });
    expect((await call("GET", "/coach/settings", "u")).statusCode).toBe(200);
    expect(
      (await call("POST", approveUrl(ids.u), "admin", { submittedAt }))
        .statusCode,
    ).toBe(409);
  });

  it("rejects with a reason", async () => {
    await call("PUT", "/coach-application", "u", INPUT);
    expect(
      (
        await call("POST", rejectUrl(ids.u), "admin", {
          submittedAt,
          reason: "字".repeat(201),
        })
      ).statusCode,
    ).toBe(400);
    const res = await call("POST", rejectUrl(ids.u), "admin", {
      submittedAt,
      reason: " 請補證明 ",
    });
    expect(res.statusCode).toBe(204);
    expect((await call("GET", "/coach-application", "u")).json()).toEqual({
      status: "rejected",
      application: INPUT,
      rejectReason: "請補證明",
    });
  });

  it("stores a blank reason as null", async () => {
    await call("PUT", "/coach-application", "u", INPUT);
    await call("POST", rejectUrl(ids.u), "admin", { submittedAt, reason: " " });
    expect(
      (await call("GET", "/coach-application", "u")).json().rejectReason,
    ).toBeNull();
  });

  it("409 for a stale submittedAt", async () => {
    await call("PUT", "/coach-application", "u", INPUT);
    await call("POST", rejectUrl(ids.u), "admin", { submittedAt });
    clock = new Date("2026-12-01T05:00:00Z");
    await call("PUT", "/coach-application", "u", INPUT);
    expect(
      (await call("POST", approveUrl(ids.u), "admin", { submittedAt }))
        .statusCode,
    ).toBe(409);
  });

  it("400 for a bad userId or submittedAt", async () => {
    expect(
      (await call("POST", approveUrl("nope"), "admin", { submittedAt }))
        .statusCode,
    ).toBe(400);
    expect(
      (await call("POST", approveUrl(ids.u), "admin", { submittedAt: "x" }))
        .statusCode,
    ).toBe(400);
    expect(
      (await call("POST", approveUrl(ids.u), "admin", {})).statusCode,
    ).toBe(400);
  });

  it("GET /me says whether the user is an admin", async () => {
    expect((await call("GET", "/me", "admin")).json()).toMatchObject({
      isAdmin: true,
    });
    expect((await call("GET", "/me", "u")).json()).toMatchObject({
      isAdmin: false,
    });
  });

  describe("push", () => {
    beforeEach(async () => {
      await call("PUT", "/coach-application", "u", INPUT);
    });

    it("tells the applicant about an approval", async () => {
      await call("POST", approveUrl(ids.u), "admin", { submittedAt });
      expect(pushes).toEqual([["UU", { result: "approved", reason: null }]]);
    });

    it("tells the applicant about a rejection with its reason", async () => {
      await call("POST", rejectUrl(ids.u), "admin", {
        submittedAt,
        reason: "請補證明",
      });
      expect(pushes).toEqual([
        ["UU", { result: "rejected", reason: "請補證明" }],
      ]);
    });

    it("does not push on 409", async () => {
      await call("POST", approveUrl(ids.u), "admin", { submittedAt });
      pushes = [];
      await call("POST", approveUrl(ids.u), "admin", { submittedAt });
      expect(pushes).toEqual([]);
    });

    it("keeps the review when the push fails", async () => {
      pushImpl = async () => {
        throw new Error("boom");
      };
      const res = await call("POST", approveUrl(ids.u), "admin", {
        submittedAt,
      });
      expect(res.statusCode).toBe(204);
      expect((await call("GET", "/coach-application", "u")).json().status).toBe(
        "approved",
      );
    });

    it("does not wait past the timeout", async () => {
      pushImpl = () => new Promise<never>(() => {});
      const res = await call("POST", rejectUrl(ids.u), "admin", {
        submittedAt,
      });
      expect(res.statusCode).toBe(204);
    });
  });
});
