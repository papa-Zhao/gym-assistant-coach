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
  getCoachSettings,
  getCoachStudents,
  getMe,
  getStudentOverview,
  getStudentMeals,
  getStudentPrograms,
  getStudentWorkouts,
  removeStudent,
  updateStudentProgram,
  rotateInviteCode,
  setSelfBooking,
} from "../../coachApi";
import { ApiHttpError } from "../../api";
import { CoachHome } from "./CoachHome";

vi.mock("../../coachApi", () => ({
  getMe: vi.fn(),
  getCoachSettings: vi.fn(),
  setSelfBooking: vi.fn(),
  rotateInviteCode: vi.fn(),
  getCoachStudents: vi.fn(),
  removeStudent: vi.fn(),
  getStudentOverview: vi.fn(),
  getStudentWorkouts: vi.fn(),
  getStudentMeals: vi.fn(),
  getStudentPrograms: vi.fn(),
  getStrengthExercises: vi.fn(),
  createStudentProgram: vi.fn(),
  updateStudentProgram: vi.fn(),
  deleteStudentProgram: vi.fn(),
  getCoachBookings: vi.fn(async () => ({
    upcoming: [],
    history: [],
    changes: [],
    seenUpTo: "2026-12-01T01:00:00.000Z",
  })),
  createInvite: vi.fn(),
  cancelCoachBooking: vi.fn(),
  markScheduleSeen: vi.fn(async () => undefined),
  getRules: vi.fn(async () => ({ rules: [], conflicts: [] })),
  saveRules: vi.fn(),
  getExceptions: vi.fn(async () => ({ exceptions: [] })),
  addException: vi.fn(),
  deleteException: vi.fn(),
}));
vi.mock("qrcode", () => ({
  default: { toString: vi.fn(async () => "<svg></svg>") },
}));

const LINK = "https://liff.line.me/LIFF123/join?code=CODE1";

