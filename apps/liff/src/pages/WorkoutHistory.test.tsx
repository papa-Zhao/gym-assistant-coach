import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  Exercise,
  WorkoutHistoryEntry,
  WorkoutHistoryPage,
} from "@gac/shared";
import { AuthExpiredError, configureApi } from "../api";
import { WorkoutHistory } from "./WorkoutHistory";

const EX = (id: string, nameZh: string, kind: string) =>
  ({ id, nameZh, kind }) as unknown as Exercise;

const STRENGTH: WorkoutHistoryEntry = {
  id: "w1",
  date: "2026-10-05",
  endedAt: "2026-10-05T10:00:00.000Z",
  templateName: "推日",
  items: [
    {
      exercise: EX("e1", "臥推", "strength"),
      sets: [
        { setIndex: 1, weightKg: 60, reps: 8, completedAt: "x" },
        { setIndex: 2, weightKg: 60, reps: 8, restSec: 90, completedAt: "x" },
      ],
    },
  ],
};

const CARDIO: WorkoutHistoryEntry = {
  id: "w2",
  date: "2026-10-04",
  endedAt: "2026-10-04T10:00:00.000Z",
  templateName: null,
  items: [
    {
      exercise: EX("e2", "跑步機", "cardio"),
      cardio: [{ entryIndex: 1, durationMin: 20, distanceKm: 3 }],
    },
  ],
};

