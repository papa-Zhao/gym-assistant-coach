import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Consent } from "./Consent";

const button = () =>
  screen.getByRole("button", { name: "我已滿 18 歲，同意並開始" });

describe("Consent", () => {
  it("links both documents", () => {
    render(<Consent onAccept={vi.fn()} />);
    expect(screen.getByRole("link", { name: "服務條款" })).toHaveAttribute(
      "href",
      "/terms.html",
    );
    expect(screen.getByRole("link", { name: "隱私權政策" })).toHaveAttribute(
      "href",
      "/privacy.html",
    );
  });

  it("accepts once and stays busy while the parent swaps the page", async () => {
    const onAccept = vi
      .fn()
      .mockResolvedValue({ kind: "ready", displayName: "小明" });
    render(<Consent onAccept={onAccept} />);
    fireEvent.click(button());
    expect(button()).toBeDisabled();
    await vi.waitFor(() => expect(onAccept).toHaveBeenCalledOnce());
    expect(button()).toBeDisabled();
  });

  it("shows a retryable error on failure", async () => {
    const onAccept = vi.fn().mockResolvedValue({ kind: "failed" });
    render(<Consent onAccept={onAccept} />);
    fireEvent.click(button());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "沒有成功，請稍後再試。",
    );
    expect(button()).toBeEnabled();
  });

  it("asks for a reload when the terms changed", async () => {
    const onAccept = vi.fn().mockResolvedValue({ kind: "stale" });
    render(<Consent onAccept={onAccept} />);
    fireEvent.click(button());
    expect(await screen.findByRole("alert")).toHaveTextContent("條款剛更新");
    expect(
      screen.queryByRole("button", { name: "我已滿 18 歲，同意並開始" }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "重新整理" }),
    ).toBeInTheDocument();
  });
});
