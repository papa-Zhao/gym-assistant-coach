import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { CoachBooking, ScheduleChange, WeeklyRule } from "@gac/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  cancelCoachBooking,
  createInvite,
  getCoachBookings,
  getCoachStudents,
  getRules,
  markScheduleSeen,
} from "../../coachApi";
import { ApiHttpError, AuthExpiredError } from "../../api";
import { bookingLabel } from "./availabilityFormat";
import {
  SCHEDULE_CHANGES_LIMIT,
  taipeiDate,
  addDays,
  weekdayOf,
} from "@gac/shared";
import { CoachSchedule } from "./CoachSchedule";

vi.mock("../../coachApi", () => ({
  getCoachBookings: vi.fn(),
  createInvite: vi.fn(),
  cancelCoachBooking: vi.fn(),
  getCoachStudents: vi.fn(),
  getRules: vi.fn(),
  markScheduleSeen: vi.fn(),
}));

const DAY = 86_400_000;
const inDays = (d: number, h = 11) => {
  const t = new Date(Date.now() + d * DAY);
  t.setUTCHours(h, 0, 0, 0); // 19:00 Taipei
  return t.toISOString();
};
const booking = (
  id: string,
  name: string,
  startsAt: string,
  status: CoachBooking["status"],
): CoachBooking => ({
  id,
  studentUserId: `u-${id}`,
  studentName: name,
  startsAt,
  endsAt: new Date(Date.parse(startsAt) + 3_600_000).toISOString(),
  status,
  createdBy: "coach",
  cancelledBy: null,
  expiresAt: status === "pending" ? inDays(1) : null,
});

const DATE = addDays(taipeiDate(new Date()), 10);

const confirmed = booking("b1", "林小美", inDays(2), "confirmed");
const pending = booking("b2", "王大明", inDays(3), "pending");

const SEEN_UP_TO = "2026-12-01T01:00:00.000Z";

