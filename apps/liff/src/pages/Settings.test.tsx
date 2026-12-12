import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MeResponse } from "@gac/shared";
import { getDataShare, getMe } from "../coachApi";
import { deleteAccount, fetchExport, saveFile } from "../dataRights";
import { Settings } from "./Settings";

vi.mock("../dataRights", () => ({
  fetchExport: vi.fn(),
  deleteAccount: vi.fn(),
  saveFile: vi.fn(),
}));
vi.mock("../coachApi", () => ({
  getMe: vi.fn(),
  getDataShare: vi.fn(),
  setDataShare: vi.fn(),
}));

const TODAY = "2026-10-23";
const FAILED = "沒有成功，請稍後再試。";

/** A promise plus the function that settles it. */
function deferred() {
  let resolve!: () => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("Settings", () => {
  const onClose = vi.fn();

  beforeEach(() => {
    vi.mocked(fetchExport).mockReset();
    vi.mocked(deleteAccount).mockReset();
    vi.mocked(saveFile).mockReset();
    vi.mocked(getMe).mockReset();
    // Most tests do not care who is signed in; the lookup never settles.
    vi.mocked(getMe).mockReturnValue(new Promise<MeResponse>(() => {}));
    onClose.mockReset();
    vi.mocked(getDataShare)
      .mockReset()
      .mockResolvedValue({ coach: null, granted: false, grantedAt: null });
  });

  const renderSettings = () =>
    render(<Settings today={TODAY} onClose={onClose} onFatal={vi.fn()} />);

  describe("role rows", () => {
    const me = (role: MeResponse["role"], isAdmin: boolean) =>
      vi.mocked(getMe).mockResolvedValue({ displayName: "x", role, isAdmin });

    it("offers a user the application", async () => {
      me("user", false);
      renderSettings();
      expect(
        await screen.findByRole("link", { name: "申請成為教練" }),
      ).toHaveAttribute("href", "/apply");
      expect(screen.queryByRole("link", { name: "教練審核" })).toBeNull();
    });

    it("shows a coach neither row", async () => {
      me("coach", false);
      renderSettings();
      await waitFor(() => expect(getMe).toHaveBeenCalled());
      await Promise.resolve();
      expect(screen.queryByRole("link", { name: "申請成為教練" })).toBeNull();
      expect(screen.queryByRole("link", { name: "教練審核" })).toBeNull();
    });

    it("shows an admin coach the review row", async () => {
      me("coach", true);
      renderSettings();
      expect(
        await screen.findByRole("link", { name: "教練審核" }),
      ).toHaveAttribute("href", "/admin");
      expect(screen.queryByRole("link", { name: "申請成為教練" })).toBeNull();
    });

    it("shows an admin user both rows", async () => {
      me("user", true);
      renderSettings();
      expect(
        await screen.findByRole("link", { name: "教練審核" }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("link", { name: "申請成為教練" }),
      ).toBeInTheDocument();
    });

    it("hides both rows when the lookup fails", async () => {
      vi.mocked(getMe).mockRejectedValue(new Error("boom"));
      renderSettings();
      await waitFor(() => expect(getMe).toHaveBeenCalled());
      await Promise.resolve();
      expect(screen.queryByRole("link", { name: "申請成為教練" })).toBeNull();
      expect(screen.getByRole("link", { name: "約課" })).toBeInTheDocument();
    });
  });

  it("has a 約課 link to /bookings", () => {
    renderSettings();
    expect(screen.getByRole("link", { name: "約課" })).toHaveAttribute(
      "href",
      "/bookings",
    );
  });

  it("links profile to step 1 and targets to the profile page", () => {
    renderSettings();
    expect(screen.getByRole("link", { name: /個人檔案/ })).toHaveAttribute(
      "href",
      "/profile?step=1",
    );
    expect(screen.getByRole("link", { name: /每日目標/ })).toHaveAttribute(
      "href",
      "/profile",
    );
  });

  it("shows the coach card between 我的資料 and 更多", async () => {
    vi.mocked(getDataShare).mockResolvedValue({
      coach: {
        name: "王教練",
        binding: { coachUserId: "coach", bindingVersion: "version" },
      },
      granted: false,
      grantedAt: null,
    });
    renderSettings();
    await screen.findByRole("switch", { name: "分享資料給王教練" });
    expect(
      screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent),
    ).toEqual(["我的資料", "教練", "更多", "關於"]);
  });

  it("stays usable when the share status cannot be loaded", async () => {
    vi.mocked(getDataShare).mockRejectedValue(new Error("boom"));
    renderSettings();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "讀取失敗，請稍後再試。",
    );
    expect(screen.getByRole("button", { name: "匯出我的資料" })).toBeEnabled();
    expect(screen.getByRole("link", { name: "約課" })).toBeInTheDocument();
  });

  it("links the terms and privacy pages", () => {
    renderSettings();
    expect(screen.getByRole("link", { name: "服務條款" })).toHaveAttribute(
      "href",
      "/terms.html",
    );
    expect(screen.getByRole("link", { name: "隱私權政策" })).toHaveAttribute(
      "href",
      "/privacy.html",
    );
  });

  it("links templates to the workout page; nothing is coming soon", () => {
    renderSettings();
    expect(screen.getByRole("link", { name: /訓練範本/ })).toHaveAttribute(
      "href",
      "/workout",
    );
    expect(screen.queryByText("即將推出")).not.toBeInTheDocument();
    for (const name of ["匯出我的資料", "刪除我的所有資料"]) {
      const item = screen.getByRole("button", { name });
      expect(item).toBeEnabled();
      expect(item).not.toHaveTextContent("即將推出");
    }
  });

  it("exports and saves the file", async () => {
    vi.mocked(fetchExport).mockResolvedValue({
      fileName: "gym-coach-export-2026-10-23.json",
      json: "{}",
    });
    renderSettings();
    fireEvent.click(screen.getByRole("button", { name: "匯出我的資料" }));
    await waitFor(() =>
      expect(saveFile).toHaveBeenCalledWith(
        "gym-coach-export-2026-10-23.json",
        "{}",
      ),
    );
    expect(fetchExport).toHaveBeenCalledWith(TODAY);
    expect(screen.queryByText(FAILED)).not.toBeInTheDocument();
  });

  it("disables export while it runs and shows a failure", async () => {
    const pending = deferred();
    vi.mocked(fetchExport).mockReturnValue(
      pending.promise.then(() => ({ fileName: "x", json: "" })),
    );
    renderSettings();
    const button = screen.getByRole("button", { name: "匯出我的資料" });
    fireEvent.click(button);
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(fetchExport).toHaveBeenCalledTimes(1);
    pending.reject(new Error("boom"));
    expect(await screen.findByRole("alert")).toHaveTextContent(FAILED);
    expect(button).toBeEnabled();
    expect(saveFile).not.toHaveBeenCalled();
  });

  it("asks before deleting; cancel goes back without deleting", () => {
    renderSettings();
    fireEvent.click(screen.getByRole("button", { name: "刪除我的所有資料" }));
    expect(
      screen.getByRole("heading", { name: "確定要刪除所有資料嗎？" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "你的個人檔案、身體數據、訓練、飲食、AI 對話都會刪除，無法復原。7 天內會完全清除。",
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(screen.getByRole("heading", { name: "設定" })).toBeInTheDocument();
    expect(deleteAccount).not.toHaveBeenCalled();
  });

  it("deletes once, then shows the result and closes", async () => {
    const pending = deferred();
    vi.mocked(deleteAccount).mockReturnValue(pending.promise);
    renderSettings();
    fireEvent.click(screen.getByRole("button", { name: "刪除我的所有資料" }));
    const confirm = screen.getByRole("button", { name: "確認刪除" });
    fireEvent.click(confirm);
    expect(confirm).toBeDisabled();
    fireEvent.click(confirm);
    expect(deleteAccount).toHaveBeenCalledTimes(1);
    pending.resolve();
    expect(
      await screen.findByRole("heading", { name: "資料已刪除" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("之後再傳訊息給教練，會從頭開始。"),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "關閉" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("shows a failure and lets the user try again", async () => {
    vi.mocked(deleteAccount)
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce(undefined);
    renderSettings();
    fireEvent.click(screen.getByRole("button", { name: "刪除我的所有資料" }));
    fireEvent.click(screen.getByRole("button", { name: "確認刪除" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(FAILED);
    const confirm = screen.getByRole("button", { name: "確認刪除" });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    expect(
      await screen.findByRole("heading", { name: "資料已刪除" }),
    ).toBeInTheDocument();
    expect(deleteAccount).toHaveBeenCalledTimes(2);
  });
});
