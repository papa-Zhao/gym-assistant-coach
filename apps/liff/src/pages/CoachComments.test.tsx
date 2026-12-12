import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Comment, StudentCommentsInbox } from "@gac/shared";
import { ApiHttpError, AuthExpiredError } from "../api";
import { getDataShare } from "../coachApi";
import {
  addMyNote,
  addMyRecordComment,
  deleteMyComment,
  getCommentsInbox,
  getMyNotes,
  getMyRecordThread,
} from "../commentApi";
import { CoachComments } from "./CoachComments";

vi.mock("../commentApi", () => ({
  getCommentsInbox: vi.fn(),
  getMyNotes: vi.fn(),
  addMyNote: vi.fn(),
  getMyRecordThread: vi.fn(),
  addMyRecordComment: vi.fn(),
  deleteMyComment: vi.fn(),
}));
vi.mock("../coachApi", () => ({ getDataShare: vi.fn() }));

const comment = (over: Partial<Comment>): Comment => ({
  id: "c1",
  author: "coach",
  coachName: "王教練",
  body: "先把深蹲重量固定在 60 kg。",
  createdAt: "2026-12-02T01:30:00.000Z",
  mine: false,
  ...over,
});

const binding = { coachUserId: "coach", bindingVersion: "revision" };
const INBOX: StudentCommentsInbox = {
  unread: 2,
  notesUnread: 1,
  records: [
    {
      kind: "meal",
      id: "m1",
      date: "2026-12-02",
      title: "午餐",
      count: 3,
      unread: 0,
    },
    {
      kind: "session",
      id: "s1",
      date: "2026-12-01",
      title: "腿日 A",
      count: 1,
      unread: 1,
    },
  ],
};

