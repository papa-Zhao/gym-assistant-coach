import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CoachStudentMealsDay } from "@gac/shared";
import { ApiHttpError } from "../../api";
import { getStudentMeals, getStudentPrograms } from "../../coachApi";
import { addCoachRecordComment, getCoachRecordThread } from "../../commentApi";
import { meal } from "../meal/testData";
import { StudentMeals } from "./StudentMeals";

vi.mock("../../coachApi", () => ({
  getStudentMeals: vi.fn(),
  getStudentPrograms: vi.fn(),
}));
vi.mock("../../commentApi", () => ({
  getCoachRecordThread: vi.fn(),
  addCoachRecordComment: vi.fn(),
  deleteCoachComment: vi.fn(),
}));

const DAY: CoachStudentMealsDay = {
  date: "2026-12-01",
  meals: [
    { ...meal({ id: "m1", eatenOn: "2026-12-01" }), photoUrl: null },
    {
      ...meal({ id: "m2", eatenOn: "2026-12-01", mealType: "dinner" }),
      photoUrl: null,
    },
  ],
  consumed: { kcal: 468, proteinG: 9.8, carbG: 101.6, fatG: 1 },
  comments: { m1: { count: 5, unread: 2 } },
};

describe("StudentMeals comments", () => {
  const report = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-01T04:00:00Z"));
    for (const fn of [
      getStudentMeals,
      getStudentPrograms,
      getCoachRecordThread,
      addCoachRecordComment,
      report,
    ])
      vi.mocked(fn).mockReset();
    vi.mocked(getStudentMeals).mockResolvedValue(DAY);
    vi.mocked(getCoachRecordThread).mockResolvedValue({
      comments: [],
      canReply: true,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const renderMeals = () =>
    render(
      <StudentMeals
        studentId="u1"
        studentName="林小美"
        targets={null}
        report={report}
      />,
    );

  it("shows the comment count and an unread marker on a meal", async () => {
    renderMeals();
    const toggle = await screen.findByRole("button", {
      name: "留言 5，2 則新留言",
    });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle.querySelector(".comment-dot")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    // A meal without comments has a plain toggle.
    expect(screen.getByRole("button", { name: "留言" })).toBeInTheDocument();
  });

  it("opens the meal's thread", async () => {
    vi.mocked(getCoachRecordThread).mockResolvedValue({
      comments: [
        {
          id: "c1",
          author: "student",
          coachName: "王教練",
          body: "晚餐可以補青菜嗎？",
          createdAt: "2026-12-01T05:05:00.000Z",
          mine: false,
        },
      ],
      canReply: true,
    });
    renderMeals();
    fireEvent.click(
      await screen.findByRole("button", { name: "留言 5，2 則新留言" }),
    );
    expect(getCoachRecordThread).toHaveBeenCalledWith("u1", "meal", "m1");
    const log = await screen.findByRole("log", { name: "午餐的留言" });
    expect(log).toHaveTextContent("林小美");
    expect(log).toHaveTextContent("晚餐可以補青菜嗎？");
    // Read on open: the count follows the thread and the unread marker goes.
    expect(
      await screen.findByRole("button", { name: "留言 1" }),
    ).toHaveAttribute("aria-expanded", "true");
  });

  it("shows the empty thread text", async () => {
    renderMeals();
    fireEvent.click(await screen.findByRole("button", { name: "留言" }));
    expect(await screen.findByText("還沒有留言。")).toBeInTheDocument();
  });

  it("keeps one card open at a time", async () => {
    renderMeals();
    fireEvent.click(
      await screen.findByRole("button", { name: "留言 5，2 則新留言" }),
    );
    await screen.findByRole("log", { name: "午餐的留言" });
    // The lunch thread loaded empty, so both toggles read 「留言」 now.
    const dinner = screen.getAllByRole("button", { name: "留言" }).at(-1);
    fireEvent.click(dinner as HTMLElement);
    expect(
      await screen.findByRole("log", { name: "晚餐的留言" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("log", { name: "午餐的留言" })).toBeNull();
    expect(getCoachRecordThread).toHaveBeenLastCalledWith("u1", "meal", "m2");
  });

  it("reports a 404 on send to the detail page when the link is gone", async () => {
    const gone = new ApiHttpError(404, "not_found");
    vi.mocked(addCoachRecordComment).mockRejectedValue(gone);
    vi.mocked(getStudentPrograms).mockRejectedValue(
      new ApiHttpError(404, "not_found"),
    );
    renderMeals();
    fireEvent.click(
      await screen.findByRole("button", { name: "留言 5，2 則新留言" }),
    );
    fireEvent.change(
      await screen.findByRole("textbox", { name: "回覆這一餐" }),
      { target: { value: "晚餐加青菜" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "送出" }));
    await waitFor(() =>
      expect(report).toHaveBeenCalledWith(gone, expect.any(Function)),
    );
    expect(addCoachRecordComment).toHaveBeenCalledWith(
      "u1",
      "meal",
      "m1",
      "晚餐加青菜",
    );
  });
  it("shows a deleted meal in place when the link is intact", async () => {
    vi.mocked(addCoachRecordComment).mockRejectedValue(
      new ApiHttpError(404, "not_found"),
    );
    vi.mocked(getStudentPrograms).mockResolvedValue({ programs: [] });
    renderMeals();
    fireEvent.click(
      await screen.findByRole("button", { name: "留言 5，2 則新留言" }),
    );
    fireEvent.change(
      await screen.findByRole("textbox", { name: "回覆這一餐" }),
      { target: { value: "晚餐加青菜" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "送出" }));
    expect(await screen.findByText("這筆紀錄已刪除。")).toBeInTheDocument();
    expect(getStudentPrograms).toHaveBeenCalledWith("u1");
    expect(report).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows a plain failure when the link check itself fails", async () => {
    vi.mocked(addCoachRecordComment).mockRejectedValue(
      new ApiHttpError(404, "not_found"),
    );
    vi.mocked(getStudentPrograms).mockRejectedValue(new Error("offline"));
    renderMeals();
    fireEvent.click(
      await screen.findByRole("button", { name: "留言 5，2 則新留言" }),
    );
    fireEvent.change(
      await screen.findByRole("textbox", { name: "回覆這一餐" }),
      { target: { value: "晚餐加青菜" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "送出" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "沒有送出，請檢查網路後再試一次。留言內容還在。",
    );
    expect(report).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: "回覆這一餐" })).toHaveValue(
      "晚餐加青菜",
    );
  });
});
