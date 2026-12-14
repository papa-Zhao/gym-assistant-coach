import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { addDays, taipeiDate, type StudentBooking } from "@gac/shared";
import { ApiHttpError, AuthExpiredError } from "../../api";
import {
  acceptInvite,
  book,
  cancelBooking,
  declineInvite,
  getMyBookings,
  getMyCoachAvailability,
} from "../../bookingApi";
import { getMe } from "../../coachApi";
import { getCommentsInbox } from "../../commentApi";
import { bookingLabel } from "../coach/availabilityFormat";
import { Bookings } from "./Bookings";

vi.mock("../../bookingApi", () => ({
  getMyBookings: vi.fn(),
  acceptInvite: vi.fn(),
  declineInvite: vi.fn(),
  book: vi.fn(),
  cancelBooking: vi.fn(),
  getMyCoachAvailability: vi.fn(),
}));
vi.mock("../../coachApi", () => ({ getMe: vi.fn() }));
vi.mock("../../commentApi", () => ({ getCommentsInbox: vi.fn() }));
vi.mock("../coach/CoachHome", () => ({
  CoachHome: () => <p>coach page</p>,
}));

const HOUR = 3_600_000;
const inHours = (h: number) => new Date(Date.now() + h * HOUR).toISOString();

function lesson(
  id: string,
  startHours: number,
  over: Partial<StudentBooking> = {},
): StudentBooking {
  return {
    id,
    coachName: "王教練",
    startsAt: inHours(startHours),
    endsAt: inHours(startHours + 1),
    status: "confirmed",
    createdBy: "student",
    cancelledBy: null,
    expiresAt: null,
    ...over,
  };
}

const FAR = lesson("far", 72);
const NEAR = lesson("near", 5);

// 2026-12-04 is a Friday; 10:00Z is 18:00 in Taipei.
const SLOT = "2026-12-04T10:00:00.000Z";
const SLOT2 = "2026-12-04T11:00:00.000Z";
const SLOT3 = "2026-12-05T12:00:00.000Z";