describe("CoachHome", () => {
  const onFatal = vi.fn();

  beforeEach(() => {
    for (const fn of [
      getMe,
      getCoachSettings,
      setSelfBooking,
      rotateInviteCode,
      getCoachStudents,
      removeStudent,
      getStudentOverview,
    ])
      vi.mocked(fn).mockReset();
    vi.mocked(getStudentOverview).mockRejectedValue(new ApiHttpError(403));
    onFatal.mockReset();
    vi.mocked(getMe).mockResolvedValue({
      displayName: "教練",
      role: "coach",
      isAdmin: false,
    });
    vi.mocked(getCoachSettings).mockResolvedValue({
      selfBookingEnabled: true,
      inviteCode: "CODE1",
    });
    vi.mocked(getCoachStudents).mockResolvedValue({
      students: [
        {
          userId: "u1",
          displayName: "小明",
          linkedAt: "2026-11-05T02:00:00Z",
          dataShared: false,
          unreadComments: 0,
        },
        {
          userId: "u2",
          displayName: "小華",
          linkedAt: "2026-11-20T02:00:00Z",
          dataShared: true,
          unreadComments: 0,
        },
      ],
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const renderHome = () =>
    render(<CoachHome liffId="LIFF123" onFatal={onFatal} />);
  // The schedule tab is the default; most tests start on the students tab.
  const renderStudents = async () => {
    renderHome();
    fireEvent.click(await screen.findByRole("button", { name: "學員" }));
  };

  it("shows the coach-only message for role user and does not call coach endpoints", async () => {
    vi.mocked(getMe).mockResolvedValue({
      displayName: "x",
      role: "user",
      isAdmin: false,
    });
    renderHome();
    expect(
      await screen.findByText("這個頁面只有教練能使用"),
    ).toBeInTheDocument();
    expect(getCoachSettings).not.toHaveBeenCalled();
    expect(getCoachStudents).not.toHaveBeenCalled();
  });

  it("schedule is the default tab and tabs switch", async () => {
    render(<CoachHome liffId="LIFF123" onFatal={onFatal} />);
    const tab = await screen.findByRole("button", { name: "行程" });
    expect(tab).toHaveAttribute("aria-current", "page");
    expect(await screen.findByText("還沒有排定的課")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "學員" }));
    expect(screen.getByRole("button", { name: "學員" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByText("小明")).toBeInTheDocument();
  });

  it("lists students with their share status and no remove button", async () => {
    await renderStudents();
    expect(await screen.findByText("小明")).toBeInTheDocument();
    expect(screen.getByText("加入於 11/5")).toBeInTheDocument();
    expect(screen.getByText("未分享")).toBeInTheDocument();
    expect(screen.getByText("已分享")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "移除" })).toBeNull();
  });

  it("pops the editor entry too when an unlink closes the page mid-edit", async () => {
    const go = vi.spyOn(history, "go").mockImplementation(() => undefined);
    const gone = new ApiHttpError(404, "not_found");
    vi.mocked(getStudentPrograms)
      .mockReset()
      .mockResolvedValueOnce({
        programs: [
          {
            id: "p1",
            name: "上肢推 A",
            items: [
              {
                exercise: { id: "e1", nameZh: "臥推" } as never,
                targetSets: 3,
                targetReps: 10,
              },
            ],
            assignedBy: "教練",
            createdAt: "2026-12-01T00:00:00.000Z",
          },
        ],
      })
      .mockRejectedValue(gone);
    vi.mocked(updateStudentProgram).mockReset().mockRejectedValue(gone);
    await renderStudents();
    fireEvent.click(await screen.findByRole("button", { name: "小明" }));
    fireEvent.click(await screen.findByRole("tab", { name: "課表" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "編輯 上肢推 A" }),
    );
    expect(history.state).toMatchObject({ programEditor: true });
    fireEvent.click(screen.getByRole("button", { name: "儲存" }));
    await screen.findByRole("heading", { level: 1, name: "學員" });
    expect(go).toHaveBeenCalledWith(-2);
    expect(screen.queryByText("小明")).toBeNull();
    go.mockRestore();
    history.replaceState(null, "");
  });

  it("opens a student with pushState and closes on popstate", async () => {
    const push = vi.spyOn(history, "pushState");
    await renderStudents();
    fireEvent.click(await screen.findByRole("button", { name: "小明" }));
    expect(push).toHaveBeenCalledWith({ coachStudent: "u1" }, "");
    expect(
      screen.getByRole("heading", { level: 1, name: "小明" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "返回學員清單" }),
    ).toBeInTheDocument();
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
    });
    expect(
      screen.getByRole("heading", { level: 1, name: "學員" }),
    ).toBeInTheDocument();
    expect(screen.getByText("小華")).toBeInTheDocument();
  });

  const removeFromDetail = async () => {
    await renderStudents();
    fireEvent.click(await screen.findByRole("button", { name: "小明" }));
    fireEvent.click(await screen.findByRole("button", { name: "移除學員" }));
    expect(removeStudent).not.toHaveBeenCalled();
    fireEvent.click(
      within(screen.getByRole("group", { name: "移除 小明" })).getByRole(
        "button",
        { name: "移除" },
      ),
    );
  };

  it("removes a student from the detail page and returns to the list", async () => {
    vi.mocked(removeStudent).mockResolvedValue(undefined);
    await removeFromDetail();
    await waitFor(() => expect(removeStudent).toHaveBeenCalledWith("u1"));
    expect(
      await screen.findByRole("heading", { level: 1, name: "學員" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("小明")).toBeNull();
    expect(screen.getByText("小華")).toBeInTheDocument();
  });

  it("treats a 404 on remove as already gone", async () => {
    vi.mocked(removeStudent).mockRejectedValue(new ApiHttpError(404));
    await removeFromDetail();
    expect(
      await screen.findByRole("heading", { level: 1, name: "學員" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("小明")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("drops a student whose link is gone when the detail gets a 404", async () => {
    vi.mocked(getStudentOverview).mockRejectedValue(
      new ApiHttpError(404, "not_found"),
    );
    await renderStudents();
    fireEvent.click(await screen.findByRole("button", { name: "小明" }));
    expect(
      await screen.findByRole("heading", { level: 1, name: "學員" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("小明")).toBeNull();
    expect(onFatal).not.toHaveBeenCalled();
  });

  it("copies the invite link", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    await renderStudents();
    fireEvent.click(
      await screen.findByRole("button", { name: "複製邀請連結" }),
    );
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(LINK));
    expect(await screen.findByText("已複製")).toBeInTheDocument();
    expect(
      screen.getByRole("img", { name: "邀請連結 QR code" }),
    ).toBeInTheDocument();
  });

  it("shows the link text when copying fails", async () => {
    Object.assign(navigator, {
      clipboard: { writeText: vi.fn().mockRejectedValue(new Error("no")) },
    });
    await renderStudents();
    fireEvent.click(
      await screen.findByRole("button", { name: "複製邀請連結" }),
    );
    expect(await screen.findByText(LINK)).toBeInTheDocument();
  });

  it("rotates the invite link after confirmation", async () => {
    vi.mocked(rotateInviteCode).mockResolvedValue({
      selfBookingEnabled: true,
      inviteCode: "CODE2",
    });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    await renderStudents();
    fireEvent.click(
      await screen.findByRole("button", { name: "重新產生連結" }),
    );
    expect(
      screen.getByText("舊的連結會失效，已加入的學員不受影響"),
    ).toBeInTheDocument();
    expect(rotateInviteCode).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "確定" }));
    await waitFor(() => expect(rotateInviteCode).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(
        screen.queryByText("舊的連結會失效，已加入的學員不受影響"),
      ).toBeNull(),
    );
    fireEvent.click(screen.getByRole("button", { name: "複製邀請連結" }));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(
        "https://liff.line.me/LIFF123/join?code=CODE2",
      ),
    );
  });

  it("toggles self booking via setSelfBooking(false)", async () => {
    vi.mocked(setSelfBooking).mockResolvedValue({
      selfBookingEnabled: false,
      inviteCode: "CODE1",
    });
    await renderStudents();
    fireEvent.click(await screen.findByRole("button", { name: "設定" }));
    const sw = screen.getByRole("switch", { name: "學員可自行預約" });
    expect(sw).toBeChecked();
    expect(screen.getByText("關閉後，學員只能由你排課")).toBeInTheDocument();
    fireEvent.click(sw);
    await waitFor(() => expect(setSelfBooking).toHaveBeenCalledWith(false));
    await waitFor(() => expect(sw).not.toBeChecked());
  });

  it("shows a rotate failure in the invite card, not the student list", async () => {
    vi.mocked(rotateInviteCode).mockRejectedValue(new Error("boom"));
    await renderStudents();
    fireEvent.click(
      await screen.findByRole("button", { name: "重新產生連結" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "確定" }));
    const alert = await screen.findByRole("alert");
    expect(alert.closest(".invite-card")).not.toBeNull();
  });

  it("clears a detail entry left by a reload so back stays on the list", async () => {
    history.replaceState({ coachStudent: "u1" }, "");
    const replace = vi.spyOn(history, "replaceState");
    await renderStudents();
    expect(replace).toHaveBeenCalledWith(null, "");
    expect(history.state).toBeNull();
    expect(
      screen.getByRole("heading", { level: 1, name: "學員" }),
    ).toBeInTheDocument();
  });

  it("goes back only once when two requests report 404", async () => {
    const back = vi.spyOn(history, "back").mockImplementation(() => undefined);
    vi.mocked(getStudentOverview).mockResolvedValue({
      displayName: "小華",
      profile: null,
      targets: null,
      metrics: { from: "2026-11-02", to: "2026-12-01", points: [] },
      week: {
        from: "2026-11-30",
        to: "2026-12-06",
        sessions: 0,
        setsByMuscle: {} as never,
        cardioMinutes: 0,
      },
      lastWorkoutOn: null,
      lastMealOn: null,
    });
    vi.mocked(getStudentWorkouts).mockReset();
    vi.mocked(getStudentMeals).mockReset();
    let rejectMore: (e: unknown) => void = () => undefined;
    vi.mocked(getStudentWorkouts)
      .mockResolvedValueOnce({
        entries: [],
        nextBefore: "2026-11-01T00:00:00Z",
        comments: {},
      })
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            rejectMore = reject;
          }),
      );
    vi.mocked(getStudentMeals).mockRejectedValue(
      new ApiHttpError(404, "not_found"),
    );
    await renderStudents();
    fireEvent.click(await screen.findByRole("button", { name: "小華" }));
    fireEvent.click(await screen.findByRole("tab", { name: "訓練" }));
    fireEvent.click(await screen.findByRole("button", { name: "載入更多" }));
    // The meals 404 closes the page; then the load-more 404 arrives late.
    fireEvent.click(screen.getByRole("tab", { name: "飲食" }));
    await screen.findByRole("heading", { level: 1, name: "學員" });
    await act(async () => {
      rejectMore(new ApiHttpError(404, "not_found"));
      await Promise.resolve();
    });
    expect(back).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("小華")).toBeNull();
  });

  it("marks the row unshared after the detail gets a 403", async () => {
    vi.spyOn(history, "back").mockImplementation(() => undefined);
    await renderStudents();
    const row = (await screen.findByRole("button", { name: "小華" })).closest(
      ".student-row",
    ) as HTMLElement;
    expect(within(row).getByText("已分享")).toBeInTheDocument();
    fireEvent.click(within(row).getByRole("button", { name: "小華" }));
    expect(
      await screen.findByRole("heading", { name: "學員尚未開啟分享" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "返回學員清單" }));
    const back = screen
      .getByRole("button", { name: "小華" })
      .closest(".student-row") as HTMLElement;
    expect(within(back).getByText("未分享")).toBeInTheDocument();
  });
});
