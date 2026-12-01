import type { FastifyBaseLogger } from "fastify";
import type { AppDeps, BookingNoticePayload } from "../deps.js";
import type { CancelledBooking } from "../coach/repo";
import { deadline } from "../notify/deadline";
import { findLineUserId } from "../users/repo";

const DEFAULT_NOTIFY_TIMEOUT_MS = 5000;

export interface PendingNotice {
  /** Null when the other side has no account any more; the notice is skipped. */
  recipientUserId: string | null;
  notice: BookingNoticePayload;
}

/** The card for a booking a state change cancelled; `otherName` is who acted. */
export function cancelNotice(
  b: CancelledBooking,
  reason: BookingNoticePayload["reason"],
  otherName: string,
): BookingNoticePayload {
  return {
    event: "cancelled",
    kind: b.prior === "pending" ? "withdrawn" : "cancelled",
    reason,
    coachName: b.coachName,
    studentName: b.studentName,
    otherName,
    startsAt: b.startsAt,
    endsAt: b.endsAt,
    expiresAt: null,
  };
}

const TIMEOUT_MESSAGE = "timeout";

/**
 * Pushes booking notices one after another. Call only after the transaction
 * has committed. Never throws: a missing LINE id, a failure or a timeout is
 * skipped or logged by error name and event kind only (no LINE id, no names).
 * The whole batch is bounded by 2 × notifyTimeoutMs; after any timeout the
 * notices that have not started yet are skipped and counted in one log line.
 */
export async function sendBookingNotices(
  deps: Pick<AppDeps, "db" | "notifyBooking" | "notifyTimeoutMs">,
  notices: PendingNotice[],
  log: FastifyBaseLogger,
): Promise<void> {
  const timeoutMs = deps.notifyTimeoutMs ?? DEFAULT_NOTIFY_TIMEOUT_MS;
  const overall = deadline(2 * timeoutMs);
  let stopped = false;
  let skipped = 0;
  try {
    for (const { recipientUserId, notice } of notices) {
      if (recipientUserId === null) continue;
      if (stopped) {
        skipped++;
        continue;
      }
      const limit = deadline(timeoutMs);
      try {
        await Promise.race([
          (async () => {
            const lineUserId = await findLineUserId(deps.db, recipientUserId);
            if (lineUserId) await deps.notifyBooking(lineUserId, notice);
          })(),
          limit.promise,
          overall.promise,
        ]);
      } catch (err) {
        if (err instanceof Error && err.message === TIMEOUT_MESSAGE) {
          stopped = true;
        }
        log.warn(
          {
            err: { name: err instanceof Error ? err.name : "unknown" },
            event: notice.event,
            kind: notice.kind,
          },
          "booking notify failed",
        );
      } finally {
        limit.clear();
      }
    }
  } finally {
    overall.clear();
  }
  if (skipped > 0)
    log.warn({ skipped }, "booking notify skipped after timeout");
}
