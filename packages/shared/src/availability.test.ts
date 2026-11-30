import { describe, expect, it } from "vitest";
import { addDays } from "./metrics";
import {
  computeSlots,
  rangeCoveredByRules,
  taipeiInstant,
  timeOptions,
  validateRules,
  weekdayOf,
  MAX_RULES,
  type WeeklyRule,
} from "./availability";

const TUE = 2; // 2026-12-01 is Tuesday
const NOW = new Date("2026-12-01T01:00:00Z"); // Taipei 09:00 Tue
const rule = (
  weekday: number,
  startTime: string,
  endTime: string,
): WeeklyRule => ({
  weekday,
  startTime,
  endTime,
});
const base = {
  exceptions: [],
  busy: [],
  from: "2026-12-01",
  to: "2026-12-01",
  now: NOW,
};

describe("date helpers", () => {
  it("taipeiInstant treats input as +08:00 and 24:00 as next day 00:00", () => {
    expect(new Date(taipeiInstant("2026-12-03", "19:00")).toISOString()).toBe(
      "2026-12-03T11:00:00.000Z",
    );
    expect(new Date(taipeiInstant("2026-12-03", "24:00")).toISOString()).toBe(
      "2026-12-03T16:00:00.000Z",
    );
  });
  it("weekdayOf: 2026-12-06 is Sunday (0)", () => {
    expect(weekdayOf("2026-12-06")).toBe(0);
  });
  it("addDays crosses month boundaries", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-12-01", -1)).toBe("2026-11-30");
  });
  it("timeOptions runs 05:00..24:00 in 30-min steps", () => {
    const o = timeOptions();
    expect(o[0]).toBe("05:00");
    expect(o.at(-1)).toBe("24:00");
    expect(o).toHaveLength(39);
  });
});

describe("validateRules", () => {
  it("accepts valid and back-to-back rules", () => {
    expect(
      validateRules([rule(1, "09:00", "10:00"), rule(1, "10:00", "12:00")]),
    ).toBe("ok");
    expect(validateRules([])).toBe("ok");
    expect(validateRules([rule(1, "22:00", "24:00")])).toBe("ok");
  });
  it("rejects bad format, non-30-min, <60 min, overlap, too many", () => {
    expect(validateRules([rule(1, "9:00", "10:00")])).toBe("invalid");
    expect(validateRules([rule(1, "09:15", "10:30")])).toBe("invalid");
    expect(validateRules([rule(1, "04:30", "06:00")])).toBe("invalid");
    expect(validateRules([rule(1, "09:00", "24:30")])).toBe("invalid");
    expect(validateRules([rule(1, "09:00", "09:30")])).toBe("invalid");
    expect(validateRules([rule(1, "09:60", "11:00")])).toBe("invalid");
    expect(validateRules([rule(1, "20:00", "22:90")])).toBe("invalid");
    expect(validateRules([rule(1, "22:00", "24:30")])).toBe("invalid");
    expect(validateRules([rule(7, "09:00", "10:00")])).toBe("invalid");
    expect(
      validateRules([rule(1, "09:00", "11:00"), rule(1, "10:00", "12:00")]),
    ).toBe("invalid");
    const many = Array.from({ length: MAX_RULES + 1 }, (_, i) =>
      rule(
        i % 7,
        i < 7
          ? "05:00"
          : i < 14
            ? "08:00"
            : i < 21
              ? "11:00"
              : i < 28
                ? "14:00"
                : "17:00",
        i < 7
          ? "07:00"
          : i < 14
            ? "10:00"
            : i < 21
              ? "13:00"
              : i < 28
                ? "16:00"
                : "19:00",
      ),
    );
    expect(validateRules(many)).toBe("invalid");
  });
});

