import { StrictMode } from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Exercise, MuscleGroup, Template } from "@gac/shared";
import { ApiHttpError } from "../../api";
import {
  createStudentProgram,
  getStudentPrograms,
  updateStudentProgram,
} from "../../coachApi";
import { ProgramEditor } from "./ProgramEditor";

vi.mock("../../coachApi", () => ({
  createStudentProgram: vi.fn(),
  updateStudentProgram: vi.fn(),
  getStudentPrograms: vi.fn(),
}));

const ex = (
  id: string,
  nameZh: string,
  muscleGroup: MuscleGroup,
): Exercise => ({
  id,
  slug: id,
  nameZh,
  nameEn: null,
  kind: "strength",
  muscleGroup,
  equipment: "barbell",
  equipmentCategory: "free_weight",
  isCustom: false,
  photoUrl: null,
});

const BENCH = ex("e1", "槓鈴臥推", "chest");
const FLY = ex("e2", "啞鈴飛鳥", "chest");
const ROW = ex("e3", "槓鈴划船", "back");
const ALL = [BENCH, FLY, ROW];

const PROGRAM: Template = {
  id: "p1",
  name: "上肢推 A",
  items: [{ exercise: BENCH, targetSets: 4, targetReps: 8 }],
  assignedBy: "Coach",
  createdAt: "2026-12-01T00:00:00.000Z",
};

