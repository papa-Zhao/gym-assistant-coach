import { GoogleAuth } from "google-auth-library";
import type {
  NotifyBooking,
  NotifyCoachApplication,
  NotifyWorkoutFinished,
} from "../deps.js";

const TIMEOUT_MS = 5000;

interface BotNotifierOptions {
  fetchImpl?: typeof fetch;
  /** Returns a Google ID token for the audience; injectable for tests. */
  getIdToken?: (audience: string) => Promise<string>;
}

const defaultGetIdToken = async (audience: string): Promise<string> => {
  const client = await new GoogleAuth().getIdTokenClient(audience);
  return client.idTokenProvider.fetchIdToken(audience);
};

/**
 * Pushes the finish summary to the bot. Rejects on any non-2xx response; the
 * error carries no response body and no token.
 */
export function createBotNotifier(
  botUrl: string,
  audience: string,
  opts: BotNotifierOptions = {},
): NotifyWorkoutFinished {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const getIdToken = opts.getIdToken ?? defaultGetIdToken;
  return async (lineUserId, summary, templateName) => {
    const token = await getIdToken(audience);
    const res = await fetchImpl(`${botUrl}/internal/notify/workout-finished`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ lineUserId, summary, templateName }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`bot notify failed with status ${res.status}`);
  };
}

/** Pushes one coach application result; same auth and failure rules as above. */
export function createCoachApplicationNotifier(
  botUrl: string,
  audience: string,
  opts: BotNotifierOptions = {},
): NotifyCoachApplication {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const getIdToken = opts.getIdToken ?? defaultGetIdToken;
  return async (lineUserId, notice) => {
    const token = await getIdToken(audience);
    const res = await fetchImpl(`${botUrl}/internal/notify/coach-application`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ lineUserId, ...notice }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`bot notify failed with status ${res.status}`);
  };
}

/** Pushes one booking card to the bot; same auth and failure rules as above. */
export function createBookingNotifier(
  botUrl: string,
  audience: string,
  opts: BotNotifierOptions = {},
): NotifyBooking {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const getIdToken = opts.getIdToken ?? defaultGetIdToken;
  return async (lineUserId, notice) => {
    const token = await getIdToken(audience);
    const res = await fetchImpl(`${botUrl}/internal/notify/booking`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ lineUserId, ...notice }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`bot notify failed with status ${res.status}`);
  };
}