describe("WorkoutHistory", () => {
  const paths: string[] = [];
  let pages: (WorkoutHistoryPage | Error)[];

  beforeEach(() => {
    paths.length = 0;
    pages = [];
    configureApi({
      apiUrl: "https://api.test",
      fetchImpl: (async (url: string) => {
        paths.push(url.replace("https://api.test", ""));
        const next = pages.shift();
        if (next instanceof Error) throw next;
        return new Response(JSON.stringify(next));
      }) as unknown as typeof fetch,
      relogin: async () => ({ kind: "error" }),
    });
  });

  it("shows each set with rest", async () => {
    pages = [{ entries: [STRENGTH], nextBefore: null, comments: {} }];
    render(<WorkoutHistory onFatal={vi.fn()} />);
    expect(await screen.findByText("10/5・推日")).toBeInTheDocument();
    expect(screen.getByText("臥推")).toBeInTheDocument();
    expect(screen.getByText(/^第 1 組\s+60 kg × 8$/)).toBeInTheDocument();
    expect(screen.getByText(/60 kg × 8・休息 1:30/)).toBeInTheDocument();
  });

  it("links back to the records page", async () => {
    pages = [{ entries: [STRENGTH], nextBefore: null, comments: {} }];
    render(<WorkoutHistory onFatal={vi.fn()} />);
    expect(screen.getByRole("link", { name: "我的紀錄" })).toHaveAttribute(
      "href",
      "/records",
    );
  });

  it("cardio entry shows minutes", async () => {
    pages = [{ entries: [CARDIO], nextBefore: null, comments: {} }];
    render(<WorkoutHistory onFatal={vi.fn()} />);
    expect(await screen.findByText("10/4・訓練")).toBeInTheDocument();
    expect(screen.getByText("20 分鐘・3 km")).toBeInTheDocument();
  });

  it("load more fetches with before and appends", async () => {
    pages = [
      {
        entries: [STRENGTH],
        nextBefore: "2026-10-05T10:00:00.000Z",
        comments: {},
      },
      { entries: [CARDIO], nextBefore: null, comments: {} },
    ];
    render(<WorkoutHistory onFatal={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "載入更多" }));
    expect(await screen.findByText("10/4・訓練")).toBeInTheDocument();
    expect(screen.getByText("10/5・推日")).toBeInTheDocument();
    expect(paths[1]).toContain("before=");
    expect(screen.queryByRole("button", { name: "載入更多" })).toBeNull();
  });

  it("load more failure shows inline error", async () => {
    pages = [
      {
        entries: [STRENGTH],
        nextBefore: "2026-10-05T10:00:00.000Z",
        comments: {},
      },
      new Error("boom"),
    ];
    const onFatal = vi.fn();
    render(<WorkoutHistory onFatal={onFatal} />);
    fireEvent.click(await screen.findByRole("button", { name: "載入更多" }));
    expect(
      await screen.findByText("載入失敗，請再試一次。"),
    ).toBeInTheDocument();
    expect(onFatal).not.toHaveBeenCalled();
  });

  it("load more auth expiry calls onFatal", async () => {
    pages = [
      {
        entries: [STRENGTH],
        nextBefore: "2026-10-05T10:00:00.000Z",
        comments: {},
      },
      new AuthExpiredError(),
    ];
    const onFatal = vi.fn();
    render(<WorkoutHistory onFatal={onFatal} />);
    fireEvent.click(await screen.findByRole("button", { name: "載入更多" }));
    await waitFor(() => expect(onFatal).toHaveBeenCalled());
    expect(screen.queryByText("載入失敗，請再試一次。")).toBeNull();
  });

  it("empty state", async () => {
    pages = [{ entries: [], nextBefore: null, comments: {} }];
    render(<WorkoutHistory onFatal={vi.fn()} />);
    expect(await screen.findByText("還沒有完成的訓練")).toBeInTheDocument();
  });

  it("auth failure calls onFatal", async () => {
    pages = [new AuthExpiredError()];
    const onFatal = vi.fn();
    render(<WorkoutHistory onFatal={onFatal} />);
    await waitFor(() => expect(onFatal).toHaveBeenCalled());
  });

  describe("comments", () => {
    it("shows the count and unread marker, and opens the thread", async () => {
      pages = [
        {
          entries: [STRENGTH, CARDIO],
          nextBefore: null,
          comments: { w1: { count: 1, unread: 1 } },
        },
        {
          comments: [
            {
              id: "c1",
              author: "coach",
              coachName: "王教練",
              body: "這次深蹲很穩。",
              createdAt: "2026-10-05T12:00:00.000Z",
              mine: false,
            },
          ],
          canReply: true,
        } as unknown as WorkoutHistoryPage,
      ];
      render(<WorkoutHistory onFatal={vi.fn()} />);
      const toggle = await screen.findByRole("button", {
        name: "留言 1，1 則新留言",
      });
      expect(toggle.querySelector(".comment-dot")).toHaveAttribute(
        "aria-hidden",
        "true",
      );
      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute("aria-expanded", "true");
      const log = await screen.findByRole("log", { name: "10/5・推日的留言" });
      expect(log).toHaveTextContent("這次深蹲很穩。");
      expect(paths[1]).toBe("/comments/sessions/w1");
      expect(screen.getByLabelText("回覆這次訓練")).toBeInTheDocument();
      await waitFor(() => expect(toggle).toHaveAccessibleName("留言 1"));
    });

    it("offers 留言 on a session without comments", async () => {
      pages = [
        { entries: [CARDIO], nextBefore: null, comments: {} },
        { comments: [], canReply: true } as unknown as WorkoutHistoryPage,
      ];
      render(<WorkoutHistory onFatal={vi.fn()} />);
      fireEvent.click(await screen.findByRole("button", { name: "留言" }));
      expect(await screen.findByText("教練還沒有留言。")).toBeInTheDocument();
      expect(paths[1]).toBe("/comments/sessions/w2");
    });

    it("keeps the summaries of earlier pages after load more", async () => {
      pages = [
        {
          entries: [STRENGTH],
          nextBefore: "2026-10-05T10:00:00.000Z",
          comments: { w1: { count: 2, unread: 0 } },
        },
        {
          entries: [CARDIO],
          nextBefore: null,
          comments: { w2: { count: 1, unread: 0 } },
        },
      ];
      render(<WorkoutHistory onFatal={vi.fn()} />);
      fireEvent.click(await screen.findByRole("button", { name: "載入更多" }));
      expect(
        await screen.findByRole("button", { name: "留言 1" }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "留言 2" }),
      ).toBeInTheDocument();
    });
  });
});
