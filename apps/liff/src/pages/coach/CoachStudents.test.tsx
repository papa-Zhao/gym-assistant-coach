import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { CoachStudent } from "@gac/shared";
import { CoachStudents } from "./CoachStudents";

vi.mock("qrcode", () => ({
  default: { toString: vi.fn(async () => "<svg></svg>") },
}));

const student = (over: Partial<CoachStudent>): CoachStudent => ({
  userId: "u1",
  displayName: "林小美",
  linkedAt: "2026-11-05T02:00:00Z",
  dataShared: true,
  unreadComments: 0,
  ...over,
});

describe("CoachStudents", () => {
  it("shows new comments under the name only for students that have them", () => {
    render(
      <CoachStudents
        students={[
          student({ userId: "u1", displayName: "林小美", unreadComments: 2 }),
          student({
            userId: "u2",
            displayName: "王思涵",
            dataShared: false,
            unreadComments: 0,
          }),
        ]}
        inviteLink="https://liff.line.me/L/join?code=C"
        onRotate={vi.fn()}
        onOpen={vi.fn()}
      />,
    );
    const line = screen.getByText("2 則新留言");
    expect(line.closest(".student-row")).toHaveTextContent("林小美");
    expect(line.querySelector(".comment-dot")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(screen.getAllByText(/則新留言/)).toHaveLength(1);
    // The name stays the button's whole name; the line describes it.
    expect(
      screen.getByRole("button", { name: "林小美" }),
    ).toHaveAccessibleDescription("2 則新留言");
    expect(screen.getByRole("button", { name: "王思涵" })).not.toHaveAttribute(
      "aria-describedby",
    );
    // Only the share badge is on the right; no join date.
    expect(screen.queryByText(/加入於/)).toBeNull();
    expect(screen.getByText("未分享")).toBeInTheDocument();
  });
});
