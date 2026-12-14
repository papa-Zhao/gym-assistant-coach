import { AI_DAILY_LIMITS, taipeiDate, type AiKind } from "@gac/shared";
import { createHmac } from "node:crypto";
import { and, eq, lt, ne, sql } from "drizzle-orm";
import { aiQuotaDaily, aiUsageDaily, users } from "../db/schema";
import type { Db } from "../users/repo";
import { AiUnavailable } from "./structured-call";

export interface AiTokenUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheCreation: number;
}

export function quotaIdentity(
  secret: Uint8Array,
  lineUserId: string,
  day: string,
): string {
  return createHmac("sha256", secret)
    .update(`gac/ai-quota/v1\0${day}\0${lineUserId}`)
    .digest("hex");
}

/** Account accounting survives as long as the account. The enforcement key lasts one Taipei day. */
export async function reserveAiUse(
  db: Db,
  secret: Uint8Array,
  userId: string,
  kind: AiKind,
  day: string,
): Promise<string | null> {
  return db.transaction(async (tx) => {
    const [user] = await tx
      .select({ lineUserId: users.lineUserId })
      .from(users)
      .where(and(eq(users.id, userId), ne(users.status, "deleted")))
      .for("update");
    if (!user) return null;

    const identity = quotaIdentity(secret, user.lineUserId, day);
    // Seed from any account usage recorded before this ledger was deployed.
    await tx
      .insert(aiQuotaDaily)
      .values({
        day,
        identity,
        kind,
        count: sql`coalesce((select ${aiUsageDaily.count} from ${aiUsageDaily} where ${rowKey(userId, kind, day)}), 0)`,
      })
      .onConflictDoNothing();
    const reserved = await tx
      .update(aiQuotaDaily)
      .set({ count: sql`${aiQuotaDaily.count} + 1` })
      .where(
        and(
          quotaRow(identity, kind, day),
          lt(aiQuotaDaily.count, AI_DAILY_LIMITS[kind]),
        ),
      )
      .returning({ identity: aiQuotaDaily.identity });
    if (!reserved.length) return null;
    await tx
      .insert(aiUsageDaily)
      .values({ userId, day, kind, count: 1 })
      .onConflictDoUpdate({
        target: [aiUsageDaily.userId, aiUsageDaily.day, aiUsageDaily.kind],
        set: { count: sql`${aiUsageDaily.count} + 1` },
      });
    return identity;
  });
}

function quotaRow(identity: string, kind: AiKind, day: string) {
  return and(
    eq(aiQuotaDaily.identity, identity),
    eq(aiQuotaDaily.kind, kind),
    eq(aiQuotaDaily.day, day),
  );
}

export async function purgeExpiredAiQuota(db: Db, now: Date): Promise<void> {
  await db.delete(aiQuotaDaily).where(lt(aiQuotaDaily.day, taipeiDate(now)));
}

/** Use the reserved identity even if the user deleted their account during the call. */
export async function releaseAiUse(
  db: Db,
  identity: string,
  userId: string,
  kind: AiKind,
  day: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .update(aiQuotaDaily)
      .set({ count: sql`greatest(${aiQuotaDaily.count} - 1, 0)` })
      .where(quotaRow(identity, kind, day));
    await tx
      .update(aiUsageDaily)
      .set({ count: sql`greatest(${aiUsageDaily.count} - 1, 0)` })
      .where(rowKey(userId, kind, day));
  });
}

export async function addAiTokens(
  db: Db,
  userId: string,
  kind: AiKind,
  day: string,
  usage: AiTokenUsage,
): Promise<void> {
  await db
    .insert(aiUsageDaily)
    .values({
      userId,
      day,
      kind,
      count: 0,
      inputTokens: usage.input,
      outputTokens: usage.output,
      cacheReadTokens: usage.cacheRead,
      cacheCreationTokens: usage.cacheCreation,
    })
    .onConflictDoUpdate({
      target: [aiUsageDaily.userId, aiUsageDaily.day, aiUsageDaily.kind],
      set: {
        inputTokens: sql`${aiUsageDaily.inputTokens} + ${usage.input}`,
        outputTokens: sql`${aiUsageDaily.outputTokens} + ${usage.output}`,
        cacheReadTokens: sql`${aiUsageDaily.cacheReadTokens} + ${usage.cacheRead}`,
        cacheCreationTokens: sql`${aiUsageDaily.cacheCreationTokens} + ${usage.cacheCreation}`,
      },
    });
}

function rowKey(userId: string, kind: AiKind, day: string) {
  return and(
    eq(aiUsageDaily.userId, userId),
    eq(aiUsageDaily.day, day),
    eq(aiUsageDaily.kind, kind),
  );
}

type AiUseOutcome<T> =
  { kind: "limit" } | { kind: "unavailable" } | { kind: "done"; result: T };

/**
 * Reserve a use, run the AI call, record its tokens. An AiUnavailable gives
 * the use back; any other error propagates and keeps the reservation.
 */
export async function withAiUse<T extends { usage: AiTokenUsage }>(
  deps: { db: Db; sessionSecret: Uint8Array },
  userId: string,
  kind: AiKind,
  now: Date,
  call: () => Promise<T>,
): Promise<AiUseOutcome<T>> {
  const day = taipeiDate(now);
  const { db, sessionSecret } = deps;
  const identity = await reserveAiUse(db, sessionSecret, userId, kind, day);
  if (!identity) return { kind: "limit" };
  let result: T;
  try {
    result = await call();
  } catch (err) {
    if (err instanceof AiUnavailable) {
      await releaseAiUse(db, identity, userId, kind, day);
      return { kind: "unavailable" };
    }
    throw err;
  }
  await addAiTokens(db, userId, kind, day, result.usage);
  return { kind: "done", result };
}
