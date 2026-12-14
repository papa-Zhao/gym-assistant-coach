import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { App, recordDate } from "./App";
import { configureApi } from "./api";

const base = { onClose: vi.fn(), today: "2026-10-19" };

describe("App", () => {
  it("rejects future and impossible record dates", () => {
    expect(recordDate("?date=2026-02-30", base.today)).toBe(base.today);
    expect(recordDate("?date=2026-10-20", base.today)).toBe(base.today);
    expect(recordDate("?date=2026-10-18", base.today)).toBe("2026-10-18");
  });
  it("shows the splash while logging in", () => {
    render(<App {...base} state={{ kind: "loading" }} pathname="/profile" />);
    expect(screen.getByRole("img", { name: "對話教練" })).toBeInTheDocument();
  });

  it("renders the page for the path when ready", async () => {
    configureApi({
      apiUrl: "https://api.test",
      fetchImpl: (async (url: string) =>
        new Response(
          JSON.stringify(
            url.endsWith("/my-bookings")
              ? { upcoming: [], history: [] }
              : url.endsWith("/comments")
                ? { unread: 0 }
                : url.endsWith("/workouts/active")
                  ? null
                  : url.endsWith("/workouts/week")
                    ? { from: "", to: "", sessions: 0 }
                    : url.endsWith("/meals")
                      ? { date: "", meals: [], consumed: { kcal: 0 } }
                      : url.endsWith("/profile")
                        ? { profile: null, targets: null }
                        : { from: "", to: "", points: [] },
          ),
        )) as unknown as typeof fetch,
      relogin: async () => ({ kind: "error" }),
    });
    render(
      <App
        {...base}
        state={{ kind: "ready", displayName: "小明" }}
        pathname="/records"
      />,
    );
    expect(
      await screen.findByRole("heading", { name: "我的紀錄" }),
    ).toBeInTheDocument();
    expect(await screen.findByText("還沒有紀錄")).toBeInTheDocument();
  });

  it("renders the workout and settings pages", async () => {
    configureApi({
      apiUrl: "https://api.test",
      fetchImpl: (async (url: string) =>
        new Response(
          JSON.stringify(
            url.endsWith("/workouts/week")
              ? { sessions: 0, setsByMuscle: {}, cardioMinutes: 0 }
              : url.endsWith("/templates")
                ? []
                : null,
          ),
        )) as unknown as typeof fetch,
      relogin: async () => ({ kind: "error" }),
    });
    const { unmount } = render(
      <App
        {...base}
        state={{ kind: "ready", displayName: "小明" }}
        pathname="/workout"
      />,
    );
    expect(
      await screen.findByRole("heading", { name: "記訓練" }),
    ).toBeInTheDocument();
    unmount();
    render(
      <App
        {...base}
        state={{ kind: "ready", displayName: "小明" }}
        pathname="/settings"
      />,
    );
    expect(screen.getByRole("heading", { name: "設定" })).toBeInTheDocument();
  });

  it("shows the consent page and records consent there", () => {
    const onConsent = vi.fn().mockResolvedValue({ kind: "failed" });
    render(
      <App
        {...base}
        onConsent={onConsent}
        state={{ kind: "consent_required" }}
        pathname="/join"
        search="?code=abc"
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "我已滿 18 歲，同意並開始" }),
    );
    expect(onConsent).toHaveBeenCalledOnce();
  });

  it("shows an error with a reload button", () => {
    render(<App {...base} state={{ kind: "error" }} pathname="/profile" />);
    expect(
      screen.getByText("連線出了點問題，請稍後再試。"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "重新整理" }),
    ).toBeInTheDocument();
  });

  it("shows the rate-limited message when loading hits 429", async () => {
    configureApi({
      apiUrl: "https://api.test",
      fetchImpl: (async () =>
        new Response("{}", { status: 429 })) as unknown as typeof fetch,
      relogin: async () => ({ kind: "error" }),
    });
    render(
      <App
        {...base}
        state={{ kind: "ready", displayName: "小明" }}
        pathname="/records"
      />,
    );
    expect(
      await screen.findByText("操作太頻繁，請稍等一分鐘再試。"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("連線出了點問題，請稍後再試。"),
    ).not.toBeInTheDocument();
  });
});