describe("CoachComments", () => {
  const onFatal = vi.fn();

  beforeEach(() => {
    for (const fn of [
      getCommentsInbox,
      getMyNotes,
      addMyNote,
      getMyRecordThread,
      addMyRecordComment,
      deleteMyComment,
      getDataShare,
      onFatal,
    ])
      vi.mocked(fn).mockReset();
    vi.mocked(getCommentsInbox).mockResolvedValue(INBOX);
    vi.mocked(getMyNotes).mockResolvedValue({
      groups: [
        {
          coachName: "王教練",
          current: true,
          thread: { comments: [comment({})], canReply: true, binding },
        },
        {
          coachName: "李教練",
          current: false,
          thread: {
            comments: [
              comment({ id: "old1", coachName: "李教練", body: "舊的建議" }),
              comment({ id: "old2", coachName: "李教練", body: "第二則" }),
            ],
            canReply: false,
          },
        },
      ],
    });
    vi.mocked(getMyRecordThread).mockResolvedValue({
      comments: [comment({ id: "r1", body: "加一份燙青菜就好。" })],
      canReply: true,
    });
  });

  const renderPage = () => render(<CoachComments onFatal={onFatal} />);

  it("shows the sections in order with the page title", async () => {
    renderPage();
    expect(
      await screen.findByRole("heading", { name: "教練留言" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "約課" })).toHaveAttribute(
      "href",
      "/bookings",
    );
    const labels = await screen.findAllByRole("heading", { level: 2 });
    expect(labels.map((h) => h.textContent)).toEqual([
      "整體備註・王教練",
      "紀錄上的留言",
      "以前的教練",
    ]);
  });

  it("lets the student reply to the current coach's notes", async () => {
    const added = comment({
      id: "n2",
      author: "student",
      body: "好的",
      mine: true,
    });
    vi.mocked(addMyNote).mockResolvedValue(added);
    renderPage();
    const log = await screen.findByRole("log", { name: "和王教練的整體備註" });
    expect(within(log).getByText("先把深蹲重量固定在 60 kg。")).toBeVisible();
    // The unread line comes from the inbox's notesUnread.
    expect(within(log).getByText("以下是新留言")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("寫給王教練"), {
      target: { value: "好的" },
    });
    fireEvent.click(screen.getByRole("button", { name: "送出" }));
    await waitFor(() =>
      expect(addMyNote).toHaveBeenCalledWith("好的", binding),
    );
    expect(await within(log).findByText("好的")).toBeVisible();
  });

  it("lists a former coach collapsed and read-only", async () => {
    renderPage();
    const row = await screen.findByRole("button", {
      name: /整體備註・李教練/,
    });
    expect(row).toHaveTextContent("2 則・只能閱讀");
    expect(row).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("舊的建議")).toBeNull();
    fireEvent.click(row);
    expect(row).toHaveAttribute("aria-expanded", "true");
    const log = await screen.findByRole("log", { name: "和李教練的整體備註" });
    expect(within(log).getByText("舊的建議")).toBeVisible();
    // Only the current coach's thread has a composer.
    expect(screen.getAllByRole("textbox")).toHaveLength(1);
  });

  it("lists the record threads in API order with counts and unread", async () => {
    renderPage();
    const meal = await screen.findByRole("button", { name: /12\/2・午餐/ });
    const session = screen.getByRole("button", { name: /12\/1・腿日 A/ });
    expect(meal.compareDocumentPosition(session)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(meal).toHaveTextContent("3 則留言");
    expect(meal).not.toHaveAccessibleName(/新留言/);
    expect(session).toHaveAccessibleName(/，1 則新留言$/);
    expect(session.querySelector(".comment-count-badge")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
  });

  it("opens a record thread in place and clears its unread", async () => {
    renderPage();
    const session = await screen.findByRole("button", {
      name: /12\/1・腿日 A/,
    });
    fireEvent.click(session);
    expect(session).toHaveAttribute("aria-expanded", "true");
    expect(getMyRecordThread).toHaveBeenCalledWith("session", "s1");
    const log = await screen.findByRole("log", {
      name: "12/1・腿日 A的留言",
    });
    expect(within(log).getByText("加一份燙青菜就好。")).toBeVisible();
    expect(screen.getByLabelText("回覆這次訓練")).toBeInTheDocument();
    await waitFor(() => expect(session).not.toHaveAccessibleName(/新留言/));
    expect(session.querySelector(".comment-count-badge")).toBeNull();
  });

  it("has no new-comment line when a read row is opened again", async () => {
    renderPage();
    const session = await screen.findByRole("button", {
      name: /12\/1・腿日 A/,
    });
    fireEvent.click(session);
    const log = await screen.findByRole("log", { name: "12/1・腿日 A的留言" });
    expect(within(log).getByText("以下是新留言")).toBeInTheDocument();
    fireEvent.click(session);
    expect(session).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(session);
    const again = await screen.findByRole("log", {
      name: "12/1・腿日 A的留言",
    });
    expect(within(again).getByText("加一份燙青菜就好。")).toBeVisible();
    expect(within(again).queryByText("以下是新留言")).toBeNull();
  });

  it("goes fatal when the closed reason finds the session expired", async () => {
    vi.mocked(getMyRecordThread).mockResolvedValue({
      comments: [comment({})],
      canReply: false,
    });
    vi.mocked(getDataShare).mockRejectedValue(new AuthExpiredError());
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /12\/2・午餐/ }));
    await waitFor(() => expect(onFatal).toHaveBeenCalled());
  });

  it("explains a closed record thread when sharing is off", async () => {
    vi.mocked(getMyRecordThread).mockResolvedValue({
      comments: [comment({})],
      canReply: false,
    });
    vi.mocked(getDataShare).mockResolvedValue({
      coach: { name: "王教練", binding },
      granted: false,
      grantedAt: null,
    });
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /12\/2・午餐/ }));
    expect(
      await screen.findByText(
        "分享已關閉，教練看不到新留言。重新開啟分享就能回覆。",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "前往設定" })).toHaveAttribute(
      "href",
      "/settings",
    );
  });

  it("explains a closed record thread after unlinking, without a link", async () => {
    vi.mocked(getMyRecordThread).mockResolvedValue({
      comments: [comment({})],
      canReply: false,
    });
    vi.mocked(getDataShare).mockResolvedValue({
      coach: null,
      granted: false,
      grantedAt: null,
    });
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /12\/2・午餐/ }));
    expect(
      await screen.findByText(
        "已解除綁定，無法回覆。你仍然可以閱讀和刪除自己的留言。",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "前往設定" })).toBeNull();
  });

  it("hides the notes section without a current coach", async () => {
    vi.mocked(getCommentsInbox).mockResolvedValue({
      unread: 0,
      notesUnread: 0,
      records: [],
    });
    vi.mocked(getMyNotes).mockResolvedValue({ groups: [] });
    renderPage();
    expect(await screen.findByText("教練還沒有留言。")).toBeInTheDocument();
    const labels = screen.getAllByRole("heading", { level: 2 });
    expect(labels.map((h) => h.textContent)).toEqual(["紀錄上的留言"]);
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("offers a retry when loading fails", async () => {
    vi.mocked(getCommentsInbox).mockRejectedValueOnce(new Error("offline"));
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "載入失敗，請稍後再試。",
    );
    fireEvent.click(screen.getByRole("button", { name: "重新載入" }));
    expect(
      await screen.findByRole("log", { name: "和王教練的整體備註" }),
    ).toBeInTheDocument();
  });

  it("goes fatal when the session expired", async () => {
    vi.mocked(getCommentsInbox).mockRejectedValue(new AuthExpiredError());
    renderPage();
    await waitFor(() => expect(onFatal).toHaveBeenCalled());
  });
  const openMealThread = async () => {
    fireEvent.click(await screen.findByRole("button", { name: /12\/2・午餐/ }));
    const box = await screen.findByLabelText("回覆這一餐");
    fireEvent.change(box, { target: { value: "要加青菜嗎？" } });
    const form = box.closest("form") as HTMLFormElement;
    fireEvent.click(within(form).getByRole("button", { name: "送出" }));
  };

  it("closes a record thread when a send finds sharing off", async () => {
    vi.mocked(addMyRecordComment).mockRejectedValue(
      new ApiHttpError(403, "not_allowed"),
    );
    vi.mocked(getMyRecordThread)
      .mockResolvedValueOnce({ comments: [comment({})], canReply: true })
      .mockResolvedValueOnce({ comments: [comment({})], canReply: false });
    vi.mocked(getDataShare).mockResolvedValue({
      coach: { name: "王教練", binding },
      granted: false,
      grantedAt: null,
    });
    renderPage();
    await openMealThread();
    expect(
      await screen.findByText(
        "分享已關閉，教練看不到新留言。重新開啟分享就能回覆。",
      ),
    ).toBeInTheDocument();
    expect(getMyRecordThread).toHaveBeenCalledTimes(2);
    expect(screen.queryByLabelText("回覆這一餐")).toBeNull();
    expect(screen.queryByText(/沒有送出/)).toBeNull();
  });

  it("says the record was deleted when a send finds it gone", async () => {
    vi.mocked(addMyRecordComment).mockRejectedValue(
      new ApiHttpError(404, "not_found"),
    );
    renderPage();
    await openMealThread();
    expect(await screen.findByText("這筆紀錄已刪除。")).toBeInTheDocument();
    expect(screen.queryByLabelText("回覆這一餐")).toBeNull();
    expect(screen.queryByText(/沒有送出/)).toBeNull();
  });

  it("says the record was deleted when its thread no longer opens", async () => {
    vi.mocked(getMyRecordThread).mockRejectedValue(
      new ApiHttpError(404, "not_found"),
    );
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /12\/2・午餐/ }));
    expect(await screen.findByText("這筆紀錄已刪除。")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "重試" })).toBeNull();
  });

  it("closes the notes when a send finds the coach unlinked", async () => {
    vi.mocked(addMyNote).mockRejectedValue(
      new ApiHttpError(403, "not_allowed"),
    );
    renderPage();
    const log = await screen.findByRole("log", { name: "和王教練的整體備註" });
    vi.mocked(getMyNotes).mockResolvedValue({
      groups: [
        {
          coachName: "王教練",
          current: false,
          thread: { comments: [comment({})], canReply: false },
        },
      ],
    });
    fireEvent.change(screen.getByLabelText("寫給王教練"), {
      target: { value: "好的" },
    });
    fireEvent.click(screen.getByRole("button", { name: "送出" }));
    expect(
      await screen.findByText(
        "已解除綁定，無法回覆。你仍然可以閱讀和刪除自己的留言。",
      ),
    ).toBeInTheDocument();
    expect(getMyNotes).toHaveBeenCalledTimes(2);
    expect(within(log).getByText("先把深蹲重量固定在 60 kg。")).toBeVisible();
    expect(screen.queryByLabelText("寫給王教練")).toBeNull();
    expect(screen.queryByText(/沒有送出/)).toBeNull();
  });

  it("drops the student's comment already deleted elsewhere", async () => {
    vi.mocked(getMyRecordThread).mockResolvedValue({
      comments: [
        comment({ id: "r9", author: "student", body: "我的留言", mine: true }),
      ],
      canReply: true,
    });
    vi.mocked(deleteMyComment).mockRejectedValue(
      new ApiHttpError(404, "not_found"),
    );
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: /12\/2・午餐/ }));
    const log = await screen.findByRole("log", { name: "12/2・午餐的留言" });
    fireEvent.click(within(log).getByRole("button", { name: "刪除" }));
    fireEvent.click(
      within(screen.getByRole("group", { name: "確認刪除" })).getByRole(
        "button",
        { name: "刪除" },
      ),
    );
    await waitFor(() => expect(screen.queryByText("我的留言")).toBeNull());
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
