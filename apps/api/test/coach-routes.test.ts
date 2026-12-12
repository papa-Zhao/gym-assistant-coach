import { shareWithCurrentCoach } from "./coach-binding";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import type { AppDeps } from "../src/deps.js";
import { issueSession } from "../src/auth/session";
import { eq } from "drizzle-orm";
import { coachSettings, coachStudents, users } from "../src/db/schema";

import { syncUser, type Db } from "../src/users/repo";
import {
  createTestDb,
  unusedMealParser,
  unusedPhotoStore,
  unusedAdvisor,
  unusedEquipmentIdentifier,
  unusedWorkoutAdvisor,
} from "./db";

const SECRET = new Uint8Array(32).fill(9);

describe("coach routes", () => {
  let app: ReturnType<typeof buildApp>;
  let db: Db;
  let closeDb: () => Promise<void>;
  let ids: Record<"c" | "c2" | "s1" | "s2", string>;
  let h: Record<"c" | "c2" | "s1" | "s2", Record<string, string>>;

  beforeAll(async () => {
    const t = await createTestDb();
    db = t.db;
    closeDb = t.close;
    ids = {
      c: (await syncUser(db, "UC", "Coach")).userId,
      c2: (await syncUser(db, "UC2", "Coach Two")).userId,
      s1: (await syncUser(db, "US1", "Student One")).userId,
      s2: (await syncUser(db, "US2", "Student Two")).userId,
    };
    for (const id of [ids.c, ids.c2]) {
      await db.update(users).set({ role: "coach" }).where(eq(users.id, id));
    }
    const auth = async (id: string) => ({
      authorization: `Bearer ${await issueSession(SECRET, id)}`,
    });
    h = {
      c: await auth(ids.c),
      c2: await auth(ids.c2),
      s1: await auth(ids.s1),
      s2: await auth(ids.s2),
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
      notifyCoachApplication: async () => {},
      mealParser: unusedMealParser,
      equipmentIdentifier: unusedEquipmentIdentifier,
      advisor: unusedAdvisor,
      workoutAdvisor: unusedWorkoutAdvisor,
      photoStore: unusedPhotoStore,
      sessionSecret: SECRET,
      corsOrigin: "http://localhost",
      now: () => new Date("2026-12-01T04:00:00Z"),
    };
    app = buildApp(deps);
  });
  afterAll(async () => {
    await app.close();
    await closeDb();
  });
  beforeEach(async () => {
    await db.delete(coachStudents);
    await db.delete(coachSettings);
  });

  type Who = keyof typeof ids;
  const call = (
    method: "GET" | "POST" | "PATCH" | "DELETE",
    url: string,
    who: Who,
    payload?: object,
  ) =>
    app.inject({
      method,
      url,
      headers: h[who],
      ...(payload ? { payload } : {}),
    });
  const codeOf = async (who: Who = "c") =>
    (await call("GET", "/coach/settings", who)).json().inviteCode as string;

  it("GET /coach/settings is 403 not_allowed for a regular user", async () => {
    const res = await call("GET", "/coach/settings", "s1");
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: "not_allowed" });
  });

  it("coach routes need a session (401)", async () => {
    const res = await app.inject({ method: "GET", url: "/coach/settings" });
    expect(res.statusCode).toBe(401);
  });

  it("GET /coach/settings returns selfBookingEnabled true and an inviteCode for a coach", async () => {
    const res = await call("GET", "/coach/settings", "c");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      selfBookingEnabled: true,
      inviteCode: expect.stringMatching(/^[A-Z2-9]{10}$/),
    });
  });

  it("PATCH /coach/settings toggles selfBookingEnabled and rejects extra fields with 400", async () => {
    const off = await call("PATCH", "/coach/settings", "c", {
      selfBookingEnabled: false,
    });
    expect(off.statusCode).toBe(200);
    expect(off.json().selfBookingEnabled).toBe(false);
    const extra = await call("PATCH", "/coach/settings", "c", {
      selfBookingEnabled: true,
      inviteCode: "X",
    });
    expect(extra.statusCode).toBe(400);
    expect(extra.json()).toEqual({ error: "bad_request" });
    expect(
      (
        await call("PATCH", "/coach/settings", "s1", {
          selfBookingEnabled: true,
        })
      ).statusCode,
    ).toBe(403);
  });

  it("POST /coach/invite-code returns a new code; GET /join/<old> is then 404", async () => {
    const old = await codeOf();
    const res = await call("POST", "/coach/invite-code", "c");
    expect(res.statusCode).toBe(200);
    expect(res.json().inviteCode).not.toBe(old);
    expect((await call("GET", `/join/${old}`, "s1")).statusCode).toBe(404);
    expect(
      (await call("GET", `/join/${res.json().inviteCode}`, "s1")).statusCode,
    ).toBe(200);
  });

  it("GET /join/:code shows coachName and alreadyLinked=false", async () => {
    const res = await call("GET", `/join/${await codeOf()}`, "s1");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      coachName: "Coach",
      currentCoachName: null,
      alreadyLinked: false,
    });
  });

  it("POST /join/:code links; GET /coach/students lists the student", async () => {
    const res = await call("POST", `/join/${await codeOf()}`, "s1");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ result: "linked" });
    const list = await call("GET", "/coach/students", "c");
    expect(list.statusCode).toBe(200);
    expect(list.json().students).toEqual([
      {
        userId: ids.s1,
        displayName: "Student One",
        linkedAt: "2026-12-01T04:00:00.000Z",
        dataShared: false,
        unreadComments: 0,
      },
    ]);
  });

  it("GET /coach/students reports dataShared after grant and revoke", async () => {
    await call("POST", `/join/${await codeOf()}`, "s1");
    const shared = async () =>
      (await call("GET", "/coach/students", "c")).json().students[0].dataShared;
    await shareWithCurrentCoach(
      db,
      ids.s1,
      true,
      new Date("2026-12-01T05:00:00Z"),
    );
    expect(await shared()).toBe(true);
    await shareWithCurrentCoach(
      db,
      ids.s1,
      false,
      new Date("2026-12-01T06:00:00Z"),
    );
    expect(await shared()).toBe(false);
  });

  it("POST /join/:code twice returns already_linked", async () => {
    const code = await codeOf();
    await call("POST", `/join/${code}`, "s1");
    const res = await call("POST", `/join/${code}`, "s1");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ result: "already_linked" });
  });

  it("POST /join/:code for another coach is 409 conflict, then 200 with { replace: true }", async () => {
    await call("POST", `/join/${await codeOf("c")}`, "s1");
    const code2 = await codeOf("c2");
    const preview = await call("GET", `/join/${code2}`, "s1");
    expect(preview.json()).toMatchObject({ currentCoachName: "Coach" });
    const res = await call("POST", `/join/${code2}`, "s1");
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "conflict" });
    const ok = await call("POST", `/join/${code2}`, "s1", { replace: true });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ result: "linked" });
    expect((await call("GET", "/coach/students", "c")).json().students).toEqual(
      [],
    );
  });

  it("POST /join/:code with the coach's own code is 403", async () => {
    const code = await codeOf();
    const res = await call("POST", `/join/${code}`, "c");
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: "not_allowed" });
    expect((await call("GET", `/join/${code}`, "c")).statusCode).toBe(403);
  });

  it("POST /join/<unknown> is 404", async () => {
    const res = await call("POST", "/join/ZZZZZZZZZZ", "s1");
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: "not_found" });
  });

  it("GET /join/bad!code is 400", async () => {
    const res = await call("GET", "/join/bad!code", "s1");
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "bad_request" });
    expect((await call("GET", "/join/abc", "s1")).statusCode).toBe(400);
  });

  it("DELETE /coach/students/:id unlinks and is 404 the second time", async () => {
    await call("POST", `/join/${await codeOf()}`, "s1");
    const url = `/coach/students/${ids.s1}`;
    expect((await call("DELETE", url, "c")).statusCode).toBe(204);
    const again = await call("DELETE", url, "c");
    expect(again.statusCode).toBe(404);
    expect(again.json()).toEqual({ error: "not_found" });
    expect((await call("DELETE", "/coach/students/nope", "c")).statusCode).toBe(
      400,
    );
  });

  it("a coach cannot unlink another coach's student (404)", async () => {
    await call("POST", `/join/${await codeOf("c")}`, "s1");
    const res = await call("DELETE", `/coach/students/${ids.s1}`, "c2");
    expect(res.statusCode).toBe(404);
    expect(
      (await call("GET", "/coach/students", "c")).json().students,
    ).toHaveLength(1);
  });
});