describe("Bookings", () => {
  const onFatal = vi.fn();

  beforeEach(() => {
    for (const fn of [
      getMyBookings,
      acceptInvite,
      declineInvite,
      book,
      cancelBooking,
      getMyCoachAvailability,
      getMe,
      getCommentsInbox,
    ])
      vi.mocked(fn).mockReset();
    onFatal.mockReset();
    vi.mocked(getMe).mockResolvedValue({
      displayName: "小明",
      role: "user",
      isAdmin: false,
    });
    vi.mocked(getMyBookings).mockResolvedValue({
      upcoming: [FAR, NEAR],
      history: [],
    });
    vi.mocked(getMyCoachAvailability).mockResolvedValue({
      coach: { name: "王教練", selfBookingEnabled: true },
      slots: [SLOT, SLOT2, SLOT3],
    });
    vi.mocked(getCommentsInbox).mockResolvedValue({
      unread: 0,
      notesUnread: 0,
      records: [],
    });
  });

  const renderPage = () =>
    render(<Bookings liffId="LIFF123" onFatal={onFatal} />);

  it("coach role renders the coach page instead of the student page", async () => {
    vi.mocked(getMe).mockResolvedValue({
      displayName: "教練",
      role: "coach",
      isAdmin: false,
    });
    renderPage();
    expect(await screen.findByText("coach page")).toBeInTheDocument();
    expect(screen.queryByText("約課")).toBeNull();
    expect(getMyBookings).not.toHaveBeenCalled();
  });

  it("lists confirmed upcoming lessons with cancel only when ≥24h away", async () => {
    renderPage();
    expect(
      await screen.findByLabelText(bookingLabel(FAR.startsAt)),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "我的課・2" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getAllByRole("button", { name: /^取消 / })).toHaveLength(1);
    expect(screen.getByText("已無法取消，請聯絡教練")).toBeInTheDocument();
  });

  it("marks coach-made lessons", async () => {
    vi.mocked(getMyBookings).mockResolvedValue({
      upcoming: [lesson("c", 72, { createdBy: "coach" })],
      history: [],
    });
    renderPage();
    expect(await screen.findByText("王教練・教練排的課")).toBeInTheDocument();
  });

  it("cancels after confirmation and reloads the list", async () => {
    vi.mocked(cancelBooking).mockResolvedValue(undefined);
    renderPage();
    fireEvent.click(
      await screen.findByRole("button", {
        name: `取消 ${bookingLabel(FAR.startsAt)}`,
      }),
    );
    expect(
      screen.getByText(`取消 ${bookingLabel(FAR.startsAt)} 的課？`),
    ).toBeInTheDocument();
    expect(cancelBooking).not.toHaveBeenCalled();
    vi.mocked(getMyBookings).mockResolvedValue({
      upcoming: [NEAR],
      history: [],
    });
    fireEvent.click(screen.getByRole("button", { name: "取消這堂課" }));
    await waitFor(() => expect(cancelBooking).toHaveBeenCalledWith("far"));
    await waitFor(() =>
      expect(screen.queryByLabelText(bookingLabel(FAR.startsAt))).toBeNull(),
    );
  });

  it("handles 409 too_late with the message and reloads", async () => {
    vi.mocked(cancelBooking).mockRejectedValue(new ApiHttpError(409));
    renderPage();
    fireEvent.click(
      await screen.findByRole("button", {
        name: `取消 ${bookingLabel(FAR.startsAt)}`,
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "取消這堂課" }));
    expect(
      await screen.findByText("已在 24 小時內，無法取消"),
    ).toBeInTheDocument();
    await waitFor(() => expect(getMyBookings).toHaveBeenCalledTimes(2));
  });

  it("shows empty state with 去找空檔 that switches tabs", async () => {
    vi.mocked(getMyBookings).mockResolvedValue({ upcoming: [], history: [] });
    renderPage();
    expect(await screen.findByText("還沒有預約的課")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "去找空檔" }));
    expect(screen.getByRole("button", { name: "找空檔" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(await screen.findByText("12/4（五）")).toBeInTheDocument();
  });

  it("find slots: groups by day, books after confirmation, switches back with 已預約 status", async () => {
    vi.mocked(book).mockResolvedValue(lesson("new", 100));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "找空檔" }));
    expect(await screen.findByText("12/4（五）")).toBeInTheDocument();
    expect(screen.getByText("12/5（六）")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^\d\d:00$/ })).toHaveLength(
      3,
    );
    fireEvent.click(screen.getByRole("button", { name: "18:00" }));
    expect(screen.getByText("預約 12/4（五）18:00？")).toBeInTheDocument();
    expect(book).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "預約" }));
    await waitFor(() => expect(book).toHaveBeenCalledWith(SLOT));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "已預約 12/4（五）18:00",
    );
    expect(screen.getByRole("button", { name: "我的課・2" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await waitFor(() => expect(getMyBookings).toHaveBeenCalledTimes(2));
    expect(getMyCoachAvailability).toHaveBeenCalledTimes(2);
  });

  it("find slots: 409 slot_taken shows 這個時段剛被約走了 and reloads availability", async () => {
    vi.mocked(book).mockRejectedValue(new ApiHttpError(409));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "找空檔" }));
    fireEvent.click(await screen.findByRole("button", { name: "18:00" }));
    fireEvent.click(
      within(screen.getByRole("group")).getByRole("button", { name: "預約" }),
    );
    expect(await screen.findByText("這個時段剛被約走了")).toBeInTheDocument();
    await waitFor(() =>
      expect(getMyCoachAvailability).toHaveBeenCalledTimes(2),
    );
  });

  it("find slots: coach null / self booking off / no slots messages", async () => {
    vi.mocked(getMyCoachAvailability).mockResolvedValue({
      coach: null,
      slots: [],
    });
    const { unmount } = renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "找空檔" }));
    expect(
      await screen.findByText("還沒有加入教練，請向教練索取邀請連結"),
    ).toBeInTheDocument();
    unmount();

    vi.mocked(getMyCoachAvailability).mockResolvedValue({
      coach: { name: "王教練", selfBookingEnabled: false },
      slots: [],
    });
    const second = renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "找空檔" }));
    expect(await screen.findByText("目前由教練幫你排課")).toBeInTheDocument();
    second.unmount();

    vi.mocked(getMyCoachAvailability).mockResolvedValue({
      coach: { name: "王教練", selfBookingEnabled: true },
      slots: [],
    });
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "找空檔" }));
    expect(
      await screen.findByText("這兩週沒有可預約的時段"),
    ).toBeInTheDocument();
  });

  it("history is collapsed and labels statuses", async () => {
    const old = (id: string, status: StudentBooking["status"]) =>
      lesson(id, -48, { status });
    vi.mocked(getMyBookings).mockResolvedValue({
      upcoming: [],
      history: [
        old("h1", "confirmed"),
        old("h2", "cancelled"),
        old("h3", "declined"),
        old("h4", "expired"),
      ],
    });
    renderPage();
    const summary = await screen.findByText("過去的課");
    const details = summary.closest("details")!;
    expect(details).not.toHaveAttribute("open");
    const label = bookingLabel(old("x", "confirmed").startsAt);
    for (const s of ["已上課", "已取消", "已婉拒", "已失效"])
      expect(
        within(details).getByText(`${label} 王教練・${s}`),
      ).toBeInTheDocument();
  });

  it("asks for availability from Taipei today through today + 13", async () => {
    renderPage();
    await screen.findByText("約課");
    const today = taipeiDate(new Date());
    expect(getMyCoachAvailability).toHaveBeenCalledWith(
      today,
      addDays(today, 13),
    );
  });

  it("reloads lessons after a cancel fails with 404", async () => {
    vi.mocked(cancelBooking).mockRejectedValue(new ApiHttpError(404));
    renderPage();
    fireEvent.click(
      await screen.findByRole("button", {
        name: `取消 ${bookingLabel(FAR.startsAt)}`,
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "取消這堂課" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    await waitFor(() => expect(getMyBookings).toHaveBeenCalledTimes(2));
  });

  it("reloads availability after a booking fails with 403", async () => {
    vi.mocked(book).mockRejectedValue(new ApiHttpError(403));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "找空檔" }));
    fireEvent.click(await screen.findByRole("button", { name: "18:00" }));
    fireEvent.click(
      within(screen.getByRole("group")).getByRole("button", { name: "預約" }),
    );
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    await waitFor(() =>
      expect(getMyCoachAvailability).toHaveBeenCalledTimes(2),
    );
  });

  it("still says there are no slots when a slot_taken reload leaves none", async () => {
    vi.mocked(book).mockRejectedValue(new ApiHttpError(409));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "找空檔" }));
    fireEvent.click(await screen.findByRole("button", { name: "18:00" }));
    vi.mocked(getMyCoachAvailability).mockResolvedValue({
      coach: { name: "王教練", selfBookingEnabled: true },
      slots: [],
    });
    fireEvent.click(
      within(screen.getByRole("group")).getByRole("button", { name: "預約" }),
    );
    expect(await screen.findByText("這個時段剛被約走了")).toBeInTheDocument();
    expect(
      await screen.findByText("這兩週沒有可預約的時段"),
    ).toBeInTheDocument();
  });

  it("shows a reload button, not a fatal error, when loading fails", async () => {
    vi.mocked(getMyBookings).mockRejectedValueOnce(new ApiHttpError(500));
    renderPage();
    expect(
      await screen.findByText("載入失敗，請稍後再試。"),
    ).toBeInTheDocument();
    expect(onFatal).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "重新載入" }));
    expect(await screen.findByText("約課")).toBeInTheDocument();
    expect(screen.queryByText("載入失敗，請稍後再試。")).toBeNull();
  });

  it("goes fatal when loading fails because the session expired", async () => {
    vi.mocked(getMyBookings).mockRejectedValueOnce(new AuthExpiredError());
    renderPage();
    await waitFor(() => expect(onFatal).toHaveBeenCalled());
  });

  it("clears the 已預約 status when a lesson is cancelled", async () => {
    vi.mocked(book).mockResolvedValue(lesson("new", 100));
    vi.mocked(cancelBooking).mockResolvedValue(undefined);
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "找空檔" }));
    fireEvent.click(await screen.findByRole("button", { name: "18:00" }));
    fireEvent.click(
      within(screen.getByRole("group")).getByRole("button", { name: "預約" }),
    );
    expect(await screen.findByRole("status")).toHaveTextContent("已預約");
    fireEvent.click(
      await screen.findByRole("button", {
        name: `取消 ${bookingLabel(FAR.startsAt)}`,
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "取消這堂課" }));
    await waitFor(() => expect(cancelBooking).toHaveBeenCalledWith("far"));
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  });

  it("removes the load-failed banner once a later reload succeeds", async () => {
    vi.mocked(cancelBooking).mockResolvedValue(undefined);
    vi.mocked(book).mockResolvedValue(lesson("new", 100));
    renderPage();
    fireEvent.click(
      await screen.findByRole("button", {
        name: `取消 ${bookingLabel(FAR.startsAt)}`,
      }),
    );
    vi.mocked(getMyBookings).mockRejectedValueOnce(new ApiHttpError(500));
    fireEvent.click(screen.getByRole("button", { name: "取消這堂課" }));
    expect(
      await screen.findByText("載入失敗，請稍後再試。"),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "找空檔" }));
    fireEvent.click(await screen.findByRole("button", { name: "18:00" }));
    fireEvent.click(
      within(screen.getByRole("group")).getByRole("button", { name: "預約" }),
    );
    await waitFor(() =>
      expect(screen.queryByText("載入失敗，請稍後再試。")).toBeNull(),
    );
  });

  it("calls onFatal once when booking fails because the session expired", async () => {
    vi.mocked(book).mockRejectedValue(new AuthExpiredError());
    vi.mocked(getMyCoachAvailability)
      .mockResolvedValueOnce({
        coach: { name: "王教練", selfBookingEnabled: true },
        slots: [SLOT],
      })
      .mockRejectedValue(new AuthExpiredError());
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "找空檔" }));
    fireEvent.click(await screen.findByRole("button", { name: "18:00" }));
    fireEvent.click(
      within(screen.getByRole("group")).getByRole("button", { name: "預約" }),
    );
    await waitFor(() => expect(onFatal).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 50));
    expect(onFatal).toHaveBeenCalledTimes(1);
  });

  describe("pending invites", () => {
    const INVITE = lesson("inv", 30, {
      status: "pending",
      createdBy: "coach",
      expiresAt: "2026-12-03T10:30:00.000Z",
    });
    const INVITE2 = lesson("inv2", 50, {
      status: "pending",
      createdBy: "coach",
      expiresAt: inHours(20),
    });

    it("shows 待回覆 with pending from upcoming only (stale/expired in history not shown)", async () => {
      vi.mocked(getMyBookings).mockResolvedValue({
        upcoming: [FAR, INVITE],
        history: [lesson("stale", -5, { status: "pending" })],
      });
      renderPage();
      expect(await screen.findByText("待回覆・1")).toBeInTheDocument();
      expect(screen.getAllByRole("button", { name: /^接受 / })).toHaveLength(1);
      expect(
        screen.getByLabelText(bookingLabel(INVITE.startsAt)),
      ).toBeVisible();
      // 2026-12-03T10:30Z is 18:30 Taipei.
      expect(
        screen.getByText("王教練排的課・12/3 18:30 前回覆"),
      ).toBeInTheDocument();
    });

    it("hides the block when there are no invites", async () => {
      renderPage();
      await screen.findByLabelText(bookingLabel(FAR.startsAt));
      expect(screen.queryByText(/待回覆/)).toBeNull();
    });

    it("accept shows 已接受 status then reloads", async () => {
      vi.mocked(getMyBookings).mockResolvedValue({
        upcoming: [FAR, INVITE],
        history: [],
      });
      vi.mocked(acceptInvite).mockResolvedValue({
        ...INVITE,
        status: "confirmed",
      });
      renderPage();
      fireEvent.click(
        await screen.findByRole("button", {
          name: `接受 ${bookingLabel(INVITE.startsAt)}`,
        }),
      );
      vi.mocked(getMyBookings).mockResolvedValue({
        upcoming: [FAR, { ...INVITE, status: "confirmed" }],
        history: [],
      });
      await waitFor(() => expect(acceptInvite).toHaveBeenCalledWith("inv"));
      expect(await screen.findByRole("status")).toHaveTextContent(
        `已接受 ${bookingLabel(INVITE.startsAt)}`,
      );
      await waitFor(() => expect(getMyBookings).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(screen.queryByText(/待回覆/)).toBeNull());
    });

    it("decline requires confirmation then declines", async () => {
      vi.mocked(getMyBookings).mockResolvedValue({
        upcoming: [INVITE, INVITE2],
        history: [],
      });
      vi.mocked(declineInvite).mockResolvedValue({
        ...INVITE,
        status: "declined",
      });
      renderPage();
      fireEvent.click(
        await screen.findByRole("button", {
          name: `婉拒 ${bookingLabel(INVITE.startsAt)}`,
        }),
      );
      expect(screen.getByText("婉拒這堂課？")).toBeInTheDocument();
      expect(declineInvite).not.toHaveBeenCalled();
      vi.mocked(getMyBookings).mockResolvedValue({
        upcoming: [INVITE2],
        history: [],
      });
      fireEvent.click(
        within(screen.getByRole("group")).getByRole("button", {
          name: "婉拒",
        }),
      );
      await waitFor(() => expect(declineInvite).toHaveBeenCalledWith("inv"));
      expect(await screen.findByText("待回覆・1")).toBeInTheDocument();
    });

    it("409 invite_expired shows 這個邀請已經失效了 and reloads", async () => {
      vi.mocked(getMyBookings).mockResolvedValue({
        upcoming: [INVITE],
        history: [],
      });
      vi.mocked(acceptInvite).mockRejectedValue(new ApiHttpError(409));
      renderPage();
      fireEvent.click(
        await screen.findByRole("button", {
          name: `接受 ${bookingLabel(INVITE.startsAt)}`,
        }),
      );
      const msg = await screen.findByText("這個邀請已經失效了");
      expect(msg).toHaveAttribute("role", "alert");
      expect(msg.closest(".invite-block")).not.toBeNull();
      expect(screen.queryByRole("status")).toBeNull();
      await waitFor(() => expect(getMyBookings).toHaveBeenCalledTimes(2));
    });

    it("409 on decline shows the expired message in the block and reloads", async () => {
      vi.mocked(getMyBookings).mockResolvedValue({
        upcoming: [INVITE],
        history: [],
      });
      vi.mocked(declineInvite).mockRejectedValue(new ApiHttpError(409));
      renderPage();
      fireEvent.click(
        await screen.findByRole("button", {
          name: `婉拒 ${bookingLabel(INVITE.startsAt)}`,
        }),
      );
      fireEvent.click(
        within(screen.getByRole("group")).getByRole("button", {
          name: "婉拒",
        }),
      );
      const msg = await screen.findByText("這個邀請已經失效了");
      expect(msg.closest(".invite-block")).not.toBeNull();
      await waitFor(() => expect(getMyBookings).toHaveBeenCalledTimes(2));
    });

    it("a non-409 accept failure shows the generic error in the block", async () => {
      vi.mocked(getMyBookings).mockResolvedValue({
        upcoming: [INVITE],
        history: [],
      });
      vi.mocked(acceptInvite).mockRejectedValue(new ApiHttpError(500));
      renderPage();
      fireEvent.click(
        await screen.findByRole("button", {
          name: `接受 ${bookingLabel(INVITE.startsAt)}`,
        }),
      );
      const msg = await screen.findByText("沒有成功，請稍後再試。");
      expect(msg.closest(".invite-block")).not.toBeNull();
      expect(screen.queryByRole("status")).toBeNull();
    });

    it("keeps the expired message visible after the last invite leaves the list", async () => {
      vi.mocked(getMyBookings).mockResolvedValue({
        upcoming: [INVITE],
        history: [],
      });
      vi.mocked(acceptInvite).mockRejectedValue(new ApiHttpError(409));
      renderPage();
      fireEvent.click(
        await screen.findByRole("button", {
          name: `接受 ${bookingLabel(INVITE.startsAt)}`,
        }),
      );
      vi.mocked(getMyBookings).mockResolvedValue({
        upcoming: [],
        history: [],
      });
      await waitFor(() => expect(getMyBookings).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(screen.queryByText(/待回覆・/)).toBeNull());
      expect(screen.getByText("這個邀請已經失效了")).toBeInTheDocument();
    });

    it("tab count includes pending", async () => {
      vi.mocked(getMyBookings).mockResolvedValue({
        upcoming: [FAR, NEAR, INVITE, INVITE2],
        history: [],
      });
      renderPage();
      expect(
        await screen.findByRole("button", { name: "我的課・4" }),
      ).toBeInTheDocument();
    });
  });

  describe("coach comments entry", () => {
    it("shows the unread number, hidden from screen readers", async () => {
      vi.mocked(getCommentsInbox).mockResolvedValue({
        unread: 3,
        notesUnread: 1,
        records: [],
      });
      renderPage();
      const entry = await screen.findByRole("link", {
        name: "教練留言，3 則新留言",
      });
      expect(entry).toHaveAttribute("href", "/comments");
      const count = within(entry).getByText("3");
      expect(count).toHaveAttribute("aria-hidden", "true");
    });

    it("stays without a coach and without unread comments", async () => {
      vi.mocked(getMyCoachAvailability).mockResolvedValue({
        coach: null,
        slots: [],
      });
      renderPage();
      const entry = await screen.findByRole("link", { name: "教練留言" });
      expect(entry).toHaveAttribute("href", "/comments");
      expect(within(entry).queryByText("0")).toBeNull();
    });

    it("stays when the unread count cannot load", async () => {
      vi.mocked(getCommentsInbox).mockRejectedValue(new Error("offline"));
      renderPage();
      expect(
        await screen.findByRole("link", { name: "教練留言" }),
      ).toBeInTheDocument();
      expect(onFatal).not.toHaveBeenCalled();
    });
  });
});
