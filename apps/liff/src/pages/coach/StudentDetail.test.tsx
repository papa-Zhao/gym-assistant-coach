import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MUSCLE_GROUPS,
  type CoachStudent,
  type CoachStudentMealsDay,
  type CoachStudentOverview,
  type Exercise,
  type MuscleGroup,
  type WorkoutHistoryEntry,
} from "@gac/shared";
import { ApiHttpError, AuthExpiredError } from "../../api";
import {
  getStudentMeals,
  getStudentOverview,
  getStudentPrograms,
  getStudentWorkouts,
} from "../../coachApi";
import {
  addCoachRecordComment,
  addStudentNote,
  deleteCoachComment,
  getCoachRecordThread,
  getStudentNotes,
} from "../../commentApi";
import { meal } from "../meal/testData";
import { StudentDetail } from "./StudentDetail";

vi.mock("../../coachApi", () => ({
  getStudentOverview: vi.fn(),
  getStudentWorkouts: vi.fn(),
  getStudentMeals: vi.fn(),
  getStudentPrograms: vi.fn(),
  getStrengthExercises: vi.fn(),
}));
vi.mock("../../commentApi", () => ({
  getStudentNotes: vi.fn(),
  addStudentNote: vi.fn(),
  getCoachRecordThread: vi.fn(),
  addCoachRecordComment: vi.fn(),
  deleteCoachComment: vi.fn(),
}));

const STUDENT: CoachStudent = {
  userId: "u1",
  displayName: "小明",
  linkedAt: "2026-11-05T02:00:00Z",
  dataShared: true,
  unreadComments: 0,
};

const sets = (over: Partial<Record<MuscleGroup, number>>) =>
  Object.fromEntries(MUSCLE_GROUPS.map((m) => [m, over[m] ?? 0])) as Record<
    MuscleGroup,
    number
  >;

const OVERVIEW: CoachStudentOverview = {
  displayName: "小明",
  profile: {
    sex: "male",
    age: 30,
    heightCm: 175,
    weightKg: 72.4,
    activityLevel: "moderate",
    goal: "cut",
    goalNote: "三個月減 5 公斤",
  },
  targets: { kcal: 2000, proteinG: 140, carbG: 200, fatG: 60 },
  metrics: {
    from: "2026-11-02",
    to: "2026-12-01",
    points: [
      { date: "2026-11-20", weightKg: 73, bodyFatPct: null, waistCm: null },
      { date: "2026-12-01", weightKg: 72.4, bodyFatPct: null, waistCm: null },
    ],
  },
  week: {
    from: "2026-11-30",
    to: "2026-12-06",
    sessions: 3,
    setsByMuscle: sets({ chest: 6, back: 4 }),
    cardioMinutes: 40,
  },
  lastWorkoutOn: "2026-11-30",
  lastMealOn: "2026-12-01",
};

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

const MEALS: CoachStudentMealsDay = {
  date: "2026-12-01",
  meals: [{ ...meal({ eatenOn: "2026-12-01" }), photoUrl: null }],
  consumed: { kcal: 234, proteinG: 4.9, carbG: 50.8, fatG: 0.5 },
  comments: {},
};

