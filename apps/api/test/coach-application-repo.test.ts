import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  getApplication,
  isAdmin,
  listPending,
  reviewApplication,
  submitApplication,
} from "../src/coach-application/repo";
import { coachProfiles, users } from "../src/db/schema";
import { requestAccountDeletion, syncUser } from "../src/users/repo";
import { createTestDb } from "./db";

const T0 = new Date("2026-12-01T00:00:00Z");
const T1 = new Date("2026-12-01T01:00:00Z");
const T2 = new Date("2026-12-01T02:00:00Z");

const INPUT = {
  fullName: "王小明",
  gym: "World Gym 中山店",
  intro: "五年經驗",
};
const INPUT2 = { fullName: "王小明", gym: "World Gym 信義店", intro: "改過" };

describe("coach application repo", () => {
  let t: Awaited<ReturnType<typeof createTestDb>>;
  let A: string;
  let B: string;
  let ADMIN: string;
  let n = 0;

  beforeAll(async () => {
    t = await createTestDb();
    ADMIN = (await syncUser(t.db, "UADMIN", "Admin")).userId;
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(async () => {
    await t.db.delete(coachProfiles);
    n += 1;
    A = (await syncUser(t.db, `UA${n}`, "Alice")).userId;
    B = (await syncUser(t.db, `UB${n}`, null)).userId;
  });

  const roleOf = async (id: string) =>
    (
      await t.db
        .select({ role: users.role })
        .from(users)
        .where(eq(users.id, id))
    )[0]?.role;

  const review = (
    userId: string,
    submittedAt: Date,
    decision: "approved" | "rejected",
    reason: string | null = null,
  ) =>
    reviewApplication(t.db, {
      userId,
      reviewerId: ADMIN,
      submittedAt,
      decision,
      reason,
      now: T2,
    });

  it("no row", async () => {
    expect(await getApplication(t.db, A)).toEqual({
      status: "none",
      application: null,
      rejectReason: null,
    });
  });

  it("manual coach without row", async () => {
    await t.db.update(users).set({ role: "coach" }).where(eq(users.id, A));
    expect(await getApplication(t.db, A)).toEqual({
      status: "approved",
      application: null,
      rejectReason: null,
    });
    expect(await submitApplication(t.db, A, INPUT, T0)).toBe(false);
  });

  it("submit then resubmit while pending", async () => {
    expect(await submitApplication(t.db, A, INPUT, T0)).toBe(true);
    expect(await submitApplication(t.db, A, INPUT2, T1)).toBe(false);
    expect(await getApplication(t.db, A)).toEqual({
      status: "pending",
      application: INPUT,
      rejectReason: null,
    });
  });

  it("reject then resubmit", async () => {
    await submitApplication(t.db, A, INPUT, T0);
    expect(await review(A, T0, "rejected", "請補場館")).toBe(true);
    expect(await getApplication(t.db, A)).toEqual({
      status: "rejected",
      application: INPUT,
      rejectReason: "請補場館",
    });
    expect(await submitApplication(t.db, A, INPUT2, T1)).toBe(true);
    expect(await getApplication(t.db, A)).toEqual({
      status: "pending",
      application: INPUT2,
      rejectReason: null,
    });
    const [row] = await t.db
      .select()
      .from(coachProfiles)
      .where(eq(coachProfiles.userId, A));
    expect(row?.reviewedAt).toBeNull();
    expect(row?.reviewedBy).toBeNull();
  });

  it("approve", async () => {
    await submitApplication(t.db, A, INPUT, T0);
    expect(await review(A, T0, "approved")).toBe(true);
    expect(await roleOf(A)).toBe("coach");
    expect((await getApplication(t.db, A)).status).toBe("approved");
    expect(await review(A, T0, "approved")).toBe(false);
  });

  it("reject keeps role", async () => {
    await submitApplication(t.db, A, INPUT, T0);
    await review(A, T0, "rejected");
    expect(await roleOf(A)).toBe("user");
  });

  it("stale submittedAt", async () => {
    await submitApplication(t.db, A, INPUT, T0);
    await review(A, T0, "rejected");
    await submitApplication(t.db, A, INPUT2, T1);
    expect(await review(A, T0, "approved")).toBe(false);
    expect(await roleOf(A)).toBe("user");
    expect(await review(A, T1, "approved")).toBe(true);
  });

  it("deleted applicant", async () => {
    await submitApplication(t.db, A, INPUT, T0);
    await requestAccountDeletion(t.db, A, T1, new Uint8Array(32));
    expect(await listPending(t.db)).toEqual([]);
    expect(await review(A, T0, "approved")).toBe(false);
    expect(await roleOf(A)).toBe("user");
  });

  it("demoted coach", async () => {
    await submitApplication(t.db, A, INPUT, T0);
    await review(A, T0, "approved");
    await t.db.update(users).set({ role: "user" }).where(eq(users.id, A));
    expect((await getApplication(t.db, A)).status).toBe("none");
    expect(await submitApplication(t.db, A, INPUT2, T1)).toBe(true);
    expect((await getApplication(t.db, A)).status).toBe("pending");
  });

  it("order", async () => {
    await submitApplication(t.db, A, INPUT, T1);
    await submitApplication(t.db, B, INPUT2, T0);
    const list = await listPending(t.db);
    expect(list.map((r) => r.userId)).toEqual([B, A]);
    expect(list[0]).toEqual({
      userId: B,
      displayName: "LINE 使用者",
      submittedAt: T0.toISOString(),
      ...INPUT2,
    });
    expect(list[1]?.displayName).toBe("Alice");
  });

  it("isAdmin", async () => {
    expect(await isAdmin(t.db, A)).toBe(false);
    await t.db.update(users).set({ isAdmin: true }).where(eq(users.id, A));
    expect(await isAdmin(t.db, A)).toBe(true);
  });
});
