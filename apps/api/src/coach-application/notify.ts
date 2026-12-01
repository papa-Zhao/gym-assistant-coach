import type { FastifyBaseLogger } from "fastify";
import type { AppDeps, CoachApplicationNotice } from "../deps.js";
import { deadline } from "../notify/deadline";
import { findLineUserId } from "../users/repo";

const DEFAULT_NOTIFY_TIMEOUT_MS = 5000;

/**
 * Pushes the review result to the applicant. Call only after the review has
 * committed. Never throws: a missing LINE id is skipped; a failure or timeout
 * is logged by error name and result only (no LINE id, no reason).
 */
export async function sendCoachApplicationNotice(
  deps: Pick<AppDeps, "db" | "notifyCoachApplication" | "notifyTimeoutMs">,
  userId: string,
  notice: CoachApplicationNotice,
  log: FastifyBaseLogger,
): Promise<void> {
  const limit = deadline(deps.notifyTimeoutMs ?? DEFAULT_NOTIFY_TIMEOUT_MS);
  try {
    await Promise.race([
      (async () => {
        const lineUserId = await findLineUserId(deps.db, userId);
        if (lineUserId) await deps.notifyCoachApplication(lineUserId, notice);
      })(),
      limit.promise,
    ]);
  } catch (err) {
    log.warn(
      {
        err: { name: err instanceof Error ? err.name : "unknown" },
        result: notice.result,
      },
      "coach application notify failed",
    );
  } finally {
    limit.clear();
  }
}
