import { and, eq, sql } from "drizzle-orm";
import type { IncomingHttpHeaders } from "node:http";
import { webhookEvents as events } from "../db/schema";
import type { Db } from "../users/repo";

export interface EventClaim {
  eventId: string;
  attempt: string;
}

export const eventClaimSchema = {
  body: {
    type: "object",
    required: ["eventId", "attempt"],
    properties: {
      eventId: { type: "string", pattern: "^[a-zA-Z0-9_-]{1,128}$" },
      attempt: { type: "string", format: "uuid" },
    },
    additionalProperties: false,
  },
} as const;

export async function beginEvent(db: Db, claim: EventClaim, now: Date) {
  const leaseUntil = new Date(now.getTime() + 120_000);
  const acquired = await db
    .insert(events)
    .values({ ...claim, leaseUntil })
    .onConflictDoUpdate({
      target: events.eventId,
      set: { attempt: claim.attempt, leaseUntil, aiStarted: false },
      setWhere: sql`not ${events.completed} and ${events.leaseUntil} <= ${now.toISOString()}::timestamptz`,
    })
    .returning({ id: events.eventId });
  if (acquired.length) return { acquired: true };
  const [existing] = await db
    .select({ completed: events.completed })
    .from(events)
    .where(eq(events.eventId, claim.eventId));
  // A previous delivery may have crashed before its business write committed.
  // Ask LINE to retry until that lease expires or its owner completes.
  if (!existing?.completed) throw new PendingWebhook();
  return { acquired: false };
}

function activeClaim({ eventId, attempt }: EventClaim) {
  return and(
    eq(events.eventId, eventId),
    eq(events.attempt, attempt),
    eq(events.completed, false),
  );
}

export function finishEvent(db: Db, claim: EventClaim) {
  return db.update(events).set({ completed: true }).where(activeClaim(claim));
}

/**
 * Take the right to run the slow AI step once per attempt. A duplicate
 * delivery of the same attempt is refused before it can spend a second use.
 */
export type Claim = () => Promise<void>;

export const claimFor =
  (db: Db, headers: IncomingHttpHeaders): Claim =>
  async () => {
    const eventId = headers["x-webhook-event-id"];
    const attempt = headers["x-webhook-attempt"];
    if (eventId === undefined && attempt === undefined) return;
    if (typeof eventId !== "string" || typeof attempt !== "string")
      throw new InactiveWebhook();
    const taken = await db
      .update(events)
      .set({ aiStarted: true })
      .where(
        and(activeClaim({ eventId, attempt }), eq(events.aiStarted, false)),
      )
      .returning({ id: events.eventId });
    if (!taken.length) throw new InactiveWebhook();
  };

/** Runs a terminal write with the claim receipt; the slow work stays outside. */
export type Commit = <R>(write: (tx: Db) => Promise<R>) => Promise<R>;

export const commitTo =
  (db: Db, headers: IncomingHttpHeaders): Commit =>
  (write) =>
    webhookWrite(db, headers, write);

export class PendingWebhook extends Error {}
export class InactiveWebhook extends Error {}

/** Lock the claim and commit a terminal action's receipt with its business writes. */
export async function webhookWrite<T>(
  db: Db,
  headers: IncomingHttpHeaders,
  write: (tx: Db) => Promise<T>,
  terminal = true,
): Promise<T> {
  const eventId = headers["x-webhook-event-id"];
  const attempt = headers["x-webhook-attempt"];
  // Other internal clients and the previous bot release have no event context.
  if (eventId === undefined && attempt === undefined) return write(db);
  if (typeof eventId !== "string" || typeof attempt !== "string")
    throw new InactiveWebhook();
  return db.transaction(async (tx) => {
    const owned = await tx
      .update(events)
      .set({ completed: terminal })
      .where(activeClaim({ eventId, attempt }))
      .returning({ id: events.eventId });
    if (!owned.length) throw new InactiveWebhook();
    return write(tx);
  });
}
