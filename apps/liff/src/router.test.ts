import { describe, expect, it } from "vitest";
import { route } from "./router";

describe("route", () => {
  it.each([
    ["/profile", "profile"],
    ["/settings", "settings"],
    ["/records", "records"],
    ["/records/body", "body"],
    ["/records/workouts", "workouts"],
    ["/workout", "workout"],
    ["/meal", "meal"],
    ["/join", "join"],
    ["/x/coach", "coach"],
    ["/x/bookings", "bookings"],
    ["/x/comments", "comments"],
    ["/x/apply", "apply"],
    ["/x/admin", "admin"],
    ["/", "profile"],
    ["", "profile"],
    ["/unknown", "profile"],
    ["/settings/", "settings"],
  ] as const)("maps %s to %s", (pathname, expected) => {
    expect(route(pathname)).toBe(expected);
  });
});
