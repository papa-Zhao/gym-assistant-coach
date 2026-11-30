import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiHttpError } from "../../api";
import { getRules, saveRules } from "../../coachApi";
import { WeeklyRulesEditor } from "./WeeklyRulesEditor";

vi.mock("../../coachApi", () => ({
  getRules: vi.fn(),
  saveRules: vi.fn(),
}));

describe("WeeklyRulesEditor", () => {
  const onFatal = vi.fn();

  beforeEach(() => {
    vi.mocked(getRules).mockReset();
    vi.mocked(saveRules).mockReset();
    onFatal.mockReset();
    vi.mocked(getRules).mockResolvedValue({
      rules: [
        { weekday: 0, startTime: "09:00", endTime: "12:00" },
        { weekday: 1, startTime: "19:00", endTime: "22:00" },
      ],
      conflicts: [],
    });
  });

  const renderEditor = () => render(<WeeklyRulesEditor onFatal={onFatal} />);

  it("shows existing rules per weekday with Monday first and Sunday last", async () => {
    renderEditor();
    await screen.findByRole("button", { name: "儲存每週時段" });
    const rows = screen.getAllByRole("listitem");
    expect(rows).toHaveLength(7);
    expect(within(rows[0]!).getByText("週一")).toBeTruthy();
    expect(within(rows[6]!).getByText("週日")).toBeTruthy();
    expect(within(rows[0]!).getByLabelText("週一 開始時間 1")).toHaveProperty(
      "value",
      "19:00",
    );
    expect(within(rows[6]!).getByLabelText("週日 結束時間 1")).toHaveProperty(
      "value",
      "12:00",
    );
  });

  it("adds a 19:00–22:00 segment and saves the whole week via saveRules", async () => {
    vi.mocked(saveRules).mockResolvedValue({ rules: [], conflicts: [] });
    renderEditor();
    await screen.findByRole("button", { name: "儲存每週時段" });
    const tuesday = screen.getAllByRole("listitem")[1]!;
    fireEvent.click(within(tuesday).getByRole("button", { name: "＋ 加一段" }));
    fireEvent.click(screen.getByRole("button", { name: "儲存每週時段" }));
    expect(await screen.findByText("已儲存")).toBeTruthy();
    expect(saveRules).toHaveBeenCalledWith([
      { weekday: 0, startTime: "09:00", endTime: "12:00" },
      { weekday: 1, startTime: "19:00", endTime: "22:00" },
      { weekday: 2, startTime: "19:00", endTime: "22:00" },
    ]);
  });

  it("blocks saving overlapping segments with the validation message and does not call saveRules", async () => {
    renderEditor();
    await screen.findByRole("button", { name: "儲存每週時段" });
    const monday = screen.getAllByRole("listitem")[0]!;
    fireEvent.click(within(monday).getByRole("button", { name: "＋ 加一段" }));
    fireEvent.click(screen.getByRole("button", { name: "儲存每週時段" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "時段有重疊，或短於 1 小時，請調整",
    );
    expect(saveRules).not.toHaveBeenCalled();
  });

  it("when loading fails, shows error + reload and no editor or save button; reload recovers", async () => {
    vi.mocked(getRules).mockRejectedValueOnce(new ApiHttpError(500));
    renderEditor();
    expect((await screen.findByRole("alert")).textContent).toBe(
      "讀取失敗，請稍後再試。",
    );
    expect(screen.queryByRole("button", { name: "儲存每週時段" })).toBeNull();
    expect(screen.queryByRole("button", { name: "＋ 加一段" })).toBeNull();
    expect(saveRules).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "重新載入" }));
    await screen.findByRole("button", { name: "儲存每週時段" });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(getRules).toHaveBeenCalledTimes(2);
  });

  it("shows the max-segments message when over 30 segments", async () => {
    renderEditor();
    await screen.findByRole("button", { name: "儲存每週時段" });
    const monday = screen.getAllByRole("listitem")[0]!;
    for (let i = 0; i < 29; i++)
      fireEvent.click(
        within(monday).getByRole("button", { name: "＋ 加一段" }),
      );
    fireEvent.click(screen.getByRole("button", { name: "儲存每週時段" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "最多 30 段時段",
    );
    expect(saveRules).not.toHaveBeenCalled();
  });

  it("shows the conflicts card after save when conflicts are returned", async () => {
    vi.mocked(saveRules).mockResolvedValue({
      rules: [],
      conflicts: [
        {
          id: "b1",
          studentName: "王小明",
          startsAt: "2026-12-03T11:00:00Z",
          status: "confirmed",
        },
      ],
    });
    renderEditor();
    await screen.findByRole("button", { name: "儲存每週時段" });
    fireEvent.click(screen.getByRole("button", { name: "儲存每週時段" }));
    expect(
      await screen.findByText("以下 1 堂學員自己約的課不在新時段內"),
    ).toBeTruthy();
    expect(screen.getByText("12/3（四）19:00 王小明")).toBeTruthy();
    expect(
      screen.getByText("課程不會自動取消，需要的話請到行程頁處理"),
    ).toBeTruthy();
  });

  it("delete button aria-label names weekday and range", async () => {
    renderEditor();
    fireEvent.click(
      await screen.findByRole("button", { name: "刪除週一 19:00–22:00" }),
    );
    expect(
      screen.queryByRole("button", { name: "刪除週一 19:00–22:00" }),
    ).toBeNull();
  });

  it("explains when there are no segments", async () => {
    vi.mocked(getRules).mockResolvedValue({ rules: [], conflicts: [] });
    renderEditor();
    expect(
      await screen.findByText("還沒設定時段，學員看不到可以預約的空檔"),
    ).toBeTruthy();
  });
});
