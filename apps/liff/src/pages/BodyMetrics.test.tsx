import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BodyMetricsResponse } from "@gac/shared";
import { configureApi } from "../api";
import { BodyMetrics } from "./BodyMetrics";

const DATA: BodyMetricsResponse = {
  from: "2026-09-20",
  to: "2026-10-19",
  points: [
    { date: "2026-09-21", weightKg: 73.6, bodyFatPct: 20.1, waistCm: null },
    { date: "2026-10-19", weightKg: 72.4, bodyFatPct: 19.7, waistCm: 80 },
  ],
};
const EMPTY: BodyMetricsResponse = {
  from: "2026-09-20",
  to: "2026-10-19",
  points: [],
};

type Call = { method: string; path: string; body: unknown };

describe("BodyMetrics", () => {
  let calls: Call[];
  let current: BodyMetricsResponse;
  const onFatal = vi.fn();

  beforeEach(() => {
    calls = [];
    current = DATA;
    onFatal.mockClear();
    configureApi({
      apiUrl: "https://api.test",
      fetchImpl: (async (url: string, init?: RequestInit) => {
        if (url.endsWith("/profile"))
          return Response.json({ profile: { goal: "cut" } });
        calls.push({
          method: init?.method ?? "GET",
          path: url.replace("https://api.test", ""),
          body: init?.body ? JSON.parse(String(init.body)) : undefined,
        });
        return new Response(JSON.stringify(current));
      }) as unknown as typeof fetch,
      relogin: async () => ({ kind: "error" }),
    });
  });

  it("default range is 30 days and calls GET days=30", async () => {
    render(<BodyMetrics onFatal={onFatal} />);
    expect(
      await screen.findByText("72.4", { selector: ".metric-value" }),
    ).toBeInTheDocument();
    expect(calls).toEqual([
      { method: "GET", path: "/body-metrics?days=30", body: undefined },
    ]);
    expect(screen.getByRole("button", { name: "30 天" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByText("30 天內 −1.2 kg")).toBeInTheDocument();
    expect(await screen.findByText(/減脂｜體重下降/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "上一筆" }));
    expect(screen.getByRole("status")).toHaveTextContent(
      "2026-09-21 · 73.6 kg",
    );
    fireEvent.click(screen.getByRole("button", { name: "下一筆" }));
    expect(screen.getByRole("status")).toHaveTextContent(
      "2026-10-19 · 72.4 kg",
    );
    expect(screen.getByText("9/21")).toBeInTheDocument();
    expect(screen.getByText("10/19")).toBeInTheDocument();
  });

  it("switching to 7 calls days=7", async () => {
    render(<BodyMetrics onFatal={onFatal} />);
    await screen.findByText("72.4", { selector: ".metric-value" });
    fireEvent.click(screen.getByRole("button", { name: "7 天" }));
    await waitFor(() =>
      expect(calls.at(-1)?.path).toBe("/body-metrics?days=7"),
    );
  });

  it("empty state text", async () => {
    current = EMPTY;
    render(<BodyMetrics onFatal={onFatal} />);
    expect(
      await screen.findByText(
        "還沒有紀錄。在聊天室輸入「體重 72.5」就能開始記錄。",
      ),
    ).toBeInTheDocument();
  });

  it("selected metric without data explains how to record it", async () => {
    current = {
      ...DATA,
      points: DATA.points.map((p) => ({
        ...p,
        bodyFatPct: null,
        waistCm: null,
      })),
    };
    const { container } = render(<BodyMetrics onFatal={onFatal} />);
    await screen.findByText("72.4", { selector: ".metric-value" });
    fireEvent.click(screen.getByRole("button", { name: /體脂/ }));
    expect(
      screen.getByText(
        "這段期間還沒有體脂紀錄。可以在聊天室輸入「體脂 18.6」或按下方「記錄今天的數據」。",
      ),
    ).toBeInTheDocument();
    expect(container.querySelector("svg.chart")).toBeNull();
    expect(screen.queryByText(/— %/)).not.toBeInTheDocument();
  });

  it("record today validates range and sends PUT with only filled fields", async () => {
    render(<BodyMetrics onFatal={onFatal} />);
    await screen.findByText("72.4", { selector: ".metric-value" });
    fireEvent.click(screen.getByRole("button", { name: "記錄今天的數據" }));
    const save = screen.getByRole("button", { name: "儲存" });
    expect(save).toBeDisabled();

    const weight = screen.getByLabelText("體重（kg）");
    expect(weight).toHaveAttribute("inputmode", "decimal");
    fireEvent.change(weight, { target: { value: "5" } });
    expect(screen.getByText("請輸入 30–300 之間的數字")).toBeInTheDocument();
    expect(save).toBeDisabled();

    fireEvent.change(weight, { target: { value: "71.84" } });
    expect(screen.queryByText("請輸入 30–300 之間的數字")).toBeNull();
    current = {
      ...DATA,
      points: [
        { date: "2026-10-19", weightKg: 71.8, bodyFatPct: null, waistCm: null },
      ],
    };
    fireEvent.click(save);

    await waitFor(() =>
      expect(calls.at(-1)).toEqual({
        method: "PUT",
        path: "/body-metrics/today",
        body: { weightKg: 71.8 },
      }),
    );
    expect(
      await screen.findByText("71.8", { selector: ".metric-value" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "儲存" })).toBeNull();
    expect(calls.filter((c) => c.method === "GET")).toHaveLength(1);
  });

  it("links back to the records page", async () => {
    render(<BodyMetrics onFatal={onFatal} />);
    await screen.findByText("72.4", { selector: ".metric-value" });
    expect(screen.getByRole("link", { name: "我的紀錄" })).toHaveAttribute(
      "href",
      "/records",
    );
  });

  it("tapping body fat card switches chart label", async () => {
    render(<BodyMetrics onFatal={onFatal} />);
    await screen.findByText("72.4", { selector: ".metric-value" });
    expect(screen.getByRole("img", { name: /^體重/ })).toBeInTheDocument();
    const tile = screen.getByRole("button", { name: /體脂/ });
    expect(tile).toHaveTextContent("−0.4");
    fireEvent.click(tile);
    expect(
      screen.getByRole("img", { name: /^體脂 30 天趨勢/ }),
    ).toBeInTheDocument();
    expect(tile).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "回到體重" }));
    expect(screen.getByRole("img", { name: /^體重/ })).toBeInTheDocument();
  });
});
