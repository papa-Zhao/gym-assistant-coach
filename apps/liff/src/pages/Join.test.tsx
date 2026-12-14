import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiHttpError } from "../api";
import { join, previewJoin } from "../coachApi";
import { Join } from "./Join";

vi.mock("../coachApi", () => ({ previewJoin: vi.fn(), join: vi.fn() }));

const EXPIRED = "這個邀請連結已失效，請向教練索取新的";

describe("Join", () => {
  const onClose = vi.fn();
  const onFatal = vi.fn();

  beforeEach(() => {
    vi.mocked(previewJoin).mockReset();
    vi.mocked(join).mockReset();
    onClose.mockReset();
    onFatal.mockReset();
  });

  const renderJoin = (code: string | null = "ABC") =>
    render(<Join code={code} onClose={onClose} onFatal={onFatal} />);

  it("shows the expired message without a code", () => {
    renderJoin(null);
    expect(screen.getByText(EXPIRED)).toBeInTheDocument();
    expect(previewJoin).not.toHaveBeenCalled();
  });

  it("shows the expired message when previewJoin is 404", async () => {
    vi.mocked(previewJoin).mockRejectedValue(new ApiHttpError(404));
    renderJoin();
    expect(await screen.findByText(EXPIRED)).toBeInTheDocument();
  });

  it("shows the own-link message on 403", async () => {
    vi.mocked(previewJoin).mockRejectedValue(new ApiHttpError(403));
    renderJoin();
    expect(await screen.findByText("這是你自己的邀請連結")).toBeInTheDocument();
  });

  it("joins a coach and shows success", async () => {
    vi.mocked(previewJoin).mockResolvedValue({
      coachName: "阿傑",
      currentCoachName: null,
      alreadyLinked: false,
    });
    vi.mocked(join).mockResolvedValue({ result: "linked" });
    renderJoin();
    expect(await screen.findByText("加入阿傑的學員名單")).toBeInTheDocument();
    expect(screen.getByText(/資料分享需另外開啟/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "加入" }));
    expect(await screen.findByText("加入成功")).toBeInTheDocument();
    expect(join).toHaveBeenCalledWith("ABC", false);
    expect(screen.getByRole("link", { name: "前往約課" })).toHaveAttribute(
      "href",
      "/bookings",
    );
    expect(screen.getByRole("link", { name: "設定資料分享" })).toHaveAttribute(
      "href",
      "/settings#coach-sharing",
    );
    fireEvent.click(screen.getByRole("button", { name: "關閉" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("asks to switch coach and sends replace=true", async () => {
    vi.mocked(previewJoin).mockResolvedValue({
      coachName: "阿傑",
      currentCoachName: "小美",
      alreadyLinked: false,
    });
    vi.mocked(join).mockResolvedValue({ result: "linked" });
    renderJoin();
    expect(
      await screen.findByText("你目前是小美的學員，要改成阿傑嗎？"),
    ).toBeInTheDocument();
    expect(screen.getByText("已確定的課會保留")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "改成阿傑" }));
    expect(await screen.findByText("加入成功")).toBeInTheDocument();
    expect(join).toHaveBeenCalledWith("ABC", true);
  });

  it("shows already-linked state without a join button", async () => {
    vi.mocked(previewJoin).mockResolvedValue({
      coachName: "阿傑",
      currentCoachName: "阿傑",
      alreadyLinked: true,
    });
    renderJoin();
    expect(await screen.findByText("你已經是阿傑的學員")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "加入" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "關閉" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("shows the expired message when join conflicts away", async () => {
    vi.mocked(previewJoin).mockResolvedValue({
      coachName: "阿傑",
      currentCoachName: null,
      alreadyLinked: false,
    });
    vi.mocked(join).mockRejectedValue(new ApiHttpError(404));
    renderJoin();
    fireEvent.click(await screen.findByRole("button", { name: "加入" }));
    expect(await screen.findByText(EXPIRED)).toBeInTheDocument();
  });

  it("shows the own-link message when join is 403", async () => {
    vi.mocked(previewJoin).mockResolvedValue({
      coachName: "阿傑",
      currentCoachName: null,
      alreadyLinked: false,
    });
    vi.mocked(join).mockRejectedValue(new ApiHttpError(403));
    renderJoin();
    fireEvent.click(await screen.findByRole("button", { name: "加入" }));
    expect(await screen.findByText("這是你自己的邀請連結")).toBeInTheDocument();
  });

  it("re-previews on a 409 and shows the switch prompt", async () => {
    vi.mocked(previewJoin)
      .mockResolvedValueOnce({
        coachName: "阿傑",
        currentCoachName: null,
        alreadyLinked: false,
      })
      .mockResolvedValueOnce({
        coachName: "阿傑",
        currentCoachName: "小美",
        alreadyLinked: false,
      });
    vi.mocked(join).mockRejectedValueOnce(new ApiHttpError(409));
    renderJoin();
    fireEvent.click(await screen.findByRole("button", { name: "加入" }));
    expect(
      await screen.findByText("你目前是小美的學員，要改成阿傑嗎？"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(previewJoin).toHaveBeenCalledTimes(2);
  });
});
