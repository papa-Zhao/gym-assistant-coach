import type { FastifyBaseLogger } from "fastify";
import type { AppDeps, BookingNoticePayload } from "../deps.js";
import { deadline } from "../notify/deadline";
import { findLineUserId } from "../users/repo";

const DEFAULT_NOTIFY_TIMEOUT_MS = 5000;

export interface PendingNotice {
  /** Null when the other side has no account any more; the notice is skipped. */
  recipientUserId: string | null;
  notice: BookingNoticePayload;
}

/**
 * Pushes booking notices one after another. Call only after the transaction
 * has committed. Never throws: a missing LINE id, a failure or a timeout is
 * skipped or logged by error name and event kind only (no LINE id, no names).
 */
export async function sendBookingNotices(
  deps: Pick<AppDeps, "db" | "notifyBooking" | "notifyTimeoutMs">,
  notices: PendingNotice[],
  log: FastifyBaseLogger,
): Promise<void> {
  const timeoutMs = deps.notifyTimeoutMs ?? DEFAULT_NOTIFY_TIMEOUT_MS;
  for (const { recipientUserId, notice } of notices) {
    if (recipientUserId === null) continue;
    const limit = deadline(timeoutMs);
    try {
      const lineUserId = await findLineUserId(deps.db, recipientUserId);
      if (!lineUserId) continue;
      await Promise.race([
        deps.notifyBooking(lineUserId, notice),
        limit.promise,
      ]);
    } catch (err) {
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
}