describe("computeSlots", () => {
  it("cuts 19:00–21:30 into 19:00 and 20:00", () => {
    expect(
      computeSlots({ ...base, rules: [rule(TUE, "19:00", "21:30")] }),
    ).toEqual(["2026-12-01T11:00:00.000Z", "2026-12-01T12:00:00.000Z"]);
  });
  it("cuts 22:00–24:00 into 22:00 and 23:00", () => {
    expect(
      computeSlots({ ...base, rules: [rule(TUE, "22:00", "24:00")] }),
    ).toEqual(["2026-12-01T14:00:00.000Z", "2026-12-01T15:00:00.000Z"]);
  });
  it("drops slots starting before now + 2h", () => {
    const now = new Date("2026-12-01T09:30:00Z"); // Taipei 17:30
    expect(
      computeSlots({ ...base, now, rules: [rule(TUE, "18:00", "21:00")] }),
    ).toEqual(["2026-12-01T12:00:00.000Z"]);
  });
  it("keeps a slot starting exactly at now + 2h", () => {
    const now = new Date("2026-12-01T09:00:00Z"); // Taipei 17:00 → cutoff 19:00
    expect(
      computeSlots({ ...base, now, rules: [rule(TUE, "19:00", "20:00")] }),
    ).toEqual(["2026-12-01T11:00:00.000Z"]);
  });
  it("uses the Taipei date, not UTC, for 'today'", () => {
    const now = new Date("2026-12-01T15:30:00Z"); // Taipei 12/1 23:30
    // Window 12/1..12/2: nothing on 12/1 (daytime already passed), 12/2 comes from Wednesday rules.
    const slots = computeSlots({
      ...base,
      now,
      to: "2026-12-02",
      rules: [rule(TUE, "05:00", "24:00"), rule(3, "10:00", "11:00")],
    });
    expect(slots).toEqual(["2026-12-02T02:00:00.000Z"]);
  });
  it("full-day exception removes the whole day", () => {
    const exceptions = [
      { id: "e1", date: "2026-12-01", startTime: null, endTime: null },
    ];
    expect(
      computeSlots({
        ...base,
        exceptions,
        rules: [rule(TUE, "19:00", "21:00")],
      }),
    ).toEqual([]);
  });
  it("partial exception removes only overlapping slots", () => {
    const exceptions = [
      { id: "e1", date: "2026-12-01", startTime: "19:30", endTime: "20:00" },
    ];
    expect(
      computeSlots({
        ...base,
        exceptions,
        rules: [rule(TUE, "19:00", "21:00")],
      }),
    ).toEqual(["2026-12-01T12:00:00.000Z"]);
  });
  it("busy ranges remove overlapping slots, back-to-back stays", () => {
    const busy = [
      { start: "2026-12-01T12:00:00.000Z", end: "2026-12-01T13:00:00.000Z" },
    ];
    expect(
      computeSlots({ ...base, busy, rules: [rule(TUE, "19:00", "22:00")] }),
    ).toEqual(["2026-12-01T11:00:00.000Z", "2026-12-01T13:00:00.000Z"]);
  });
  it("returns slots sorted across days", () => {
    const slots = computeSlots({
      ...base,
      to: "2026-12-02",
      rules: [
        rule(3, "10:00", "11:00"),
        rule(TUE, "19:00", "20:00"),
        rule(TUE, "13:00", "14:00"),
      ],
    });
    expect(slots).toEqual([
      "2026-12-01T05:00:00.000Z",
      "2026-12-01T11:00:00.000Z",
      "2026-12-02T02:00:00.000Z",
    ]);
  });
});

describe("rangeCoveredByRules", () => {
  const rules = [
    rule(TUE, "09:00", "11:00"),
    rule(TUE, "11:00", "13:00"),
    rule(TUE, "19:00", "20:00"),
  ];
  it("true inside one rule", () => {
    expect(
      rangeCoveredByRules(
        rules,
        "2026-12-01T11:00:00Z",
        "2026-12-01T12:00:00Z",
      ),
    ).toBe(true); // 19:00-20:00
  });
  it("true spanning two back-to-back rules", () => {
    expect(
      rangeCoveredByRules(
        rules,
        "2026-12-01T02:00:00Z",
        "2026-12-01T04:00:00Z",
      ),
    ).toBe(true); // 10:00-12:00
  });
  it("uses the Taipei date for the weekday (UTC Tue 16:30 is Taipei Wed 00:30)", () => {
    const s = "2026-12-01T16:30:00Z";
    const e = "2026-12-01T17:30:00Z";
    expect(rangeCoveredByRules([rule(3, "00:00", "02:00")], s, e)).toBe(true);
    expect(rangeCoveredByRules([rule(TUE, "00:00", "02:00")], s, e)).toBe(
      false,
    );
  });
  it("false outside, across a gap, or on another weekday", () => {
    expect(
      rangeCoveredByRules(
        rules,
        "2026-12-01T00:00:00Z",
        "2026-12-01T01:00:00Z",
      ),
    ).toBe(false); // 08:00-09:00
    expect(
      rangeCoveredByRules(
        rules,
        "2026-12-01T04:30:00Z",
        "2026-12-01T05:30:00Z",
      ),
    ).toBe(false); // 12:30-13:30
    expect(
      rangeCoveredByRules(
        rules,
        "2026-12-02T11:00:00Z",
        "2026-12-02T12:00:00Z",
      ),
    ).toBe(false);
  });
});
