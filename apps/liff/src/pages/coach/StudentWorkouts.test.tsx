import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Exercise, WorkoutHistoryEntry } from "@gac/shared";
import { ApiHttpError } from "../../api";
import { getStudentPrograms, getStudentWorkouts } from "../../coachApi";
import { addCoachRecordComment, getCoachRecordThread } from "../../commentApi";
import { StudentWorkouts } from "./StudentWorkouts";

vi.mock("../../coachApi", () => ({
  getStudentWorkouts: vi.fn(),
  getStudentPrograms: vi.fn(),
}));
vi.mock("../../commentApi", () => ({
  getCoachRecordThread: vi.fn(),
  addCoachRecordComment: vi.fn(),
  deleteCoachComment: vi.fn(),
}));

const ENTRY: WorkoutHistoryEntry = {
  id: "w1",
  date: "2026-11-30",
  endedAt: "2026-11-30T10:00:00.000Z",
  templateName: "推日",
  items: [
    {
      exercise: { id: "e1", nameZh: "臥推", kind: "strength" } as Exercise,
      sets: [{ setIndex: 1, weightKg: 60, reps: 8, completedAt: "x" }],
    },
  ],
};

describe("StudentWorkouts comments", () => {
  const report = vi.fn();

  beforeEach(() => {
    for (const fn of [
      getStudentWorkouts,
      getStudentPrograms,
      getCoachRecordThread,
      addCoachRecordComment,
      report,
    ])
      vi.mocked(fn).mockReset();
    vi.mocked(getStudentWorkouts).mockResolvedValue({
      entries: [ENTRY, { ...ENTRY, id: "w0", date: "2026-11-28" }],
      nextBefore: null,
      comments: { w1: { count: 1, unread: 1 } },
    });
    vi.mocked(getCoachRecordThread).mockResolvedValue({
      comments: [],
      canReply: true,
    });
  });

  const renderWorkouts = () =>
    render(
      <StudentWorkouts studentId="u1" studentName="林小美" report={report} />,
    );

  it("shows the comment count and an unread marker on a session", async () => {
    renderWorkouts();
    const toggle = await screen.findByRole("button", {
      name: "留言 1，1 則新留言",
    });
    expect(toggle.querySelector(".comment-dot")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(screen.getByRole("button", { name: "留言" })).toBeInTheDocument();
  });

  it("opens the session's thread", async () => {
    renderWorkouts();
    fireEvent.click(
      await screen.findByRole("button", { name: "留言 1，1 則新留言" }),
    );
    expect(getCoachRecordThread).toHaveBeenCalledWith("u1", "session", "w1");
    expect(
      await screen.findByRole("log", { name: "11/30・推日的留言" }),
    ).toBeInTheDocument();
    expect(await screen.findByText("還沒有留言。")).toBeInTheDocument();
  });

  it("reports a 404 on send to the detail page when the link is gone", async () => {
    const gone = new ApiHttpError(404, "not_found");
    vi.mocked(addCoachRecordComment).mockRejectedValue(gone);
    vi.mocked(getStudentPrograms).mockRejectedValue(
      new ApiHttpError(404, "not_found"),
    );
    renderWorkouts();
    fireEvent.click(
      await screen.findByRole("button", { name: "留言 1，1 則新留言" }),
    );
    fireEvent.change(
      await screen.findByRole("textbox", { name: "回覆這次訓練" }),
      { target: { value: "很穩" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "送出" }));
    await waitFor(() =>
      expect(report).toHaveBeenCalledWith(gone, expect.any(Function)),
    );
    expect(addCoachRecordComment).toHaveBeenCalledWith(
      "u1",
      "session",
      "w1",
      "很穩",
    );
  });
});
