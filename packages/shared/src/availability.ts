// Coach availability: pure slot computation. Taipei is fixed UTC+8 (no DST).
import { addDays } from "./metrics";
import { taipeiDate } from "./targets";

export const SLOT_MINUTES = 60;
export const BOOKING_WINDOW_DAYS = 14;
export const MIN_LEAD_MINUTES = 120;
export const TIME_STEP_MINUTES = 30;
export const MAX_RULES = 30;

const MINUTE_MS = 60_000;
const DAY_MIN = 24 * 60;
const FIRST_MIN = 5 * 60;

/** "HH:MM", "05:00".."24:00". */
export type HHMM = string;

export interface WeeklyRule {
  /** 0 = Sunday. */
  weekday: number;
  startTime: HHMM;
  endTime: HHMM;
}

/** Null start/end means the whole day is off. */
export interface AvailabilityException {
  id: string;
  date: string;
  startTime: HHMM | null;
  endTime: HHMM | null;
}

/** ISO instants. */
export interface BusyRange {
  start: string;
  end: string;
}

export interface ConflictBooking {
  id: string;
  studentName: string;
  startsAt: string;
  status: "pending" | "confirmed";
}

const HHMM_RE = /^(\d{2}):(\d{2})$/;

function toMinutes(time: HHMM): number | null {
  const m = HHMM_RE.exec(time);
  if (!m) return null;
  const hours = Number(m[1]);
  const minutes = Number(m[2]);
  if (minutes >= 60) return null;
  const mins = hours * 60 + minutes;
  return mins <= DAY_MIN ? mins : null;
}

/** Epoch ms of a Taipei date + time. "24:00" is the next day 00:00. */
export function taipeiInstant(date: string, time: HHMM): number {
  const mins = toMinutes(time);
  if (mins === null) return NaN;
  if (mins === DAY_MIN) return taipeiInstant(addDays(date, 1), "00:00");
  return Date.parse(`${date}T${time}:00+08:00`);
}

/** 0 = Sunday. */
export function weekdayOf(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/** "05:00", "05:30", ..., "24:00". */
export function timeOptions(): HHMM[] {
  const out: HHMM[] = [];
  for (let m = FIRST_MIN; m <= DAY_MIN; m += TIME_STEP_MINUTES) {
    out.push(
      `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`,
    );
  }
  return out;
}

export function validateRules(rules: WeeklyRule[]): "ok" | "invalid" {
  if (rules.length > MAX_RULES) return "invalid";
  const byDay = new Map<number, Array<[number, number]>>();
  for (const r of rules) {
    if (!Number.isInteger(r.weekday) || r.weekday < 0 || r.weekday > 6)
      return "invalid";
    const s = toMinutes(r.startTime);
    const e = toMinutes(r.endTime);
    if (s === null || e === null) return "invalid";
    if (
      s < FIRST_MIN ||
      s % TIME_STEP_MINUTES !== 0 ||
      e % TIME_STEP_MINUTES !== 0
    ) {
      return "invalid";
    }
    if (e - s < SLOT_MINUTES) return "invalid";
    const list = byDay.get(r.weekday) ?? [];
    list.push([s, e]);
    byDay.set(r.weekday, list);
  }
  for (const list of byDay.values()) {
    list.sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < list.length; i++) {
      const prev = list[i - 1];
      const cur = list[i];
      if (prev && cur && cur[0] < prev[1]) return "invalid";
    }
  }
  return "ok";
}

const overlaps = (aStart: number, aEnd: number, bStart: number, bEnd: number) =>
  aStart < bEnd && bStart < aEnd;

/** `rules` must already pass `validateRules` (no overlap/dedupe is done here). */
export function computeSlots(input: {
  rules: WeeklyRule[];
  exceptions: AvailabilityException[];
  busy: BusyRange[];
  /** Taipei dates, inclusive. */
  from: string;
  to: string;
  now: Date;
}): string[] {
  const { rules, exceptions, from, to, now } = input;
  const earliest = now.getTime() + MIN_LEAD_MINUTES * MINUTE_MS;
  const busy = input.busy.map(
    (b) => [Date.parse(b.start), Date.parse(b.end)] as const,
  );
  const slots: number[] = [];

  for (let date = from; date <= to; date = addDays(date, 1)) {
    const off = exceptions
      .filter((x) => x.date === date)
      .map((x) =>
        x.startTime === null || x.endTime === null
          ? ([
              taipeiInstant(date, "00:00"),
              taipeiInstant(date, "24:00"),
            ] as const)
          : ([
              taipeiInstant(date, x.startTime),
              taipeiInstant(date, x.endTime),
            ] as const),
      );
    const weekday = weekdayOf(date);
    for (const r of rules) {
      if (r.weekday !== weekday) continue;
      const end = taipeiInstant(date, r.endTime);
      for (
        let s = taipeiInstant(date, r.startTime);
        s + SLOT_MINUTES * MINUTE_MS <= end;
        s += SLOT_MINUTES * MINUTE_MS
      ) {
        const e = s + SLOT_MINUTES * MINUTE_MS;
        if (s < earliest) continue;
        if (off.some(([a, b]) => overlaps(s, e, a, b))) continue;
        if (busy.some(([a, b]) => overlaps(s, e, a, b))) continue;
        slots.push(s);
      }
    }
  }
  return slots.sort((a, b) => a - b).map((s) => new Date(s).toISOString());
}

/** True if the whole lesson sits inside one day's rules (back-to-back rules merge). */
export function rangeCoveredByRules(
  rules: WeeklyRule[],
  start: string,
  end: string,
): boolean {
  const s = Date.parse(start);
  const e = Date.parse(end);
  const date = taipeiDate(new Date(s));
  const merged: Array<[number, number]> = [];
  const today = rules
    .filter((r) => r.weekday === weekdayOf(date))
    .map(
      (r) =>
        [
          taipeiInstant(date, r.startTime),
          taipeiInstant(date, r.endTime),
        ] as const,
    )
    .sort((a, b) => a[0] - b[0]);
  for (const [a, b] of today) {
    const last = merged.at(-1);
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else merged.push([a, b]);
  }
  return merged.some(([a, b]) => s >= a && e <= b);
}
