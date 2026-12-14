import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Comment, CommentThread as ThreadData } from "@gac/shared";
import { CommentThread, type CommentThreadProps } from "./CommentThread";

const comment = (over: Partial<Comment> = {}): Comment => ({
  id: "c1",
  author: "coach",
  coachName: "王教練",
  body: "蛋白質夠了",
  // 12:30 in Taipei.
  createdAt: "2026-12-02T04:30:00.000Z",
  mine: true,
  ...over,
});

const MINE = comment();
const THEIRS = comment({
  id: "c2",
  author: "student",
  body: "晚餐可以補青菜嗎？",
  createdAt: "2026-12-02T05:05:00.000Z",
  mine: false,
});

function setup(
  thread: ThreadData = { comments: [MINE, THEIRS], canReply: true },
  over: Partial<CommentThreadProps> = {},
) {
  const props: CommentThreadProps = {
    load: vi.fn(async () => thread),
    send: vi.fn(),
    remove: vi.fn(async () => undefined),
    report: vi.fn(() => false),
    label: "午餐的留言",
    composerLabel: "回覆這一餐",
    theirName: "林小美",
    otherParty: "學員",
    empty: "還沒有留言。",
    ...over,
  };
  render(<CommentThread {...props} />);
  return props;
}

const box = () => screen.getByRole("textbox", { name: "回覆這一餐" });
const type = (text: string) =>
  fireEvent.change(box(), { target: { value: text } });