describe("StudentDetail", () => {
  const onBack = vi.fn();
  const onGone = vi.fn();
  const onUnshared = vi.fn();
  const onRemove = vi.fn();
  const onFatal = vi.fn();

  beforeEach(() => {
    onUnshared.mockReset();
    vi.useFakeTimers({ toFake: ["Date"] });
    // 2026-12-01 12:00 in Taipei.
    vi.setSystemTime(new Date("2026-12-01T04:00:00Z"));
    for (const fn of [
      getStudentOverview,
      getStudentWorkouts,
      getStudentMeals,
      getStudentPrograms,
      getStudentNotes,
      addStudentNote,
      getCoachRecordThread,
      addCoachRecordComment,
      deleteCoachComment,
      onBack,
      onGone,
      onUnshared,
      onRemove,
      onFatal,
    ])
      vi.mocked(fn).mockReset();
    vi.mocked(getStudentOverview).mockResolvedValue(OVERVIEW);
    vi.mocked(getStudentWorkouts).mockResolvedValue({
      entries: [ENTRY],
      nextBefore: null,
      comments: {},
    });
    vi.mocked(getStudentMeals).mockResolvedValue(MEALS);
    vi.mocked(getStudentNotes).mockResolvedValue({
      comments: [],
      canReply: true,
    });
    vi.mocked(getCoachRecordThread).mockResolvedValue({
      comments: [],
      canReply: true,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const renderDetail = (student: CoachStudent = STUDENT) =>
    render(
      <StudentDetail
        student={student}
        onBack={onBack}
        onGone={onGone}
        onUnshared={onUnshared}
        onRemove={onRemove}
        onFatal={onFatal}
      />,
    );

  const openTab = async (name: string) =>
    fireEvent.click(await screen.findByRole("tab", { name }));

  it("shows the overview by default", async () => {
    renderDetail();
    expect(
      screen.getByRole("heading", { level: 1, name: "小明" }),
    ).toBeInTheDocument();
    expect(await screen.findByText("三個月減 5 公斤")).toBeInTheDocument();
    expect(getStudentOverview).toHaveBeenCalledWith("u1", 30);
    expect(screen.getByText("30 歲")).toBeInTheDocument();
    expect(screen.getByText("175 cm")).toBeInTheDocument();
    expect(screen.getByText("減脂")).toBeInTheDocument();
    expect(
      screen.getByText("最近訓練 11/30・最近記錄飲食 12/1"),
    ).toBeInTheDocument();
    const week = screen.getByRole("region", { name: "本週訓練" });
    expect(within(week).getByText("3")).toBeInTheDocument();
    expect(within(week).getByText("胸 6 組・背 4 組")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "概況" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("tablist")).toBeInTheDocument();
  });

  it("refetches the overview for another range", async () => {
    renderDetail();
    await screen.findByText("三個月減 5 公斤");
    fireEvent.click(screen.getByRole("button", { name: "7 天" }));
    await waitFor(() =>
      expect(getStudentOverview).toHaveBeenLastCalledWith("u1", 7),
    );
  });

  it("shows — for a missing last activity date", async () => {
    vi.mocked(getStudentOverview).mockResolvedValue({
      ...OVERVIEW,
      lastWorkoutOn: null,
    });
    renderDetail();
    expect(
      await screen.findByText("最近訓練 —・最近記錄飲食 12/1"),
    ).toBeInTheDocument();
  });

  it("shows one card when the profile is missing and no chart without points", async () => {
    vi.mocked(getStudentOverview).mockResolvedValue({
      ...OVERVIEW,
      profile: null,
      targets: null,
      metrics: { from: "2026-11-02", to: "2026-12-01", points: [] },
    });
    renderDetail();
    expect(await screen.findByText("學員還沒填個人檔案")).toBeInTheDocument();
    expect(screen.getByText("還沒有記錄")).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: /趨勢/ })).toBeNull();
  });

  it("lists workouts and loads more with before", async () => {
    vi.mocked(getStudentWorkouts)
      .mockResolvedValueOnce({
        entries: [ENTRY],
        nextBefore: "2026-11-30T10:00:00.000Z",
        comments: {},
      })
      .mockResolvedValueOnce({
        entries: [{ ...ENTRY, id: "w0", date: "2026-11-28" }],
        nextBefore: null,
        comments: {},
      });
    renderDetail();
    await openTab("訓練");
    expect(await screen.findByText("11/30・推日")).toBeInTheDocument();
    expect(getStudentWorkouts).toHaveBeenCalledWith("u1", undefined);
    fireEvent.click(screen.getByRole("button", { name: "載入更多" }));
    expect(await screen.findByText("11/28・推日")).toBeInTheDocument();
    expect(getStudentWorkouts).toHaveBeenLastCalledWith(
      "u1",
      "2026-11-30T10:00:00.000Z",
    );
    expect(screen.queryByRole("button", { name: "載入更多" })).toBeNull();
  });

  it("shows the empty workout state", async () => {
    vi.mocked(getStudentWorkouts).mockResolvedValue({
      entries: [],
      nextBefore: null,
      comments: {},
    });
    renderDetail();
    await openTab("訓練");
    expect(await screen.findByText("還沒有訓練紀錄")).toBeInTheDocument();
  });

  it("shows today's meals and steps back a day", async () => {
    renderDetail();
    await openTab("飲食");
    expect(await screen.findByText("白飯 180g・234 kcal")).toBeInTheDocument();
    expect(getStudentMeals).toHaveBeenCalledWith("u1", "2026-12-01");
    expect(screen.getByText("12/1（今天）")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "後一天" })).toBeDisabled();
    expect(
      screen.getByRole("progressbar", { name: "當日熱量" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "前一天" }));
    await waitFor(() =>
      expect(getStudentMeals).toHaveBeenLastCalledWith("u1", "2026-11-30"),
    );
    expect(await screen.findByText("11/30")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "後一天" })).toBeEnabled();
  });

  it("shows the empty meal state", async () => {
    vi.mocked(getStudentMeals).mockResolvedValue({
      date: "2026-12-01",
      meals: [],
      consumed: { kcal: 0, proteinG: 0, carbG: 0, fatG: 0 },
      comments: {},
    });
    renderDetail();
    await openTab("飲食");
    expect(await screen.findByText("這天沒有已確認的餐點")).toBeInTheDocument();
  });

  it("shows the not-shared state on a 403 and keeps the programs tab", async () => {
    vi.mocked(getStudentOverview).mockRejectedValue(new ApiHttpError(403));
    renderDetail();
    await waitFor(() => expect(onUnshared).toHaveBeenCalledWith("u1"));
    expect(
      await screen.findByRole("heading", { name: "學員尚未開啟分享" }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("tab")).toHaveLength(5);
    expect(
      screen.getByRole("button", { name: "移除學員" }),
    ).toBeInTheDocument();
    expect(onFatal).not.toHaveBeenCalled();
  });

  it("switches to the not-shared state when a later tab gets a 403", async () => {
    vi.mocked(getStudentMeals).mockRejectedValue(new ApiHttpError(403));
    renderDetail();
    await screen.findByText("三個月減 5 公斤");
    await openTab("飲食");
    expect(
      await screen.findByRole("heading", { name: "學員尚未開啟分享" }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("tab")).toHaveLength(5);
    await openTab("概況");
    expect(
      screen.getByRole("heading", { name: "學員尚未開啟分享" }),
    ).toBeVisible();
    expect(screen.queryByText("三個月減 5 公斤")).toBeNull();
    expect(onFatal).not.toHaveBeenCalled();
  });

  it("keeps the programs tab usable without a share grant", async () => {
    vi.mocked(getStudentOverview).mockRejectedValue(new ApiHttpError(403));
    vi.mocked(getStudentPrograms).mockResolvedValue({ programs: [] });
    renderDetail({ ...STUDENT, dataShared: false });
    fireEvent.click(await screen.findByRole("button", { name: "前往課表" }));
    expect(screen.getByRole("tab", { name: "課表" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(await screen.findByText("還沒有指派課表。")).toBeInTheDocument();
    expect(getStudentPrograms).toHaveBeenCalledWith("u1");
  });

  it("hides the page chrome while the program editor is open", async () => {
    vi.mocked(getStudentPrograms).mockResolvedValue({ programs: [] });
    renderDetail();
    await openTab("課表");
    fireEvent.click(await screen.findByRole("button", { name: "新增課表" }));
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByRole("button", { name: "移除學員" })).toBeNull();
    expect(screen.getByLabelText("課表名稱")).toBeInTheDocument();
  });

  it("goes back on an unlink 404", async () => {
    vi.mocked(getStudentOverview).mockRejectedValue(
      new ApiHttpError(404, "not_found"),
    );
    renderDetail();
    await waitFor(() => expect(onBack).toHaveBeenCalledTimes(1));
    expect(onGone).toHaveBeenCalledWith("u1");
    expect(onFatal).not.toHaveBeenCalled();
  });

  it("treats a 404 without the not_found code as an ordinary failure", async () => {
    vi.mocked(getStudentOverview).mockRejectedValue(new ApiHttpError(404));
    renderDetail();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "沒有成功，請稍後再試。",
    );
    expect(onBack).not.toHaveBeenCalled();
    expect(onGone).not.toHaveBeenCalled();
    expect(onFatal).not.toHaveBeenCalled();
  });

  it("passes an expired session to onFatal", async () => {
    const err = new AuthExpiredError();
    vi.mocked(getStudentOverview).mockRejectedValue(err);
    renderDetail();
    await waitFor(() => expect(onFatal).toHaveBeenCalledWith(err));
  });

  it("shows a retry instead of the fatal page when a first load fails", async () => {
    vi.mocked(getStudentWorkouts)
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce({
        entries: [ENTRY],
        nextBefore: null,
        comments: {},
      });
    renderDetail();
    await openTab("訓練");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "沒有成功，請稍後再試。",
    );
    fireEvent.click(screen.getByRole("button", { name: "重試" }));
    expect(await screen.findByText("11/30・推日")).toBeInTheDocument();
    expect(getStudentWorkouts).toHaveBeenCalledTimes(2);
    expect(onFatal).not.toHaveBeenCalled();
  });

  it("keeps the meals panel and its date when switching tabs", async () => {
    renderDetail();
    await openTab("飲食");
    await screen.findByText("白飯 180g・234 kcal");
    fireEvent.click(screen.getByRole("button", { name: "前一天" }));
    await waitFor(() =>
      expect(getStudentMeals).toHaveBeenLastCalledWith("u1", "2026-11-30"),
    );
    await screen.findByText("11/30");
    await openTab("概況");
    await openTab("飲食");
    expect(screen.getByText("11/30")).toBeVisible();
    expect(getStudentMeals).toHaveBeenCalledTimes(2);
  });

  it("goes back with the back button", async () => {
    renderDetail();
    fireEvent.click(screen.getByRole("button", { name: "返回學員清單" }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("removes the student after confirmation", async () => {
    onRemove.mockResolvedValue(undefined);
    renderDetail();
    await screen.findByText("三個月減 5 公斤");
    fireEvent.click(screen.getByRole("button", { name: "移除學員" }));
    const group = screen.getByRole("group", { name: "移除 小明" });
    expect(
      within(group).getByText("移除後他的待接受邀請會一併取消"),
    ).toBeInTheDocument();
    expect(onRemove).not.toHaveBeenCalled();
    fireEvent.click(within(group).getByRole("button", { name: "移除" }));
    await waitFor(() => expect(onRemove).toHaveBeenCalledWith("u1"));
  });

  it("does not remove when cancelled", async () => {
    renderDetail();
    await screen.findByText("三個月減 5 公斤");
    fireEvent.click(screen.getByRole("button", { name: "移除學員" }));
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(onRemove).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "移除學員" }),
    ).toBeInTheDocument();
  });

  it("shows a failure when removing fails", async () => {
    onRemove.mockRejectedValue(new Error("boom"));
    renderDetail();
    await screen.findByText("三個月減 5 公斤");
    fireEvent.click(screen.getByRole("button", { name: "移除學員" }));
    fireEvent.click(
      within(screen.getByRole("group", { name: "移除 小明" })).getByRole(
        "button",
        { name: "移除" },
      ),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "沒有成功，請稍後再試。",
    );
  });

  it("keeps the not-shared state when an older overview succeeds late", async () => {
    let resolveLate: (v: CoachStudentOverview) => void = () => undefined;
    vi.mocked(getStudentOverview)
      .mockResolvedValueOnce(OVERVIEW)
      .mockImplementationOnce(
        () =>
          new Promise<CoachStudentOverview>((resolve) => {
            resolveLate = resolve;
          }),
      );
    // Only the first meals call is refused, so a reopened tab would load.
    vi.mocked(getStudentMeals).mockRejectedValueOnce(new ApiHttpError(403));
    renderDetail();
    await screen.findByText("三個月減 5 公斤");
    fireEvent.click(screen.getByRole("button", { name: "7 天" }));
    await openTab("飲食");
    expect(
      await screen.findByRole("heading", { name: "學員尚未開啟分享" }),
    ).toBeInTheDocument();
    await act(async () => {
      resolveLate(OVERVIEW);
      await Promise.resolve();
    });
    expect(
      screen.getByRole("heading", { name: "學員尚未開啟分享" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("三個月減 5 公斤")).toBeNull();
  });

  it("keeps the shown range selected when a range change fails", async () => {
    vi.mocked(getStudentOverview)
      .mockResolvedValueOnce(OVERVIEW)
      .mockRejectedValueOnce(new Error("boom"));
    renderDetail();
    await screen.findByText("三個月減 5 公斤");
    fireEvent.click(screen.getByRole("button", { name: "7 天" }));
    expect(screen.getByRole("button", { name: "7 天" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "載入失敗，請再試一次。",
    );
    expect(screen.getByRole("button", { name: "30 天" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "7 天" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.getByText(/30 天內/)).toBeInTheDocument();
    expect(onFatal).not.toHaveBeenCalled();
    // Retrying the same range fetches again.
    fireEvent.click(screen.getByRole("button", { name: "7 天" }));
    await waitFor(() => expect(getStudentOverview).toHaveBeenCalledTimes(3));
  });

  it("formats kcal over 1000 with a thousands separator", async () => {
    renderDetail();
    expect(await screen.findByText("2,000")).toBeInTheDocument();
    await openTab("飲食");
    expect(await screen.findByText("／ 2,000 kcal")).toBeInTheDocument();
  });

  it("opens the notes without a share grant", async () => {
    vi.mocked(getStudentOverview).mockRejectedValue(new ApiHttpError(403));
    renderDetail({ ...STUDENT, dataShared: false });
    await screen.findByRole("heading", { name: "學員尚未開啟分享" });
    expect(screen.getAllByRole("tab")).toHaveLength(5);
    await openTab("備註");
    expect(screen.getByRole("tab", { name: "備註" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(getStudentNotes).toHaveBeenCalledWith("u1");
    expect(
      await screen.findByText(
        "還沒有備註。可以寫下這位學員的長期目標、注意事項。",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "寫給小明" })).toBeVisible();
  });

  it("adds a note", async () => {
    vi.mocked(addStudentNote).mockResolvedValue({
      id: "n1",
      author: "coach",
      coachName: "王教練",
      body: "深蹲先固定 60 kg",
      createdAt: "2026-12-01T03:00:00.000Z",
      mine: true,
    });
    renderDetail();
    await openTab("備註");
    fireEvent.change(await screen.findByRole("textbox", { name: "寫給小明" }), {
      target: { value: "深蹲先固定 60 kg" },
    });
    fireEvent.click(screen.getByRole("button", { name: "送出" }));
    expect(await screen.findByText("深蹲先固定 60 kg")).toBeInTheDocument();
    expect(addStudentNote).toHaveBeenCalledWith("u1", "深蹲先固定 60 kg");
  });

  it("goes back when a comment send finds the student unlinked", async () => {
    vi.mocked(addCoachRecordComment).mockRejectedValue(
      new ApiHttpError(404, "not_found"),
    );
    // The link check agrees: the student is no longer linked.
    vi.mocked(getStudentPrograms).mockRejectedValue(
      new ApiHttpError(404, "not_found"),
    );
    renderDetail();
    await openTab("飲食");
    fireEvent.click(await screen.findByRole("button", { name: "留言" }));
    fireEvent.change(
      await screen.findByRole("textbox", { name: "回覆這一餐" }),
      { target: { value: "很好" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "送出" }));
    await waitFor(() => expect(onBack).toHaveBeenCalledTimes(1));
    expect(onGone).toHaveBeenCalledWith("u1");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows the not-shared state when a record thread gets a 403", async () => {
    vi.mocked(getCoachRecordThread).mockRejectedValue(
      new ApiHttpError(403, "not_allowed"),
    );
    renderDetail();
    await openTab("飲食");
    fireEvent.click(await screen.findByRole("button", { name: "留言" }));
    expect(
      await screen.findByRole("heading", { name: "學員尚未開啟分享" }),
    ).toBeInTheDocument();
    expect(onUnshared).toHaveBeenCalledWith("u1");
  });
  it("stays when a comment send finds the meal deleted but the link intact", async () => {
    vi.mocked(addCoachRecordComment).mockRejectedValue(
      new ApiHttpError(404, "not_found"),
    );
    vi.mocked(getStudentPrograms).mockResolvedValue({ programs: [] });
    renderDetail();
    await openTab("飲食");
    fireEvent.click(await screen.findByRole("button", { name: "留言" }));
    fireEvent.change(
      await screen.findByRole("textbox", { name: "回覆這一餐" }),
      { target: { value: "很好" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "送出" }));
    expect(await screen.findByText("這筆紀錄已刪除。")).toBeInTheDocument();
    expect(getStudentPrograms).toHaveBeenCalledWith("u1");
    expect(onGone).not.toHaveBeenCalled();
    expect(onBack).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox", { name: "回覆這一餐" })).toBeNull();
    expect(screen.getByRole("tab", { name: "飲食" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("stays when opening a deleted meal's thread with the link intact", async () => {
    vi.mocked(getCoachRecordThread).mockRejectedValue(
      new ApiHttpError(404, "not_found"),
    );
    vi.mocked(getStudentPrograms).mockResolvedValue({ programs: [] });
    renderDetail();
    await openTab("飲食");
    fireEvent.click(await screen.findByRole("button", { name: "留言" }));
    expect(await screen.findByText("這筆紀錄已刪除。")).toBeInTheDocument();
    expect(onGone).not.toHaveBeenCalled();
    expect(onBack).not.toHaveBeenCalled();
  });

  it("goes back when opening a thread finds the student unlinked", async () => {
    vi.mocked(getCoachRecordThread).mockRejectedValue(
      new ApiHttpError(404, "not_found"),
    );
    vi.mocked(getStudentPrograms).mockRejectedValue(
      new ApiHttpError(404, "not_found"),
    );
    renderDetail();
    await openTab("飲食");
    fireEvent.click(await screen.findByRole("button", { name: "留言" }));
    await waitFor(() => expect(onGone).toHaveBeenCalledWith("u1"));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("drops a note already deleted elsewhere without leaving the page", async () => {
    vi.mocked(getStudentNotes).mockResolvedValue({
      comments: [
        {
          id: "n1",
          author: "coach",
          coachName: "王教練",
          body: "深蹲先固定 60 kg",
          createdAt: "2026-12-01T03:00:00.000Z",
          mine: true,
        },
      ],
      canReply: true,
    });
    vi.mocked(deleteCoachComment).mockRejectedValue(
      new ApiHttpError(404, "not_found"),
    );
    vi.mocked(getStudentPrograms).mockResolvedValue({ programs: [] });
    renderDetail();
    await openTab("備註");
    fireEvent.click(await screen.findByRole("button", { name: "刪除" }));
    fireEvent.click(
      within(screen.getByRole("group", { name: "確認刪除" })).getByRole(
        "button",
        { name: "刪除" },
      ),
    );
    await waitFor(() =>
      expect(screen.queryByText("深蹲先固定 60 kg")).toBeNull(),
    );
    expect(screen.getByText("已刪除")).toBeInTheDocument();
    expect(onGone).not.toHaveBeenCalled();
    expect(onBack).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
