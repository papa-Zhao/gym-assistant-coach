import { and, asc, eq, isNull, lte, or, sql } from "drizzle-orm";
import { aiUsageAnonymousDaily, aiUsageDaily, users } from "../db/schema";
import { mealPhotoPrefix, type PhotoStore } from "../photos/store";
import type { Db } from "../users/repo";

export const DELETION_GRACE_DAYS = 6;
const PURGE_BATCH = 100;
const DAY_MS = 86_400_000;
// Leave time for the in-flight account and response before the scheduler deadline.
const RUN_BUDGET_MS = 210_000;

interface PurgeLog {
  warn(fields: object, msg: string): void;
}

const silent: PurgeLog = { warn: () => {} };

export async function purgeDeletedUsers(
  db: Db,
  photoStore: PhotoStore,
  now: Date,
  log: PurgeLog = silent,
): Promise<number> {
  const deadline = Date.now() + RUN_BUDGET_MS;
  const cutoff = new Date(now.getTime() - DELETION_GRACE_DAYS * DAY_MS);
  const due = and(eq(users.status, "deleted"), lte(users.deletedAt, cutoff));
  // Include deferred failures so they stay visible even during backoff.
  const [oldest] = await db
    .select({ deletedAt: users.deletedAt })
    .from(users)
    .where(due)
    .orderBy(asc(users.deletedAt))
    .limit(1);
  if (oldest?.deletedAt) {
    const oldestOverdueSeconds = Math.floor(
      (cutoff.getTime() - oldest.deletedAt.getTime()) / 1000,
    );
    if (oldestOverdueSeconds >= 12 * 3600) {
      log.warn(
        { event: "purge_overdue", oldestOverdueSeconds },
        "Account purge approaching its seven-day deadline",
      );
    }
  }

  let removed = 0;
  while (Date.now() < deadline) {
    const batch = await db
      .select({ id: users.id, attempts: users.purgeAttempts })
      .from(users)
      .where(
        and(due, or(isNull(users.purgeRetryAt), lte(users.purgeRetryAt, now))),
      )
      .orderBy(asc(users.purgeAttempts), asc(users.deletedAt), asc(users.id))
      .limit(PURGE_BATCH);
    if (batch.length === 0) break;
    for (const { id, attempts } of batch) {
      if (Date.now() >= deadline) return removed;
      try {
        await photoStore.deletePrefix(mealPhotoPrefix(id));
        const deleted = await deleteAccountRows(db, id);
        if (deleted) removed++;
      } catch (err) {
        const delayMinutes = 15 * 2 ** Math.min(attempts, 3);
        await db
          .update(users)
          .set({
            purgeAttempts: attempts + 1,
            purgeRetryAt: new Date(now.getTime() + delayMinutes * 60_000),
          })
          .where(and(eq(users.id, id), eq(users.purgeAttempts, attempts), due));
        log.warn(
          {
            err: { name: err instanceof Error ? err.name : "unknown" },
            delayMinutes,
          },
          "Account purge failed and will retry",
        );
      }
    }
  }
  return removed;
}

async function deleteAccountRows(db: Db, id: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    // Concurrent runs may have listed the same account. Only its lock
    // owner transfers usage, and a later transaction sees no row.
    const [row] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, id), eq(users.status, "deleted")))
      .for("update");
    if (!row) return false;
    await tx
      .insert(aiUsageAnonymousDaily)
      .select(
        tx
          .select({
            day: aiUsageDaily.day,
            kind: aiUsageDaily.kind,
            count: sql<number>`sum(${aiUsageDaily.count})::int`.as("count"),
            inputTokens: sql<number>`sum(${aiUsageDaily.inputTokens})::int`.as(
              "input_tokens",
            ),
            outputTokens:
              sql<number>`sum(${aiUsageDaily.outputTokens})::int`.as(
                "output_tokens",
              ),
            cacheReadTokens:
              sql<number>`sum(${aiUsageDaily.cacheReadTokens})::int`.as(
                "cache_read_tokens",
              ),
            cacheCreationTokens:
              sql<number>`sum(${aiUsageDaily.cacheCreationTokens})::int`.as(
                "cache_creation_tokens",
              ),
          })
          .from(aiUsageDaily)
          .where(eq(aiUsageDaily.userId, id))
          .groupBy(aiUsageDaily.day, aiUsageDaily.kind),
      )
      .onConflictDoUpdate({
        target: [aiUsageAnonymousDaily.day, aiUsageAnonymousDaily.kind],
        set: {
          count: sql`${aiUsageAnonymousDaily.count} + excluded.count`,
          inputTokens: sql`${aiUsageAnonymousDaily.inputTokens} + excluded.input_tokens`,
          outputTokens: sql`${aiUsageAnonymousDaily.outputTokens} + excluded.output_tokens`,
          cacheReadTokens: sql`${aiUsageAnonymousDaily.cacheReadTokens} + excluded.cache_read_tokens`,
          cacheCreationTokens: sql`${aiUsageAnonymousDaily.cacheCreationTokens} + excluded.cache_creation_tokens`,
        },
      });
    // Everything else the user owns goes with the row (on delete cascade).
    await tx.delete(users).where(eq(users.id, id));
    return true;
  });
}
