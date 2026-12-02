import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Exercise, Template } from "@gac/shared";
import { ApiHttpError } from "../../api";
import {
  createStudentProgram,
  deleteStudentProgram,
  getStrengthExercises,
  getStudentPrograms,
  updateStudentProgram,
} from "../../coachApi";
import { StudentPrograms } from "./StudentPrograms";

vi.mock("../../coachApi", () => ({
  getStudentPrograms: vi.fn(),
  getStrengthExercises: vi.fn(),
  createStudentProgram: vi.fn(),
  updateStudentProgram: vi.fn(),
  deleteStudentProgram: vi.fn(),
}));

const BENCH = {
  id: "e1",
  nameZh: "槓鈴臥推",
  kind: "strength",
  muscleGroup: "chest",
  equipment: "barbell",
} as Exercise;

const program = (id: string, name: string): Template => ({
  id,
  name,
  items: [{ exercise: BENCH, targetSets: 4, targetReps: 8 }],
  assignedBy: "Coach",
  createdAt: "2026-11-30T16:30:00.000Z",
});

describe("StudentPrograms", () => {
  const report = vi.fn();
  const onEditing = vi.fn();

  beforeEach(() => {
    for (const fn of [
      report,
      onEditing,
      getStudentPrograms,
      getStrengthExercises,
      createStudentProgram,
      updateStudentProgram,
      deleteStudentProgram,
    ])
      vi.mocked(fn).mockReset();
    vi.mocked(getStudentPrograms).mockResolvedValue({
      programs: [program("p1", "上肢推 A"), program("p2", "下肢 B")],
    });
    vi.mocked(getStrengthExercises).mockResolvedValue([BENCH]);
    history.replaceState({ coachStudent: "u1" }, "");
  });

  const renderList = () =>
    render(
      <StudentPrograms
        studentId="u1"
        studentName="小明"
        report={report}
        onEditing={onEditing}
      />,
    );

  it("lists the assigned programs with a count", async () => {
    renderList();
    expect(await screen.findByText("上肢推 A")).toBeInTheDocument();
    // Created 00:30 on 12/1 in Taipei.
    expect(screen.getAllByText("1 個動作・12/1 指派")).toHaveLength(2);
    expect(screen.getByText("2 / 20")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "新增課表" })).toBeEnabled();
  });

  it("shows an empty state", async () => {
    vi.mocked(getStudentPrograms).mockResolvedValue({ programs: [] });
    renderList();
    expect(await screen.findByText("還沒有指派課表。")).toBeInTheDocument();
  });

  it("explains a disabled add button at the limit", async () => {
    vi.mocked(getStudentPrograms).mockResolvedValue({
      programs: Array.from({ length: 20 }, (_, i) => program(`p${i}`, `D${i}`)),
    });
    renderList();
    const add = await screen.findByRole("button", { name: "新增課表" });
    expect(add).toBeDisabled();
    expect(add).toHaveAccessibleDescription(
      "已達 20 份上限，刪除舊的課表才能新增。",
    );
  });

  it("deletes after a confirmation", async () => {
    vi.mocked(deleteStudentProgram).mockResolvedValue(undefined);
    renderList();
    fireEvent.click(await screen.findByRole("button", { name: "刪除 下肢 B" }));
    const confirm = screen.getByRole("group", { name: "確認刪除 下肢 B" });
    expect(confirm).toHaveTextContent("學員的「我的範本」也會一起刪除");
    fireEvent.click(within(confirm).getByRole("button", { name: "刪除" }));
    await waitFor(() => expect(screen.queryByText("下肢 B")).toBeNull());
    expect(deleteStudentProgram).toHaveBeenCalledWith("u1", "p2");
  });

  it("reloads when the program is already gone", async () => {
    vi.mocked(deleteStudentProgram).mockRejectedValue(
      new ApiHttpError(404, "not_found"),
    );
    renderList();
    fireEvent.click(await screen.findByRole("button", { name: "刪除 下肢 B" }));
    fireEvent.click(screen.getByRole("button", { name: "刪除" }));
    await waitFor(() => expect(getStudentPrograms).toHaveBeenCalledTimes(2));
    expect(report).not.toHaveBeenCalled();
  });

  it("opens the editor and shows a notice after saving", async () => {
    const saved = { ...program("p1", "上肢推 A2") };
    vi.mocked(updateStudentProgram).mockResolvedValue(saved);
    renderList();
    fireEvent.click(
      await screen.findByRole("button", { name: "編輯 上肢推 A" }),
    );
    expect(onEditing).toHaveBeenLastCalledWith(true);
    fireEvent.change(screen.getByLabelText("課表名稱"), {
      target: { value: "上肢推 A2" },
    });
    fireEvent.click(screen.getByRole("button", { name: "儲存" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "已儲存，學員的「我的範本」已更新",
    );
    expect(onEditing).toHaveBeenLastCalledWith(false);
    expect(screen.getByText("上肢推 A2")).toBeInTheDocument();
    expect(screen.queryByText("上肢推 A")).toBeNull();
  });

  it("says the program was deleted by the student and reloads", async () => {
    vi.mocked(updateStudentProgram).mockRejectedValue(
      new ApiHttpError(404, "not_found"),
    );
    renderList();
    fireEvent.click(await screen.findByRole("button", { name: "編輯 下肢 B" }));
    vi.mocked(getStudentPrograms).mockResolvedValue({
      programs: [program("p1", "上肢推 A")],
    });
    fireEvent.click(screen.getByRole("button", { name: "儲存" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "這份課表已被學員刪除",
    );
    await waitFor(() => expect(screen.queryByText("下肢 B")).toBeNull());
  });
});
