import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { AdminCoachApplication } from "@gac/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiHttpError } from "../api";
import {
  approveApplication,
  getAdminApplications,
  rejectApplication,
} from "../applicationApi";
import { getMe } from "../coachApi";
import { AdminApplications } from "./AdminApplications";

vi.mock("../applicationApi", () => ({
  getAdminApplications: vi.fn(),
  approveApplication: vi.fn(),
  rejectApplication: vi.fn(),
}));
vi.mock("../coachApi", () => ({ getMe: vi.fn() }));

const APP: AdminCoachApplication = {
  userId: "u-1",
  displayName: "Ming",
  fullName: "王小明",
  gym: "World Gym 中山店",
  intro: "五年經驗\n專長增肌",
  submittedAt: "2026-12-01T04:00:00.000Z",
};

describe("AdminApplications", () => {
  const onFatal = vi.fn();

  beforeEach(() => {
    vi.mocked(getMe).mockReset();
    vi.mocked(getAdminApplications).mockReset();
    vi.mocked(approveApplication).mockReset();
    vi.mocked(rejectApplication).mockReset();
    onFatal.mockReset();
    vi.mocked(getMe).mockResolvedValue({
      displayName: "Admin",
      role: "user",
      isAdmin: true,
    });
  });

  const renderPage = () => render(<AdminApplications onFatal={onFatal} />);

  it("tells a non-admin they have no access", async () => {
    vi.mocked(getMe).mockResolvedValue({
      displayName: "x",
      role: "coach",
      isAdmin: false,
    });
    renderPage();
    expect(await screen.findByText("沒有權限")).toBeInTheDocument();
    expect(getAdminApplications).not.toHaveBeenCalled();
  });

  it("lists pending applications", async () => {
    vi.mocked(getAdminApplications).mockResolvedValue({ applications: [APP] });
    renderPage();
    expect(
      await screen.findByRole("heading", { name: "待審核 (1)" }),
    ).toBeInTheDocument();
    expect(screen.getByText("王小明（LINE：Ming）")).toBeInTheDocument();
    expect(screen.getByText("World Gym 中山店")).toBeInTheDocument();
    expect(screen.getByText(/專長增肌/)).toBeInTheDocument();
  });

  it("shows the empty state", async () => {
    vi.mocked(getAdminApplications).mockResolvedValue({ applications: [] });
    renderPage();
    expect(await screen.findByText("目前沒有待審核的申請")).toBeInTheDocument();
  });

  it("approves after a confirm step and reloads", async () => {
    vi.mocked(getAdminApplications)
      .mockResolvedValueOnce({ applications: [APP] })
      .mockResolvedValueOnce({ applications: [] });
    vi.mocked(approveApplication).mockResolvedValue(undefined);
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "通過" }));
    expect(approveApplication).not.toHaveBeenCalled();
    expect(screen.getByText("確定通過王小明？")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "確認通過" }));
    expect(await screen.findByText("目前沒有待審核的申請")).toBeInTheDocument();
    expect(approveApplication).toHaveBeenCalledWith("u-1", APP.submittedAt);
  });

  it("cancel closes the confirm step", async () => {
    vi.mocked(getAdminApplications).mockResolvedValue({ applications: [APP] });
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "通過" }));
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(screen.queryByText("確定通過王小明？")).toBeNull();
    expect(screen.getByRole("button", { name: "通過" })).toBeInTheDocument();
  });

  it("rejects with a reason", async () => {
    vi.mocked(getAdminApplications)
      .mockResolvedValueOnce({ applications: [APP] })
      .mockResolvedValueOnce({ applications: [] });
    vi.mocked(rejectApplication).mockResolvedValue(undefined);
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "退回" }));
    fireEvent.change(screen.getByLabelText("原因（可不填）"), {
      target: { value: "請補場館" },
    });
    fireEvent.click(screen.getByRole("button", { name: "確認退回" }));
    await waitFor(() =>
      expect(rejectApplication).toHaveBeenCalledWith(
        "u-1",
        APP.submittedAt,
        "請補場館",
      ),
    );
  });

  it("explains a 409 and reloads the list", async () => {
    vi.mocked(getAdminApplications)
      .mockResolvedValueOnce({ applications: [APP] })
      .mockResolvedValueOnce({ applications: [] });
    vi.mocked(approveApplication).mockRejectedValue(new ApiHttpError(409));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "通過" }));
    fireEvent.click(screen.getByRole("button", { name: "確認通過" }));
    expect(await screen.findByText("這筆已經處理過了")).toBeInTheDocument();
    expect(await screen.findByText("目前沒有待審核的申請")).toBeInTheDocument();
  });

  it("resets the card when a 409 reload brings back a resubmission", async () => {
    const resubmitted = {
      ...APP,
      intro: "重送的簡介",
      submittedAt: "2026-12-01T06:00:00.000Z",
    };
    vi.mocked(getAdminApplications)
      .mockResolvedValueOnce({ applications: [APP] })
      .mockResolvedValueOnce({ applications: [resubmitted] });
    vi.mocked(approveApplication).mockRejectedValue(new ApiHttpError(409));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "通過" }));
    fireEvent.click(screen.getByRole("button", { name: "確認通過" }));
    expect(await screen.findByText("重送的簡介")).toBeInTheDocument();
    expect(screen.queryByText("確定通過王小明？")).toBeNull();
    expect(screen.getByRole("button", { name: "通過" })).toBeEnabled();
  });

  it("keeps the card on other errors", async () => {
    vi.mocked(getAdminApplications).mockResolvedValue({ applications: [APP] });
    vi.mocked(approveApplication).mockRejectedValue(new ApiHttpError(500));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "通過" }));
    fireEvent.click(screen.getByRole("button", { name: "確認通過" }));
    expect(
      await screen.findByText("沒有成功，請稍後再試。"),
    ).toBeInTheDocument();
    expect(screen.getByText("王小明（LINE：Ming）")).toBeInTheDocument();
  });
});
