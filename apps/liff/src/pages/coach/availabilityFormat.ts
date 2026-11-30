import { taipeiDate, weekdayOf } from "@gac/shared";

const WEEKDAY_CHARS = "日一二三四五六";

/** "2026-12-03" -> "12/3（四）". */
export function dateLabel(date: string): string {
  const [, m, d] = date.split("-");
  return `${Number(m)}/${Number(d)}（${WEEKDAY_CHARS[weekdayOf(date)]}）`;
}

/** UTC ISO instant -> "12/3（四）19:00" in Taipei time. */
export function bookingLabel(startsAt: string): string {
  const at = new Date(startsAt);
  const time = new Date(at.getTime() + 8 * 3_600_000)
    .toISOString()
    .slice(11, 16);
  return `${dateLabel(taipeiDate(at))}${time}`;
}
