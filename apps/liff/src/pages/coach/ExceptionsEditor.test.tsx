import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiHttpError } from "../../api";
import { addException, deleteException, getExceptions } from "../../coachApi";
import { ExceptionsEditor } from "./ExceptionsEditor";

vi.mock("../../coachApi", () => ({
  getExceptions: vi.fn(),
  addException: vi.fn(),
  deleteException: vi.fn(),
}));

describe("ExceptionsEditor", () => {
  const onFatal = vi.fn();

  beforeEach(() => {
    for (const fn of [getExceptions, addException, deleteException])
      vi.mocked(fn).mockReset();
    onFatal.mockReset();
    vi.mocked(getExceptions).mockResolvedValue({ exceptions: [] });
  });

  const renderEditor = async () => {
    render(<ExceptionsEditor onFatal={onFatal} />);
    await screen.findByRole("button", { name: "新增" });
  };
  const setDate = (value: string) =>
    fireEvent.change(screen.getByLabelText("日期"), { target: { value } });

  it("adds a full-day exception and lists it as 「12/24（四）整天」", async () => {
    vi.mocked(addException).mockResolvedValue({
      exception: {
        id: "x1",
        date: "2026-12-24",
        startTime: null,
        endTime: null,
      },
      conflicts: [],
    });
    await renderEditor();
    setDate("2026-12-24");
    fireEvent.click(screen.getByRole("button", { name: "新增" }));
    expect(await screen.findByText("12/24（四）整天")).toBeTruthy();
    expect(addException).toHaveBeenCalledWith({ date: "2026-12-24" });
  });

  it("adds a partial exception with times when 整天 is off", async () => {
    vi.mocked(addException).mockResolvedValue({
      exception: {
        id: "x2",
        date: "2026-12-24",
        startTime: "19:00",
        endTime: "20:00",
      },
      conflicts: [],
    });
    await renderEditor();
    expect(screen.queryByLabelText("開始時間")).toBeNull();
    fireEvent.click(screen.getByRole("switch", { name: "整天" }));
    setDate("2026-12-24");
    fireEvent.change(screen.getByLabelText("開始時間"), {
      target: { value: "19:00" },
    });
    fireEvent.change(screen.getByLabelText("結束時間"), {
      target: { value: "20:00" },
    });
    fireEvent.click(screen.getByRole("button", { name: "新增" }));
    expect(await screen.findByText("12/24（四）19:00–20:00")).toBeTruthy();
    expect(addException).toHaveBeenCalledWith({
      date: "2026-12-24",
      startTime: "19:00",
      endTime: "20:00",
    });
  });

  it("deletes an exception", async () => {
    vi.mocked(getExceptions).mockResolvedValue({
      exceptions: [
        { id: "x1", date: "2026-12-24", startTime: null, endTime: null },
      ],
    });
    vi.mocked(deleteException).mockResolvedValue(undefined);
    render(<ExceptionsEditor onFatal={onFatal} />);
    fireEvent.click(
      await screen.findByRole("button", { name: "刪除 12/24（四）整天" }),
    );
    await waitFor(() =>
      expect(screen.queryByText("12/24（四）整天")).toBeNull(),
    );
    expect(deleteException).toHaveBeenCalledWith("x1");
  });

  it("shows the affected-bookings card when addException returns conflicts", async () => {
    vi.mocked(addException).mockResolvedValue({
      exception: {
        id: "x1",
        date: "2026-12-24",
        startTime: null,
        endTime: null,
      },
      conflicts: [
        {
          id: "b1",
          studentName: "王小明",
          startsAt: "2026-12-24T11:00:00Z",
          status: "pending",
        },
      ],
    });
    await renderEditor();
    setDate("2026-12-24");
    fireEvent.click(screen.getByRole("button", { name: "新增" }));
    expect(await screen.findByText("這天有 1 堂課受影響")).toBeTruthy();
    expect(screen.getByText("12/24（四）19:00 王小明")).toBeTruthy();
  });

  it("when loading fails, shows error + reload instead of an empty list; reload recovers", async () => {
    vi.mocked(getExceptions).mockRejectedValueOnce(new ApiHttpError(500));
    render(<ExceptionsEditor onFatal={onFatal} />);
    expect((await screen.findByRole("alert")).textContent).toBe(
      "讀取失敗，請稍後再試。",
    );
    expect(screen.queryByRole("button", { name: "新增" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "重新載入" }));
    await screen.findByRole("button", { name: "新增" });
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
