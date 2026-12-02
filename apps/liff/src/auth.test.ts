import { describe, expect, it, vi } from "vitest";
import { CONSENT_VERSION } from "@gac/shared";
import { acceptConsent, login, type LiffLike } from "./auth";

function fakeLiff(overrides: Partial<LiffLike> = {}): LiffLike {
  return {
    init: vi.fn().mockResolvedValue(undefined),
    isLoggedIn: vi.fn().mockReturnValue(true),
    login: vi.fn(),
    getIDToken: vi.fn().mockReturnValue("id-token"),
    logout: vi.fn(),
    closeWindow: vi.fn(),
    ...overrides,
  };
}

const json = (status: number, body: unknown) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

const base = { liffId: "liff-1", apiUrl: "https://api.test" };

describe("login", () => {
  it("drops a stale LIFF session and signs in again on 401 (once per minute)", async () => {
    sessionStorage.clear();
    const liff = fakeLiff();
    const fetchImpl = vi.fn(() => json(401, { error: "unauthorized" }));
    expect(await login({ ...base, liff, fetchImpl })).toEqual({
      kind: "loading",
    });
    expect(liff.logout).toHaveBeenCalledTimes(1);
    expect(liff.login).toHaveBeenCalledWith({
      redirectUri: window.location.href,
    });
    // second try right away: no loop
    expect(await login({ ...base, liff, fetchImpl })).toEqual({
      kind: "error",
    });
    expect(liff.logout).toHaveBeenCalledTimes(1);
  });

  it("signs in again when the ID token is already expired, without calling the api", async () => {
    sessionStorage.clear();
    const exp = Math.floor(Date.now() / 1000) - 60;
    const tok = `h.${btoa(JSON.stringify({ exp }))}.s`;
    const liff = fakeLiff({ getIDToken: vi.fn().mockReturnValue(tok) });
    const fetchImpl = vi.fn();
    expect(await login({ ...base, liff, fetchImpl })).toEqual({
      kind: "loading",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("errors instead of hanging when the request never answers", async () => {
    vi.useFakeTimers();
    const fetchImpl = vi.fn(
      (_u: unknown, init?: RequestInit) =>
        new Promise<Response>((_, rej) =>
          init?.signal?.addEventListener("abort", () =>
            rej(new Error("abort")),
          ),
        ),
    );
    const p = login({
      ...base,
      liff: fakeLiff(),
      fetchImpl: fetchImpl as never,
    });
    await vi.advanceTimersByTimeAsync(16_000);
    expect(await p).toEqual({ kind: "error" });
    vi.useRealTimers();
  });

  it("logs in when not logged in", async () => {
    const liff = fakeLiff({ isLoggedIn: vi.fn().mockReturnValue(false) });
    const fetchImpl = vi.fn();
    const state = await login({ ...base, liff, fetchImpl });
    expect(liff.init).toHaveBeenCalledWith({ liffId: "liff-1" });
    // Back to the same page and query (e.g. /join?code=…) after logging in.
    expect(liff.login).toHaveBeenCalledWith({
      redirectUri: window.location.href,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(state).toEqual({ kind: "loading" });
  });

  it("returns ready with display name", async () => {
    const fetchImpl = vi.fn(() =>
      json(200, { accessToken: "a", expiresIn: 3600, displayName: "小明" }),
    );
    const state = await login({ ...base, liff: fakeLiff(), fetchImpl });
    expect(state).toEqual({ kind: "ready", displayName: "小明" });
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://api.test/auth/liff",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ idToken: "id-token" }),
      }),
    );
  });

  it("maps 403 to consent_required", async () => {
    const fetchImpl = vi.fn(() => json(403, { error: "consent_required" }));
    const state = await login({ ...base, liff: fakeLiff(), fetchImpl });
    expect(state).toEqual({ kind: "consent_required" });
  });

  it("maps network failure to error", async () => {
    const fetchImpl = vi.fn(() => Promise.reject(new TypeError("offline")));
    const state = await login({ ...base, liff: fakeLiff(), fetchImpl });
    expect(state).toEqual({ kind: "error" });
  });

  it("maps 401 and null id token to error", async () => {
    const f401 = vi.fn(() => json(401, { error: "unauthorized" }));
    expect(await login({ ...base, liff: fakeLiff(), fetchImpl: f401 })).toEqual(
      {
        kind: "error",
      },
    );
    const liff = fakeLiff({ getIDToken: vi.fn().mockReturnValue(null) });
    expect(await login({ ...base, liff, fetchImpl: vi.fn() })).toEqual({
      kind: "error",
    });
  });

  it("maps missing config to error without calling liff", async () => {
    const liff = fakeLiff();
    expect(await login({ liff, liffId: undefined, apiUrl: "x" })).toEqual({
      kind: "error",
    });
    expect(await login({ liff, liffId: "x", apiUrl: undefined })).toEqual({
      kind: "error",
    });
    expect(liff.init).not.toHaveBeenCalled();
  });
});

describe("acceptConsent", () => {
  it("posts the current version with the id token and returns ready", async () => {
    const fetchImpl = vi.fn(() =>
      json(200, { accessToken: "a", expiresIn: 3600, displayName: "小明" }),
    );
    const res = await acceptConsent({
      liff: fakeLiff(),
      apiUrl: "https://api.test",
      fetchImpl,
    });
    expect(res).toEqual({ kind: "ready", displayName: "小明" });
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://api.test/auth/liff/consent",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          idToken: "id-token",
          version: CONSENT_VERSION,
        }),
      }),
    );
  });

  it("maps 409 to stale", async () => {
    const fetchImpl = vi.fn(() => json(409, { error: "conflict" }));
    expect(
      await acceptConsent({ liff: fakeLiff(), apiUrl: "x", fetchImpl }),
    ).toEqual({ kind: "stale" });
  });

  it("maps other failures to failed", async () => {
    const f500 = vi.fn(() => json(500, { error: "internal" }));
    expect(
      await acceptConsent({ liff: fakeLiff(), apiUrl: "x", fetchImpl: f500 }),
    ).toEqual({ kind: "failed" });
    const offline = vi.fn(() => Promise.reject(new TypeError("offline")));
    expect(
      await acceptConsent({
        liff: fakeLiff(),
        apiUrl: "x",
        fetchImpl: offline,
      }),
    ).toEqual({ kind: "failed" });
    const noToken = fakeLiff({ getIDToken: vi.fn().mockReturnValue(null) });
    expect(
      await acceptConsent({ liff: noToken, apiUrl: "x", fetchImpl: f500 }),
    ).toEqual({ kind: "failed" });
  });
});