describe("ProgramEditor", () => {
  const onSaved = vi.fn();
  const onMissing = vi.fn();
  const onClose = vi.fn();
  const report = vi.fn();
  const loadExercises = vi.fn(async () => ALL);

  beforeEach(() => {
    for (const fn of [
      onSaved,
      onMissing,
      onClose,
      report,
      createStudentProgram,
      updateStudentProgram,
      getStudentPrograms,
    ])
      vi.mocked(fn).mockReset();
    history.replaceState({ coachStudent: "u1" }, "");
  });

  const renderEditor = (program: Template | null = null) =>
    render(
      <ProgramEditor
        studentId="u1"
        studentName="小明"
        program={program}
        loadExercises={loadExercises}
        report={report}
        onSaved={onSaved}
        onMissing={onMissing}
        onClose={onClose}
      />,
    );

  const pop = (state: unknown) =>
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate", { state }));
    });

  it("pushes its own history entry on top of the detail page, once", () => {
    const push = vi.spyOn(history, "pushState");
    render(
      <StrictMode>
        <ProgramEditor
          studentId="u1"
          studentName="小明"
          program={null}
          loadExercises={loadExercises}
          report={report}
          onSaved={onSaved}
          onMissing={onMissing}
          onClose={onClose}
        />
      </StrictMode>,
    );
    expect(push).toHaveBeenCalledTimes(1);
    push.mockRestore();
    expect(history.state).toEqual({ coachStudent: "u1", programEditor: true });
  });

  it("picks several exercises at once, reorders and saves them in order", async () => {
    const saved = { ...PROGRAM, id: "new" };
    vi.mocked(createStudentProgram).mockResolvedValue(saved);
    renderEditor();
    fireEvent.change(screen.getByLabelText("課表名稱"), {
      target: { value: "  胸背 A " },
    });
    fireEvent.click(screen.getByRole("button", { name: "加入動作" }));

    const fly = await screen.findByRole("button", { name: /啞鈴飛鳥/ });
    fireEvent.click(screen.getByRole("button", { name: /槓鈴划船/ }));
    fireEvent.click(fly);
    fireEvent.click(screen.getByRole("button", { name: /槓鈴臥推/ }));
    // Tapping again unselects.
    fireEvent.click(screen.getByRole("button", { name: /槓鈴臥推/ }));
    expect(fly).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "完成（已選 2 個）" }));

    expect(screen.getByLabelText("組數", { selector: "#sets-0" })).toHaveValue(
      "3",
    );
    expect(screen.getByLabelText("次數", { selector: "#reps-1" })).toHaveValue(
      "10",
    );
    fireEvent.change(screen.getByLabelText("組數", { selector: "#sets-1" }), {
      target: { value: "5" },
    });
    fireEvent.click(screen.getByRole("button", { name: "上移 啞鈴飛鳥" }));
    expect(
      screen.getByRole("button", { name: "上移 啞鈴飛鳥" }),
    ).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "儲存" }));
    await waitFor(() =>
      expect(createStudentProgram).toHaveBeenCalledWith("u1", {
        name: "胸背 A",
        items: [
          { exerciseId: "e2", sets: 5, reps: 10 },
          { exerciseId: "e3", sets: 3, reps: 10 },
        ],
      }),
    );
    // Leaves through history; the popstate hands the result over.
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(saved));
    expect(onClose).not.toHaveBeenCalled();
  });

  it("shows every muscle group, marks exercises already in the program and an empty search", async () => {
    renderEditor(PROGRAM);
    fireEvent.click(screen.getByRole("button", { name: "加入動作" }));
    const group = await screen.findByRole("group", { name: "肌群" });
    expect(within(group).getAllByRole("button")).toHaveLength(11);
    const bench = screen.getByRole("button", { name: /槓鈴臥推/ });
    expect(bench).toBeDisabled();
    expect(bench).toHaveTextContent("已在課表中");
    fireEvent.click(within(group).getByRole("button", { name: "背" }));
    expect(screen.queryByRole("button", { name: /啞鈴飛鳥/ })).toBeNull();
    fireEvent.change(screen.getByLabelText("搜尋動作"), {
      target: { value: "深蹲" },
    });
    expect(
      screen.getByText("找不到動作，換個關鍵字或肌群"),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "關閉" }));
    expect(screen.getByLabelText("課表名稱")).toBeInTheDocument();
  });

  it("stops picking once the program would pass 20 exercises", async () => {
    const many = Array.from({ length: 19 }, (_, i) =>
      ex(`x${i}`, `動作${i}`, "core"),
    );
    renderEditor({
      ...PROGRAM,
      items: many.map((exercise) => ({
        exercise,
        targetSets: 3,
        targetReps: 10,
      })),
    });
    fireEvent.click(screen.getByRole("button", { name: "加入動作" }));
    fireEvent.click(await screen.findByRole("button", { name: /啞鈴飛鳥/ }));
    expect(screen.getByRole("button", { name: /槓鈴划船/ })).toBeDisabled();
    expect(
      screen.getByText("課表最多 20 個動作，已經選滿"),
    ).toBeInTheDocument();
  });

  it("removes an exercise from its fields row", () => {
    renderEditor(PROGRAM);
    fireEvent.click(screen.getByRole("button", { name: "移除 槓鈴臥推" }));
    expect(screen.queryByText("槓鈴臥推")).toBeNull();
  });

  it("shows field errors under the fields and does not send", async () => {
    renderEditor(PROGRAM);
    fireEvent.change(screen.getByLabelText("課表名稱"), {
      target: { value: " " },
    });
    fireEvent.change(screen.getByLabelText("次數", { selector: "#reps-0" }), {
      target: { value: "101" },
    });
    fireEvent.click(screen.getByRole("button", { name: "儲存" }));
    const name = screen.getByLabelText("課表名稱");
    expect(name).toHaveAttribute("aria-invalid", "true");
    expect(name).toHaveAccessibleDescription("請輸入課表名稱");
    expect(name).toHaveFocus();
    expect(
      screen.getByLabelText("次數", { selector: "#reps-0" }),
    ).toHaveAccessibleDescription("次數 1–100");
    expect(updateStudentProgram).not.toHaveBeenCalled();
  });

  it("asks before leaving with unsaved changes", async () => {
    renderEditor(PROGRAM);
    fireEvent.change(screen.getByLabelText("組數", { selector: "#sets-0" }), {
      target: { value: "5" },
    });
    fireEvent.click(screen.getByRole("button", { name: "返回" }));
    const dialog = screen.getByRole("alertdialog", {
      name: "還沒儲存，確定離開？",
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "繼續編輯" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();

    // The phone's back gesture: our entry is popped, put back and we ask.
    act(() => history.back());
    expect(await screen.findByRole("alertdialog")).toBeInTheDocument();
    expect(history.state).toEqual({ coachStudent: "u1", programEditor: true });
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "放棄修改" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("leaves without asking when nothing changed", () => {
    renderEditor(PROGRAM);
    pop({ coachStudent: "u1" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes the picker, not the editor, on back", async () => {
    renderEditor(PROGRAM);
    fireEvent.click(screen.getByRole("button", { name: "加入動作" }));
    await screen.findByRole("group", { name: "肌群" });
    pop({ coachStudent: "u1" });
    expect(screen.getByLabelText("課表名稱")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("says when the 20-program limit is reached", async () => {
    vi.mocked(createStudentProgram).mockRejectedValue(
      new ApiHttpError(409, "program_limit"),
    );
    renderEditor();
    fireEvent.change(screen.getByLabelText("課表名稱"), {
      target: { value: "下肢 C" },
    });
    fireEvent.click(screen.getByRole("button", { name: "加入動作" }));
    fireEvent.click(await screen.findByRole("button", { name: /槓鈴划船/ }));
    fireEvent.click(screen.getByRole("button", { name: "完成（已選 1 個）" }));
    fireEvent.click(screen.getByRole("button", { name: "儲存" }));
    expect(
      await screen.findByText("已達 20 份上限，刪除舊的課表才能新增。"),
    ).toBeInTheDocument();
  });

  it("reports a program the student deleted meanwhile", async () => {
    vi.mocked(updateStudentProgram).mockRejectedValue(
      new ApiHttpError(404, "not_found"),
    );
    vi.mocked(getStudentPrograms).mockResolvedValue({ programs: [] });
    renderEditor(PROGRAM);
    fireEvent.click(screen.getByRole("button", { name: "儲存" }));
    await waitFor(() => expect(onMissing).toHaveBeenCalledTimes(1));
    expect(report).not.toHaveBeenCalled();
  });

  it("hands an unlink to report when the list is gone too", async () => {
    const gone = new ApiHttpError(404, "not_found");
    vi.mocked(updateStudentProgram).mockRejectedValue(gone);
    vi.mocked(getStudentPrograms).mockRejectedValue(gone);
    renderEditor(PROGRAM);
    fireEvent.click(screen.getByRole("button", { name: "儲存" }));
    await waitFor(() =>
      expect(report).toHaveBeenCalledWith(gone, expect.any(Function)),
    );
    expect(onMissing).not.toHaveBeenCalled();
  });
});
