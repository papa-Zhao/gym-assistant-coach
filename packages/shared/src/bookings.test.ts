import { describe, expect, it } from "vitest";
import { COACH_INVITE_MAX_DAYS, inviteExpiresAt } from "./bookings";

describe("inviteExpiresAt", () => {
  const created = new Date("2026-12-01T10:00:00Z");

  it("is created+24h when the lesson is later", () => {
    expect(inviteExpiresAt(created, "2026-12-05T10:00:00Z")).toBe(
      "2026-12-02T10:00:00.000Z",
    );
  });

  it("is the lesson start when that comes first", () => {
    expect(inviteExpiresAt(created, "2026-12-01T18:00:00.000Z")).toBe(
      "2026-12-01T18:00:00.000Z",
    );
  });

  it("is created+24h when the lesson starts exactly then", () => {
    expect(inviteExpiresAt(created, "2026-12-02T10:00:00Z")).toBe(
      "2026-12-02T10:00:00.000Z",
    );
  });

  it("exposes the invite horizon", () => {
    expect(COACH_INVITE_MAX_DAYS).toBe(60);
  });
});