describe("CommentThread", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete (Element.prototype as Partial<Element>).scrollIntoView;
  });

  it("lists the comments with a day marker, times and the other author", async () => {
    setup({
      comments: [
        comment({ id: "c0", createdAt: "2026-11-28T13:40:00.000Z" }),
        MINE,
        THEIRS,
      ],
      canReply: true,
    });
    const log = await screen.findByRole("log", { name: "午餐的留言" });
    expect(within(log).getByText("11/28")).toBeInTheDocument();
    expect(within(log).getByText("21:40")).toBeInTheDocument();
    expect(within(log).getByText("12/2")).toBeInTheDocument();
    expect(within(log).getByText("12:30")).toBeInTheDocument();
    expect(within(log).getByText("13:05")).toBeInTheDocument();
    expect(within(log).getByText("林小美")).toBeInTheDocument();
    expect(within(log).getByText("晚餐可以補青菜嗎？")).toBeInTheDocument();
    // Only the viewer's own comments can be deleted.
    expect(within(log).getAllByRole("button", { name: "刪除" })).toHaveLength(
      2,
    );
  });

  it("deletes the viewer's own comment after confirming in place", async () => {
    const props = setup();
    await screen.findByText("蛋白質夠了");
    fireEvent.click(screen.getByRole("button", { name: "刪除" }));
    const group = screen.getByRole("group", { name: "確認刪除" });
    expect(
      within(group).getByText("刪除這則留言？刪除後學員也看不到。"),
    ).toBeInTheDocument();
    expect(props.remove).not.toHaveBeenCalled();
    fireEvent.click(within(group).getByRole("button", { name: "刪除" }));
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("已刪除"),
    );
    expect(props.remove).toHaveBeenCalledWith("c1");
    expect(screen.queryByText("蛋白質夠了")).toBeNull();
  });

  it("keeps the comment when the delete is cancelled", async () => {
    const props = setup();
    await screen.findByText("蛋白質夠了");
    fireEvent.click(screen.getByRole("button", { name: "刪除" }));
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(props.remove).not.toHaveBeenCalled();
    expect(screen.getByText("蛋白質夠了")).toBeInTheDocument();
  });

  it("adds a sent comment at the end and clears the box", async () => {
    let resolve: (c: Comment) => void = () => undefined;
    const send = vi.fn(
      () =>
        new Promise<Comment>((r) => {
          resolve = r;
        }),
    );
    setup(undefined, { send });
    await screen.findByText("蛋白質夠了");
    type("  晚餐加一份燙青菜  ");
    fireEvent.click(screen.getByRole("button", { name: "送出" }));
    expect(send).toHaveBeenCalledWith("晚餐加一份燙青菜");
    // While sending: the comment shows as pending and the composer is locked.
    expect(screen.getByRole("button", { name: "送出中…" })).toBeDisabled();
    expect(box()).toBeDisabled();
    expect(
      within(screen.getByRole("log")).getByText("晚餐加一份燙青菜"),
    ).toBeInTheDocument();
    await act(async () => {
      resolve(
        comment({
          id: "c3",
          body: "晚餐加一份燙青菜",
          createdAt: "2026-12-02T05:10:00.000Z",
        }),
      );
    });
    const bodies = within(screen.getByRole("log"))
      .getAllByText(/./, { selector: ".comment-bubble" })
      .map((el) => el.textContent);
    expect(bodies.at(-1)).toBe("晚餐加一份燙青菜");
    expect(box()).toHaveValue("");
    expect(screen.getByRole("button", { name: "送出" })).toBeDisabled();
  });

  it("keeps the text and offers a retry when sending fails", async () => {
    const send = vi.fn(async () => {
      throw new Error("offline");
    });
    const props = setup(undefined, { send });
    await screen.findByText("蛋白質夠了");
    type("下週一改練上半身。");
    fireEvent.click(screen.getByRole("button", { name: "送出" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "沒有送出，請檢查網路後再試一次。留言內容還在。",
    );
    expect(props.report).toHaveBeenCalled();
    expect(box()).toHaveValue("下週一改練上半身。");
    expect(box()).toBeEnabled();
    expect(screen.getAllByText("下週一改練上半身。")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "再試一次" })).toBeEnabled();
  });

  it("shows nothing of its own when the parent handles the send error", async () => {
    const send = vi.fn(async () => {
      throw new Error("gone");
    });
    setup(undefined, { send, report: vi.fn(() => true) });
    await screen.findByText("蛋白質夠了");
    type("好");
    fireEvent.click(screen.getByRole("button", { name: "送出" }));
    await act(async () => undefined);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("cannot send a blank comment", async () => {
    setup();
    await screen.findByText("蛋白質夠了");
    expect(screen.getByRole("button", { name: "送出" })).toBeDisabled();
    type("   ");
    expect(screen.getByRole("button", { name: "送出" })).toBeDisabled();
  });

  it("shows the count past 900 characters and an error past 1000", async () => {
    const props = setup();
    await screen.findByText("蛋白質夠了");
    type("字".repeat(900));
    expect(screen.queryByText(/\/ 1,000/)).toBeNull();
    type("字".repeat(901));
    expect(screen.getByText("901 / 1,000")).toBeInTheDocument();
    expect(box()).not.toHaveAttribute("aria-invalid");
    type("字".repeat(1001));
    expect(box()).toHaveAttribute("aria-invalid", "true");
    expect(box()).toHaveAccessibleDescription(
      expect.stringContaining("留言最多 1,000 字，請刪掉 1 字。"),
    );
    expect(screen.getByText("1,001 / 1,000")).toBeInTheDocument();
    const button = screen.getByRole("button", { name: "送出" });
    expect(button).toBeDisabled();
    fireEvent.submit(button.closest("form") as HTMLFormElement);
    expect(props.send).not.toHaveBeenCalled();
  });

  it("has no composer when replying is closed and shows why", async () => {
    setup(
      { comments: [MINE], canReply: false },
      { closedReason: "已解除綁定，無法回覆。" },
    );
    expect(
      await screen.findByText("已解除綁定，無法回覆。"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).toBeNull();
    // The viewer may still delete their own comments.
    expect(screen.getByRole("button", { name: "刪除" })).toBeInTheDocument();
  });

  it("shows the empty text for a thread without comments", async () => {
    setup({ comments: [], canReply: true });
    expect(await screen.findByText("還沒有留言。")).toBeInTheDocument();
    expect(box()).toBeInTheDocument();
  });

  it("shows the latest three and the earlier ones on request", async () => {
    const many = [1, 2, 3, 4, 5].map((n) =>
      comment({
        id: `c${n}`,
        body: `第 ${n} 則`,
        createdAt: `2026-12-02T0${n}:00:00.000Z`,
      }),
    );
    setup({ comments: many, canReply: true }, { collapse: true });
    await screen.findByText("第 5 則");
    expect(screen.queryByText("第 2 則")).toBeNull();
    expect(screen.getByText("第 3 則")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "顯示較早的 2 則" }));
    expect(screen.getByText("第 1 則")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /顯示較早/ })).toBeNull();
  });

  it("shows every comment without collapse", async () => {
    const many = [1, 2, 3, 4, 5].map((n) =>
      comment({ id: `c${n}`, body: `第 ${n} 則` }),
    );
    setup({ comments: many, canReply: true });
    expect(await screen.findByText("第 1 則")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /顯示較早/ })).toBeNull();
  });

  it("marks where the unread comments start", async () => {
    const third = { ...THEIRS, id: "c3", body: "還是要減少飯量？" };
    setup({ comments: [MINE, THEIRS, third], canReply: true }, { unread: 2 });
    const divider = await screen.findByText("以下是新留言");
    const log = screen.getByRole("log");
    const order = Array.from(
      log.querySelectorAll(".comment-new-divider, .comment-bubble"),
    ).map((el) => el.textContent);
    expect(order).toEqual([
      "蛋白質夠了",
      "以下是新留言",
      "晚餐可以補青菜嗎？",
      "還是要減少飯量？",
    ]);
    expect(divider).toBeInTheDocument();
  });

  it("has no unread marker without unread comments", async () => {
    setup();
    await screen.findByText("蛋白質夠了");
    expect(screen.queryByText("以下是新留言")).toBeNull();
  });

  it("offers a retry when loading fails for an ordinary reason", async () => {
    const load = vi
      .fn()
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce({ comments: [MINE], canReply: true });
    setup(undefined, { load });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "沒有成功，請稍後再試。",
    );
    fireEvent.click(screen.getByRole("button", { name: "重試" }));
    expect(await screen.findByText("蛋白質夠了")).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("leaves a load error the parent handles to the parent", async () => {
    const report = vi.fn(() => true);
    setup(undefined, {
      load: vi.fn(async () => {
        throw new Error("gone");
      }),
      report,
    });
    await act(async () => undefined);
    expect(report).toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("puts the composer in a fixed bottom bar when asked", async () => {
    setup(undefined, { composer: "bottom" });
    await screen.findByText("蛋白質夠了");
    expect(box().closest(".bottom-bar")).not.toBeNull();
  });

  it("shows 「已刪除」 for a few seconds", async () => {
    const timeout = vi.spyOn(globalThis, "setTimeout");
    setup();
    await screen.findByText("蛋白質夠了");
    fireEvent.click(screen.getByRole("button", { name: "刪除" }));
    fireEvent.click(
      within(screen.getByRole("group", { name: "確認刪除" })).getByRole(
        "button",
        { name: "刪除" },
      ),
    );
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("已刪除"),
    );
    expect(screen.getByRole("status")).not.toHaveClass("sr-only");
    // Fire the toast's own 3 s timer instead of waiting for it.
    await waitFor(() =>
      expect(timeout.mock.calls.some(([, ms]) => ms === 3000)).toBe(true),
    );
    const [hide] = timeout.mock.calls.find(([, ms]) => ms === 3000)!;
    act(() => (hide as () => void)());
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("preserves the editor position even with unread comments", async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    setup(undefined, { unread: 1, scrollOnOpen: false });
    await screen.findByText("以下是新留言");
    expect(scroll).not.toHaveBeenCalled();
  });

  it("scrolls to the first unread comment on open", async () => {
    const scroll = vi.fn();
    // jsdom has no scrollIntoView; afterEach removes the stub.
    Element.prototype.scrollIntoView = scroll;
    setup(undefined, { unread: 1 });
    const divider = await screen.findByText("以下是新留言");
    await waitFor(() => expect(scroll).toHaveBeenCalledTimes(1));
    expect(scroll.mock.contexts[0]).toBe(divider);
  });

  it("scrolls to the newest comment on open without unread ones", async () => {
    const scroll = vi.fn();
    // jsdom has no scrollIntoView; afterEach removes the stub.
    Element.prototype.scrollIntoView = scroll;
    setup();
    const log = await screen.findByRole("log");
    await waitFor(() => expect(scroll).toHaveBeenCalledTimes(1));
    expect(scroll.mock.contexts[0]).toBe(log.lastElementChild);
  });

  it("scrolls clear of a pinned composer on open", async () => {
    const scroll = vi.fn();
    // jsdom has no scrollIntoView; afterEach removes the stub.
    Element.prototype.scrollIntoView = scroll;
    setup(undefined, { composer: "bottom" });
    await screen.findByText("蛋白質夠了");
    await waitFor(() => expect(scroll).toHaveBeenCalledTimes(1));
    const target = scroll.mock.contexts[0] as Element;
    // The theme gives this target a scroll margin the size of the bar.
    expect(target).toHaveClass("comment-end");
    expect(target.closest(".comment-thread")).toHaveClass("composer-bottom");
  });

  it("leaves an inline composer's thread without the pinned-bar margin", async () => {
    setup();
    await screen.findByText("蛋白質夠了");
    expect(screen.getByRole("log").closest(".comment-thread")).not.toHaveClass(
      "composer-bottom",
    );
  });
});

describe("CommentThread recover", () => {
  const failing = () =>
    vi.fn(async (): Promise<never> => {
      throw new Error("404");
    });

  it("shows a deleted record instead of the thread when a send finds it gone", async () => {
    const recover = vi.fn(async () => "gone" as const);
    const props = setup(undefined, { send: failing(), recover });
    await screen.findByText("蛋白質夠了");
    type("好");
    fireEvent.click(screen.getByRole("button", { name: "送出" }));
    expect(await screen.findByText("這筆紀錄已刪除。")).toBeInTheDocument();
    expect(recover).toHaveBeenCalledWith(expect.any(Error), "send");
    expect(props.report).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows a deleted record when the load finds it gone", async () => {
    const props = setup(undefined, {
      load: failing(),
      recover: vi.fn(async () => "gone" as const),
    });
    expect(await screen.findByText("這筆紀錄已刪除。")).toBeInTheDocument();
    expect(props.report).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "重試" })).toBeNull();
  });

  it("loads the thread again on reload and shows why replying closed", async () => {
    const load = vi
      .fn<() => Promise<ThreadData>>()
      .mockResolvedValueOnce({ comments: [MINE], canReply: true })
      .mockResolvedValueOnce({ comments: [MINE], canReply: false });
    const props = setup(undefined, {
      load,
      send: failing(),
      recover: vi.fn(async () => "reload" as const),
      closedReason: "分享已關閉，教練看不到新留言。",
    });
    await screen.findByText("蛋白質夠了");
    type("好");
    fireEvent.click(screen.getByRole("button", { name: "送出" }));
    expect(
      await screen.findByText("分享已關閉，教練看不到新留言。"),
    ).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(2);
    expect(props.report).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("drops a comment that was already deleted and says so", async () => {
    const props = setup(undefined, {
      remove: failing(),
      recover: vi.fn(async () => "removed" as const),
    });
    fireEvent.click(await screen.findByRole("button", { name: "刪除" }));
    fireEvent.click(
      within(screen.getByRole("group", { name: "確認刪除" })).getByRole(
        "button",
        { name: "刪除" },
      ),
    );
    await waitFor(() => expect(screen.queryByText("蛋白質夠了")).toBeNull());
    expect(screen.getByRole("status")).toHaveTextContent("已刪除");
    expect(props.report).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("leaves the error to report when recover says so", async () => {
    const props = setup(undefined, {
      send: failing(),
      recover: vi.fn(async () => "report" as const),
    });
    await screen.findByText("蛋白質夠了");
    type("好");
    fireEvent.click(screen.getByRole("button", { name: "送出" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "沒有送出，請檢查網路後再試一次。留言內容還在。",
    );
    expect(props.report).toHaveBeenCalled();
  });
});