describe("CoachSchedule", () => {
  const onFatal = vi.fn();
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(getCoachBookings).mockResolvedValue({
      upcoming: [confirmed, pending],
      history: [booking("h1", "李四", inDays(-3), "cancelled")],
      changes: [],
      seenUpTo: SEEN_UP_TO,
    });
    vi.mocked(getCoachStudents).mockResolvedValue({
      students: [
        {
          userId: "s1",
          displayName: "林小美",
          linkedAt: "2026-11-05T02:00:00Z",
          dataShared: false,
          unreadComments: 0,
        },
        {
          userId: "s2",
          displayName: "王大明",
          linkedAt: "2026-11-05T02:00:00Z",
          dataShared: false,
          unreadComments: 0,
        },
      ],
    });
    vi.mocked(getRules).mockResolvedValue({ rules: [], conflicts: [] });
    vi.mocked(markScheduleSeen).mockResolvedValue(undefined);
  });
  const renderIt = () => render(<CoachSchedule onFatal={onFatal} />);

  it("lists upcoming grouped by day with 已確定/待接受 badges", async () => {
    renderIt();
    const row1 = await screen.findByRole("button", {
      name: "19:00 林小美 已確定",
    });
    expect(row1).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "19:00 王大明 待接受" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", {
        name: bookingLabel(confirmed.startsAt).slice(0, -5),
      }),
    ).toBeInTheDocument();
    expect(screen.getByText("過去的課")).toBeInTheDocument();
    expect(screen.getByText(/李四・已取消/)).toBeInTheDocument();
  });

  it("shows an empty hint when nothing is scheduled", async () => {
    vi.mocked(getCoachBookings).mockResolvedValue({
      upcoming: [],
      history: [],
      changes: [],
      seenUpTo: SEEN_UP_TO,
    });
    renderIt();
    expect(await screen.findByText("還沒有排定的課")).toBeInTheDocument();
  });

  it("tap a confirmed row → confirm 取消這堂課 → cancelCoachBooking → reload", async () => {
    vi.mocked(cancelCoachBooking).mockResolvedValue(undefined);
    renderIt();
    fireEvent.click(
      await screen.findByRole("button", { name: "19:00 林小美 已確定" }),
    );
    expect(
      screen.getByText(`取消 ${bookingLabel(confirmed.startsAt)} 林小美的課？`),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "取消這堂課" }));
    await waitFor(() => expect(cancelCoachBooking).toHaveBeenCalledWith("b1"));
    await waitFor(() => expect(getCoachBookings).toHaveBeenCalledTimes(2));
  });

  it("tap a pending row → confirm 撤回邀請", async () => {
    vi.mocked(cancelCoachBooking).mockResolvedValue(undefined);
    renderIt();
    fireEvent.click(
      await screen.findByRole("button", { name: "19:00 王大明 待接受" }),
    );
    expect(screen.getByText("撤回給王大明的邀請？")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "撤回邀請" }));
    await waitFor(() => expect(cancelCoachBooking).toHaveBeenCalledWith("b2"));
  });

  it("shows a reload button when loading fails", async () => {
    vi.mocked(getCoachBookings).mockRejectedValueOnce(new Error("boom"));
    renderIt();
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "重新載入" }));
    expect(
      await screen.findByRole("button", { name: "19:00 林小美 已確定" }),
    ).toBeInTheDocument();
    expect(onFatal).not.toHaveBeenCalled();
  });

  it("calls onFatal on auth expiry", async () => {
    vi.mocked(getCoachBookings).mockRejectedValue(new AuthExpiredError());
    renderIt();
    await waitFor(() => expect(onFatal).toHaveBeenCalled());
  });

  const openForm = async () => {
    renderIt();
    fireEvent.click(await screen.findByRole("button", { name: /排課/ }));
    return await screen.findByLabelText("學員");
  };

  it("invite form: student/date/time → createInvite(studentUserId, ISO +08:00) → 已送出邀請給 … status", async () => {
    vi.mocked(createInvite).mockResolvedValue(confirmed);
    const select = await openForm();
    fireEvent.change(select, { target: { value: "s1" } });
    fireEvent.change(screen.getByLabelText("日期"), {
      target: { value: DATE },
    });
    fireEvent.change(screen.getByLabelText("時間"), {
      target: { value: "19:30" },
    });
    fireEvent.click(screen.getByRole("button", { name: "送出邀請" }));
    await waitFor(() =>
      expect(createInvite).toHaveBeenCalledWith("s1", `${DATE}T19:30:00+08:00`),
    );
    expect(await screen.findByRole("status")).toHaveTextContent(
      "已送出邀請給林小美",
    );
    expect(screen.queryByLabelText("學員")).toBeNull();
    await waitFor(() => expect(getCoachBookings).toHaveBeenCalledTimes(2));
  });

  it("invite form warns when outside weekly rules but still submits", async () => {
    vi.mocked(createInvite).mockResolvedValue(confirmed);
    const select = await openForm();
    fireEvent.change(select, { target: { value: "s1" } });
    fireEvent.change(screen.getByLabelText("日期"), {
      target: { value: DATE },
    });
    expect(
      await screen.findByText("這個時間不在你的每週時段內，仍可排課"),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "送出邀請" }));
    await waitFor(() => expect(createInvite).toHaveBeenCalled());
  });

  it("warns (never blocks) when the slot overlaps one of the coach's own lessons", async () => {
    const WARN = "這個時間你已經有其他課了";
    vi.mocked(createInvite).mockResolvedValue(confirmed);
    vi.mocked(getCoachBookings).mockResolvedValue({
      upcoming: [
        booking(
          "b9",
          "趙",
          new Date(`${DATE}T19:00:00+08:00`).toISOString(),
          "confirmed",
        ),
      ],
      history: [],
      changes: [],
      seenUpTo: SEEN_UP_TO,
    });
    const select = await openForm();
    fireEvent.change(select, { target: { value: "s1" } });
    fireEvent.change(screen.getByLabelText("日期"), {
      target: { value: DATE },
    });
    const setTime = (v: string) =>
      fireEvent.change(screen.getByLabelText("時間"), { target: { value: v } });
    setTime("18:00");
    expect(screen.queryByText(WARN)).toBeNull();
    setTime("18:30");
    expect(screen.getByText(WARN)).toBeInTheDocument();
    setTime("19:30");
    expect(screen.getByText(WARN)).toBeInTheDocument();
    setTime("20:00");
    expect(screen.queryByText(WARN)).toBeNull();
    setTime("19:00");
    expect(screen.getByText(WARN)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "送出邀請" }));
    await waitFor(() => expect(createInvite).toHaveBeenCalled());
  });

  it("hint waits for rules, hides inside rules, and stays hidden if rules fail", async () => {
    const HINT = "這個時間不在你的每週時段內，仍可排課";
    let resolve!: (v: { rules: WeeklyRule[]; conflicts: [] }) => void;
    vi.mocked(getRules).mockReturnValue(new Promise((r) => (resolve = r)));
    await openForm();
    expect(screen.queryByText(HINT)).toBeNull();
    resolve({
      rules: [
        { weekday: weekdayOf(DATE), startTime: "09:00", endTime: "22:00" },
      ],
      conflicts: [],
    });
    fireEvent.change(screen.getByLabelText("日期"), {
      target: { value: DATE },
    });
    fireEvent.change(screen.getByLabelText("時間"), {
      target: { value: "23:00" },
    });
    expect(await screen.findByText(HINT)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("時間"), {
      target: { value: "19:00" },
    });
    await waitFor(() => expect(screen.queryByText(HINT)).toBeNull());
  });

  it("no hint when rules fail to load", async () => {
    vi.mocked(getRules).mockRejectedValue(new Error("boom"));
    await openForm();
    fireEvent.change(screen.getByLabelText("日期"), {
      target: { value: DATE },
    });
    await waitFor(() => expect(getRules).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(
      screen.queryByText("這個時間不在你的每週時段內，仍可排課"),
    ).toBeNull();
  });

  it("keeps the list and shows a reload alert when a reload fails", async () => {
    vi.mocked(cancelCoachBooking).mockResolvedValue(undefined);
    renderIt();
    fireEvent.click(
      await screen.findByRole("button", { name: "19:00 林小美 已確定" }),
    );
    vi.mocked(getCoachBookings).mockRejectedValueOnce(new Error("boom"));
    fireEvent.click(screen.getByRole("button", { name: "取消這堂課" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "19:00 王大明 待接受" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "重新載入" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("409 shows 這個時間你或學員已經有課了, 400 shows range message", async () => {
    vi.mocked(createInvite).mockRejectedValueOnce(new ApiHttpError(409));
    await openForm();
    fireEvent.change(screen.getByLabelText("日期"), {
      target: { value: DATE },
    });
    fireEvent.click(screen.getByRole("button", { name: "送出邀請" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "這個時間你或學員已經有課了",
    );
    vi.mocked(createInvite).mockRejectedValueOnce(new ApiHttpError(400));
    fireEvent.click(screen.getByRole("button", { name: "送出邀請" }));
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("時間不在可排範圍內"),
    );
  });

  it("no students → hint instead of form", async () => {
    vi.mocked(getCoachStudents).mockResolvedValue({ students: [] });
    renderIt();
    fireEvent.click(await screen.findByRole("button", { name: /排課/ }));
    expect(
      await screen.findByText("還沒有學員，先到「學員」分頁分享邀請連結"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "送出邀請" })).toBeNull();
    expect(within(document.body).queryByLabelText("學員")).toBeNull();
  });

  describe("changes since last view", () => {
    const withChanges = (changes: ScheduleChange[]) =>
      vi.mocked(getCoachBookings).mockResolvedValue({
        upcoming: [confirmed],
        history: [],
        changes,
        seenUpTo: SEEN_UP_TO,
      });

    it("shows 上次查看後有 2 個變化 with lines for booked and declined", async () => {
      withChanges([
        {
          kind: "booked",
          studentName: "林小美",
          startsAt: confirmed.startsAt,
          at: inDays(-1),
        },
        {
          kind: "declined",
          studentName: "王大明",
          startsAt: pending.startsAt,
          at: inDays(-1),
        },
      ]);
      renderIt();
      expect(await screen.findByText("上次查看後有 2 個變化")).toBeVisible();
      const card = within(screen.getByLabelText("上次查看後的變化"));
      const booked = card.getByText("林小美").closest("li")!;
      expect(booked.textContent).toBe(
        `林小美自己預約了 ${bookingLabel(confirmed.startsAt)}`,
      );
      expect(card.getByText("林小美").tagName).toBe("STRONG");
      const time = card.getByText(bookingLabel(confirmed.startsAt));
      expect(time).toHaveClass("change-time");
      expect(time.parentElement).toBe(booked);
      const declined = card.getByText("王大明").closest("li")!;
      expect(declined.textContent).toBe(
        `王大明婉拒了 ${bookingLabel(pending.startsAt)}`,
      );
    });

    it("words accepted, expired and student_cancelled", async () => {
      const base = { studentName: "林小美", startsAt: confirmed.startsAt };
      const label = bookingLabel(confirmed.startsAt);
      withChanges([
        { ...base, kind: "accepted", at: inDays(-1) },
        { ...base, kind: "expired", at: inDays(-1) },
        { ...base, kind: "student_cancelled", at: inDays(-1) },
      ]);
      renderIt();
      await screen.findByText("上次查看後有 3 個變化");
      const lines = screen.getAllByRole("listitem").map((li) => li.textContent);
      expect(lines).toEqual(
        expect.arrayContaining([
          `林小美接受了 ${label}`,
          `林小美沒有回覆，邀請已失效： ${label}`,
          `林小美取消了 ${label}`,
        ]),
      );
    });

    it("shows 20+ when the list is cut off at the limit", async () => {
      withChanges(
        Array.from({ length: SCHEDULE_CHANGES_LIMIT }, () => ({
          kind: "booked" as const,
          studentName: "林小美",
          startsAt: confirmed.startsAt,
          at: inDays(-1),
        })),
      );
      renderIt();
      expect(await screen.findByText("上次查看後有 20+ 個變化")).toBeVisible();
    });

    it("hides the summary when changes is empty", async () => {
      renderIt();
      await screen.findByRole("button", { name: "19:00 林小美 已確定" });
      expect(screen.queryByText(/上次查看後有/)).not.toBeInTheDocument();
    });

    it("calls markScheduleSeen once after the first successful load, not on reload", async () => {
      vi.mocked(cancelCoachBooking).mockResolvedValue(undefined);
      renderIt();
      fireEvent.click(
        await screen.findByRole("button", { name: "19:00 林小美 已確定" }),
      );
      await waitFor(() => expect(markScheduleSeen).toHaveBeenCalledTimes(1));
      expect(markScheduleSeen).toHaveBeenCalledWith(SEEN_UP_TO);
      fireEvent.click(screen.getByRole("button", { name: "取消這堂課" }));
      await waitFor(() => expect(getCoachBookings).toHaveBeenCalledTimes(2));
      expect(markScheduleSeen).toHaveBeenCalledTimes(1);
    });

    it("does not mark seen when the load fails", async () => {
      vi.mocked(getCoachBookings).mockRejectedValueOnce(new Error("boom"));
      renderIt();
      await screen.findByRole("alert");
      expect(markScheduleSeen).not.toHaveBeenCalled();
    });

    it("stays silent when markScheduleSeen fails", async () => {
      vi.mocked(markScheduleSeen).mockRejectedValue(new Error("boom"));
      renderIt();
      await screen.findByRole("button", { name: "19:00 林小美 已確定" });
      await waitFor(() => expect(markScheduleSeen).toHaveBeenCalled());
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(onFatal).not.toHaveBeenCalled();
    });

    it("hands an expired login from markScheduleSeen to onFatal", async () => {
      const err = new AuthExpiredError();
      vi.mocked(markScheduleSeen).mockRejectedValue(err);
      renderIt();
      await waitFor(() => expect(onFatal).toHaveBeenCalledWith(err));
    });
  });
});
