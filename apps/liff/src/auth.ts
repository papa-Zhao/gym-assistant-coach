import {
  CONSENT_VERSION,
  type ApiError,
  type LiffAuthResponse,
} from "@gac/shared";

export type AuthState =
  | { kind: "loading" }
  | { kind: "ready"; displayName: string }
  | { kind: "consent_required" }
  | { kind: "error" };

/** The subset of the `@line/liff` default export that this app uses. */
export interface LiffLike {
  init(config: { liffId: string }): Promise<void>;
  isLoggedIn(): boolean;
  login(config?: { redirectUri?: string }): void;
  getIDToken(): string | null;
  logout(): void;
  closeWindow(): void;
}

interface LoginDeps {
  liff: LiffLike;
  liffId: string | undefined;
  apiUrl: string | undefined;
  fetchImpl?: typeof fetch;
}

/** A request that never answers (dead socket after the app was backgrounded) must fail, not hang. */
export const REQUEST_TIMEOUT_MS = 15_000;

export async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit = {},
): Promise<Response> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetchImpl(url, { ...init, signal: ctl.signal });
  } finally {
    clearTimeout(timer);
  }
}

const RELOGIN_KEY = "gac_relogin_at";

/** True when the ID token's `exp` is past (or within 30s), so LINE would reject it. */
function idTokenExpired(token: string): boolean {
  try {
    const part = token.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/");
    const { exp } = JSON.parse(atob(part)) as { exp?: number };
    return typeof exp === "number" && exp * 1000 < Date.now() + 30_000;
  } catch {
    return false;
  }
}

/**
 * LIFF caches the ID token (~1h life). After a long background the cache is
 * stale and a plain reload reuses it, so drop it and sign in again. Guarded so
 * a persistent failure cannot loop.
 */
function freshLogin(liff: LiffLike): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOGIN_KEY) ?? 0);
    if (Date.now() - last < 60_000) return false;
    sessionStorage.setItem(RELOGIN_KEY, String(Date.now()));
  } catch {
    // storage blocked: still try once
  }
  liff.logout();
  liff.login({ redirectUri: window.location.href });
  return true;
}

// The session token lives in memory only (spec §4); never written to storage.
let accessToken: string | null = null;

export function getAccessToken(): string | null {
  return accessToken;
}

export async function login(deps: LoginDeps): Promise<AuthState> {
  const { liff, liffId, apiUrl } = deps;
  const fetchImpl = deps.fetchImpl ?? fetch;
  if (!liffId || !apiUrl) return { kind: "error" };
  try {
    await liff.init({ liffId });
    if (!liff.isLoggedIn()) {
      // Without a redirectUri LIFF returns to the endpoint URL and the
      // path and query (e.g. an invite code) are lost.
      liff.login({ redirectUri: window.location.href });
      return { kind: "loading" };
    }
    const idToken = liff.getIDToken();
    if (!idToken || idTokenExpired(idToken)) {
      return freshLogin(liff) ? { kind: "loading" } : { kind: "error" };
    }

    const res = await fetchWithTimeout(fetchImpl, `${apiUrl}/auth/liff`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ idToken }),
    });
    if (res.status === 401) {
      return freshLogin(liff) ? { kind: "loading" } : { kind: "error" };
    }
    if (res.status === 403) {
      const body = (await res.json().catch(() => null)) as ApiError | null;
      return body?.error === "consent_required"
        ? { kind: "consent_required" }
        : { kind: "error" };
    }
    if (!res.ok) return { kind: "error" };
    return ready((await res.json()) as LiffAuthResponse);
  } catch {
    return { kind: "error" };
  }
}

function ready(data: LiffAuthResponse): Extract<AuthState, { kind: "ready" }> {
  accessToken = data.accessToken;
  return { kind: "ready", displayName: data.displayName };
}

export type ConsentResult =
  | Extract<AuthState, { kind: "ready" }>
  /** The page showed an older version than the api's: reload it. */
  | { kind: "stale" }
  | { kind: "failed" };

interface ConsentDeps {
  /** Already initialised and logged in (login returned consent_required). */
  liff: LiffLike;
  apiUrl: string | undefined;
  fetchImpl?: typeof fetch;
}

/** Records consent to the current version and starts a session. */
export async function acceptConsent(deps: ConsentDeps): Promise<ConsentResult> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  try {
    const idToken = deps.liff.getIDToken();
    if (!idToken || !deps.apiUrl) return { kind: "failed" };
    const res = await fetchWithTimeout(
      fetchImpl,
      `${deps.apiUrl}/auth/liff/consent`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ idToken, version: CONSENT_VERSION }),
      },
    );
    if (res.status === 409) return { kind: "stale" };
    if (!res.ok) return { kind: "failed" };
    return ready((await res.json()) as LiffAuthResponse);
  } catch {
    return { kind: "failed" };
  }
}
