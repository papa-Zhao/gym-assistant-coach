import { shareWithCurrentCoach } from "./coach-binding";
import { CONSENT_VERSION } from "@gac/shared";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { getDataShare, hasActiveGrant } from "../src/coach/data-share-repo";
import {
  getOrCreateCoachSettings,
  joinCoach,
  unlinkStudent,
} from "../src/coach/repo";
import {
  coachSettings,
  coachStudents,
  dataShareEvents,
  users,
} from "../src/db/schema";
import { requestAccountDeletion, syncUser } from "../src/users/repo";
import { createTestDb } from "./db";

const NOW = new Date("2026-12-01T00:00:00Z");
const LATER = new Date("2026-12-02T00:00:00Z");
const LATEST = new Date("2026-12-03T00:00:00Z");

describe("data share repo", () => {
  let t: Awaited<ReturnType<typeof createTestDb>>;
  let C: string;
  let C2: string;
  let S: string;

  beforeAll(async () => {
    t = await createTestDb();
    C = (await syncUser(t.db, "UC", "Coach")).userId;
    C2 = (await syncUser(t.db, "UC2", "Coach Two")).userId;
    S = (await syncUser(t.db, "US", "Student")).userId;
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(async () => {
    await t.db.delete(dataShareEvents);
    await t.db.delete(coachStudents);
    await t.db.delete(coachSettings);
    await t.db.update(users).set({ status: "active" });
    for (const id of [C, C2]) {
      await t.db.update(users).set({ role: "coach" }).where(eq(users.id, id));
    }
  });

  async function link(coach: string, student = S, replace = false, at = NOW) {
    const { inviteCode } = await getOrCreateCoachSettings(t.db, coach, NOW);
    const { result } = await joinCoach(t.db, inviteCode, student, replace, at);
    expect(result).toBe("linked");
  }

  const events = () =>
    t.db.select().from(dataShareEvents).orderBy(asc(dataShareEvents.at));

  it("defaults to not granted", async () => {
    await link(C);
    expect(await getDataShare(t.db, S)).toEqual({
      coach: { name: "Coach", binding: expect.any(Object) },
      granted: false,
      grantedAt: null,
    });
  });

  it("no coach", async () => {
    expect(await getDataShare(t.db, S)).toEqual({
      coach: null,
      granted: false,
      grantedAt: null,
    });
    expect(await shareWithCurrentCoach(t.db, S, true, NOW)).toBeNull();
    expect(await events()).toEqual([]);
  });

  it("grant then revoke writes two events", async () => {
    await link(C);
    expect(await shareWithCurrentCoach(t.db, S, true, NOW)).toEqual({
      coach: { name: "Coach", binding: expect.any(Object) },
      granted: true,
      grantedAt: NOW.toISOString(),
    });
    expect(await hasActiveGrant(t.db, C, S)).toBe(true);
    expect(await shareWithCurrentCoach(t.db, S, false, LATER)).toEqual({
      coach: { name: "Coach", binding: expect.any(Object) },
      granted: false,
      grantedAt: null,
    });
    expect(await hasActiveGrant(t.db, C, S)).toBe(false);
    const rows = await events();
    expect(rows.map((r) => r.event)).toEqual(["granted", "revoked"]);
    for (const row of rows) {
      expect(row).toMatchObject({
        coachUserId: C,
        coachName: "Coach",
        studentUserId: S,
        privacyVersion: CONSENT_VERSION,
      });
    }
    expect(rows.map((r) => r.at)).toEqual([NOW, LATER]);
  });

  it("granting twice is a no-op", async () => {
    await link(C);
    await shareWithCurrentCoach(t.db, S, true, NOW);
    const again = await shareWithCurrentCoach(t.db, S, true, LATER);
    expect(again?.grantedAt).toBe(NOW.toISOString());
    expect(await events()).toHaveLength(1);
  });

  it("grant after revoke is active again", async () => {
    await link(C);
    await shareWithCurrentCoach(t.db, S, true, NOW);
    await shareWithCurrentCoach(t.db, S, false, LATER);
    const again = await shareWithCurrentCoach(t.db, S, true, LATEST);
    expect(again?.grantedAt).toBe(LATEST.toISOString());
    expect(await hasActiveGrant(t.db, C, S)).toBe(true);
  });

  it("coach removing the student revokes", async () => {
    await link(C);
    await shareWithCurrentCoach(t.db, S, true, NOW);
    await unlinkStudent(t.db, C, S, LATER);
    expect(await hasActiveGrant(t.db, C, S)).toBe(false);
    expect((await events()).at(-1)?.event).toBe("revoked");
    const [row] = await t.db.select().from(coachStudents);
    expect(row?.dataShareRevokedAt).toEqual(LATER);
  });

  it("switching coach revokes the old one", async () => {
    await link(C);
    await shareWithCurrentCoach(t.db, S, true, NOW);
    await link(C2, S, true, LATER);
    expect(await hasActiveGrant(t.db, C, S)).toBe(false);
    expect(
      (await events()).filter((e) => e.coachUserId === C).at(-1)?.event,
    ).toBe("revoked");
    expect(await getDataShare(t.db, S)).toEqual({
      coach: { name: "Coach Two", binding: expect.any(Object) },
      granted: false,
      grantedAt: null,
    });
  });

  it("relinking the same coach starts unshared", async () => {
    await link(C);
    await shareWithCurrentCoach(t.db, S, true, NOW);
    await unlinkStudent(t.db, C, S, LATER);
    await link(C);
    expect((await getDataShare(t.db, S)).granted).toBe(false);
    expect(await hasActiveGrant(t.db, C, S)).toBe(false);
    const [row] = await t.db.select().from(coachStudents);
    expect(row).toMatchObject({
      dataShareGrantedAt: null,
      dataShareRevokedAt: null,
    });
  });

  it("account deletion revokes", async () => {
    // A throwaway student: deletion rewrites the LINE id for good.
    const gone = (await syncUser(t.db, "UGone", "Gone")).userId;
    await link(C, gone);
    await shareWithCurrentCoach(t.db, gone, true, NOW);
    await requestAccountDeletion(t.db, gone, LATER, new Uint8Array(32));
    expect(await hasActiveGrant(t.db, C, gone)).toBe(false);
    expect((await events()).at(-1)?.event).toBe("revoked");
  });

  it("coach account deletion revokes the student's grant", async () => {
    // A throwaway coach: deletion rewrites the LINE id for good.
    const gone = (await syncUser(t.db, "UGoneCoach", "Gone Coach")).userId;
    await t.db.update(users).set({ role: "coach" }).where(eq(users.id, gone));
    await link(gone);
    await shareWithCurrentCoach(t.db, S, true, NOW);
    await requestAccountDeletion(t.db, gone, LATER, new Uint8Array(32));
    expect(await hasActiveGrant(t.db, gone, S)).toBe(false);
    expect((await events()).at(-1)).toMatchObject({
      event: "revoked",
      coachUserId: gone,
      studentUserId: S,
      at: LATER,
    });
  });

  it("unlink without a grant writes no event", async () => {
    await link(C);
    await unlinkStudent(t.db, C, S, LATER);
    expect(await events()).toEqual([]);
  });
});
