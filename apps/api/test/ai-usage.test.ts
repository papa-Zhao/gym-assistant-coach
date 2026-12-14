import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import {
  addAiTokens,
  quotaIdentity,
  purgeExpiredAiQuota,
  releaseAiUse,
  reserveAiUse,
} from "../src/ai/usage";
import { aiQuotaDaily, aiUsageDaily, users } from "../src/db/schema";
import {
  consentFromLiff,
  requestAccountDeletion,
  syncUser,
} from "../src/users/repo";
import { createTestDb } from "./db";

const SECRET = new Uint8Array(32);
const DAY = "2026-10-22";

describe("ai usage", () => {
  let close: (() => Promise<void>) | undefined;
  afterEach(async () => {
    await close?.();
    close = undefined;
  });

  async function setup() {
    const t = await createTestDb();
    close = t.close;
    const { userId } = await syncUser(t.db, "U1", "Amy");
    const rows = async (id = userId) =>
      t.db.select().from(aiUsageDaily).where(eq(aiUsageDaily.userId, id));
    return { ...t, userId, rows };
  }

  it("allows 20 text uses then refuses", async () => {
    const { db, userId, rows } = await setup();
    for (let i = 0; i < 20; i++) {
      expect(await reserveAiUse(db, SECRET, userId, "text", DAY)).toBeTruthy();
    }
    expect(await reserveAiUse(db, SECRET, userId, "text", DAY)).toBeNull();
    expect((await rows())[0]?.count).toBe(20);
  });

  it("grants exactly the limit under concurrent calls", async () => {
    const { db, userId, rows } = await setup();
    const results = await Promise.all(
      Array.from({ length: 25 }, () =>
        reserveAiUse(db, SECRET, userId, "text", DAY),
      ),
    );
    expect(results.filter(Boolean)).toHaveLength(20);
    expect((await rows())[0]?.count).toBe(20);
  });

  it("keeps a verified LINE identity's quota across deletion and re-consent, then expires it", async () => {
    const { db, userId } = await setup();
    const now = new Date(DAY + "T12:00:00+08:00");
    for (let i = 0; i < 20; i++)
      await reserveAiUse(db, SECRET, userId, "text", DAY);
    await requestAccountDeletion(db, userId, now, SECRET);
    const newUser = await consentFromLiff(db, "U1", "Amy");
    expect(newUser).not.toBe(userId);
    expect(await reserveAiUse(db, SECRET, newUser, "text", DAY)).toBeNull();
    const other = await consentFromLiff(db, "U2", "Bob");
    expect(await reserveAiUse(db, SECRET, other, "text", DAY)).toBeTruthy();
    const next = new Date("2026-10-23T00:00:00+08:00");
    expect(
      await reserveAiUse(db, SECRET, newUser, "text", "2026-10-23"),
    ).toBeTruthy();
    await purgeExpiredAiQuota(db, next);
    expect(await db.select().from(aiQuotaDaily)).toMatchObject([
      { day: "2026-10-23", count: 1 },
    ]);
  });

  it("retains pre-deployment usage when deletion is the first action after rollout", async () => {
    const { db, userId } = await setup();
    await db
      .insert(aiUsageDaily)
      .values({ userId, day: DAY, kind: "photo", count: 10 });
    await requestAccountDeletion(
      db,
      userId,
      new Date(DAY + "T12:00:00+08:00"),
      SECRET,
    );
    const nextUser = await consentFromLiff(db, "U1", null);
    expect(await reserveAiUse(db, SECRET, nextUser, "photo", DAY)).toBeNull();
  });

  it("counts each day and kind separately", async () => {
    const { db, userId } = await setup();
    for (let i = 0; i < 20; i++)
      await reserveAiUse(db, SECRET, userId, "text", DAY);
    expect(
      await reserveAiUse(db, SECRET, userId, "text", "2026-10-23"),
    ).toBeTruthy();
    expect(await reserveAiUse(db, SECRET, userId, "chat", DAY)).toBeTruthy();
    expect(await reserveAiUse(db, SECRET, userId, "text", DAY)).toBeNull();
  });

  it("release gives back one use and never goes below zero", async () => {
    const { db, userId, rows } = await setup();
    await reserveAiUse(db, SECRET, userId, "text", DAY);
    await reserveAiUse(db, SECRET, userId, "text", DAY);
    await releaseAiUse(
      db,
      quotaIdentity(SECRET, "U1", DAY),
      userId,
      "text",
      DAY,
    );
    expect((await rows())[0]?.count).toBe(1);
    await releaseAiUse(
      db,
      quotaIdentity(SECRET, "U1", DAY),
      userId,
      "text",
      DAY,
    );
    await releaseAiUse(
      db,
      quotaIdentity(SECRET, "U1", DAY),
      userId,
      "text",
      DAY,
    );
    expect((await rows())[0]?.count).toBe(0);
  });

  it("sums token usage across calls", async () => {
    const { db, userId, rows } = await setup();
    const usage = { input: 100, output: 20, cacheRead: 5, cacheCreation: 7 };
    await reserveAiUse(db, SECRET, userId, "text", DAY);
    await addAiTokens(db, userId, "text", DAY, usage);
    await addAiTokens(db, userId, "text", DAY, usage);
    expect((await rows())[0]).toMatchObject({
      count: 1,
      inputTokens: 200,
      outputTokens: 40,
      cacheReadTokens: 10,
      cacheCreationTokens: 14,
    });
  });

  it("deletes usage rows with the user", async () => {
    const { db, userId, rows } = await setup();
    await reserveAiUse(db, SECRET, userId, "text", DAY);
    await db.delete(users).where(eq(users.id, userId));
    expect(await rows()).toHaveLength(0);
  });
});
