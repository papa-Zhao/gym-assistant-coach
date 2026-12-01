import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { CoachApplicationResponse } from "@gac/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiHttpError, AuthExpiredError } from "../api";
import { getApplication, submitApplication } from "../applicationApi";
import { Apply } from "./Apply";

vi.mock("../applicationApi", () => ({
  getApplication: vi.fn(),
  submitApplication: vi.fn(),
}));

const INPUT = {
  fullName: "王小明",
  gym: "World Gym 中山店",
  intro: "五年經驗",
};
const NONE: CoachApplicationResponse = {
  status: "none",
  application: null,
  rejectReason: null,
};
const PENDING: CoachApplicationResponse = {
  status: "pending",
  application: INPUT,
  rejectReason: null,
};

describe("Apply", () => {
  const onFatal = vi.fn();

  beforeEach(() => {
    vi.mocked(getApplication).mockReset();
    vi.mocked(submitApplication).mockReset();
    onFatal.mockReset();
  });

  const renderApply = () => render(<Apply onFatal={onFatal} />);
  const fill = (values = INPUT) => {
    fireEvent.change(screen.getByLabelText("姓名"), {
      target: { value: values.fullName },
    });
    fireEvent.change(screen.getByLabelText("任教場館"), {
      target: { value: values.gym },
    });
    fireEvent.change(screen.getByLabelText("簡介"), {
      target: { value: values.intro },
    });
  };

  it("shows an empty form with the privacy note", async () => {
    vi.mocked(getApplication).mockResolvedValue(NONE);
    renderApply();
    expect(
      await screen.findByRole("heading", { name: "申請成為教練" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("姓名")).toHaveValue("");
    expect(screen.getByLabelText("姓名")).toHaveAttribute("maxLength", "30");
    expect(screen.getByLabelText("任教場館")).toHaveAttribute(
      "maxLength",
      "50",
    );
    expect(screen.getByLabelText("簡介")).toHaveAttribute("maxLength", "500");
    expect(
      screen.getByText("這些資料只給管理員審核用，刪除帳號時一併刪除"),
    ).toBeInTheDocument();
  });

  it("disables submit while a field is blank", async () => {
    vi.mocked(getApplication).mockResolvedValue(NONE);
    renderApply();
    await screen.findByLabelText("姓名");
    fill({ ...INPUT, gym: "   " });
    expect(screen.getByRole("button", { name: "送出申請" })).toBeDisabled();
    fill();
    expect(screen.getByRole("button", { name: "送出申請" })).toBeEnabled();
  });

  it("submits and shows the pending view", async () => {
    vi.mocked(getApplication).mockResolvedValue(NONE);
    vi.mocked(submitApplication).mockResolvedValue(PENDING);
    renderApply();
    await screen.findByLabelText("姓名");
    fill();
    fireEvent.click(screen.getByRole("button", { name: "送出申請" }));
    expect(await screen.findByText("審核中")).toBeInTheDocument();
    expect(submitApplication).toHaveBeenCalledWith(INPUT);
    expect(screen.getByText("World Gym 中山店")).toBeInTheDocument();
    expect(screen.queryByLabelText("姓名")).toBeNull();
  });

  it("shows a pending application read-only", async () => {
    vi.mocked(getApplication).mockResolvedValue(PENDING);
    renderApply();
    expect(await screen.findByText("審核中")).toBeInTheDocument();
    expect(screen.getByText("五年經驗")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows the reason and prefills the form after a rejection", async () => {
    vi.mocked(getApplication).mockResolvedValue({
      status: "rejected",
      application: INPUT,
      rejectReason: "請補場館",
    });
    renderApply();
    expect(await screen.findByText("申請沒有通過")).toBeInTheDocument();
    expect(screen.getByText("原因：請補場館")).toBeInTheDocument();
    expect(screen.getByLabelText("簡介")).toHaveValue("五年經驗");
    expect(screen.getByRole("button", { name: "重新送出" })).toBeEnabled();
  });

  it("links a coach to the coach page without a form", async () => {
    vi.mocked(getApplication).mockResolvedValue({
      status: "approved",
      application: null,
      rejectReason: null,
    });
    renderApply();
    expect(await screen.findByText("你已經是教練")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "打開教練頁" })).toHaveAttribute(
      "href",
      "/coach",
    );
    expect(screen.queryByLabelText("姓名")).toBeNull();
  });

  it("keeps the input when sending fails", async () => {
    vi.mocked(getApplication).mockResolvedValue(NONE);
    vi.mocked(submitApplication).mockRejectedValue(new ApiHttpError(500));
    renderApply();
    await screen.findByLabelText("姓名");
    fill();
    fireEvent.click(screen.getByRole("button", { name: "送出申請" }));
    expect(
      await screen.findByText("沒有成功，請稍後再試。"),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("簡介")).toHaveValue("五年經驗");
  });

  it("reloads the status on 409", async () => {
    vi.mocked(getApplication)
      .mockResolvedValueOnce(NONE)
      .mockResolvedValueOnce(PENDING);
    vi.mocked(submitApplication).mockRejectedValue(new ApiHttpError(409));
    renderApply();
    await screen.findByLabelText("姓名");
    fill();
    fireEvent.click(screen.getByRole("button", { name: "送出申請" }));
    expect(await screen.findByText("審核中")).toBeInTheDocument();
    expect(getApplication).toHaveBeenCalledTimes(2);
  });

  it("hands a load failure to onFatal", async () => {
    const err = new ApiHttpError(500);
    vi.mocked(getApplication).mockRejectedValue(err);
    renderApply();
    await waitFor(() => expect(onFatal).toHaveBeenCalledWith(err));
  });

  it("hands an expired session on submit to onFatal", async () => {
    const err = new AuthExpiredError();
    vi.mocked(getApplication).mockResolvedValue(NONE);
    vi.mocked(submitApplication).mockRejectedValue(err);
    renderApply();
    await screen.findByLabelText("姓名");
    fill();
    fireEvent.click(screen.getByRole("button", { name: "送出申請" }));
    await waitFor(() => expect(onFatal).toHaveBeenCalledWith(err));
  });
});
