import { taipeiDate, weekdayOf } from "@gac/shared";

const WEEKDAY_CHARS = "日一二三四五六";

/** "2026-12-03" -> "12/3（四）". */
export function dateLabel(date: string): string {
  const [, m, d] = date.split("-");
  return `${Number(m)}/${Number(d)}（${WEEKDAY_CHARS[weekdayOf(date)]}）`;
}

/** UTC ISO instant -> "19:00" in Taipei time. */
export function timeLabel(startsAt: string): string {
  return new Date(Date.parse(startsAt) + 8 * 3_600_000)
    .toISOString()
    .slice(11, 16);
}

/** UTC ISO instant -> "12/3 19:00" in Taipei time. */
export function deadlineLabel(instant: string): string {
  const [, m, d] = taipeiDate(new Date(instant)).split("-");
  return `${Number(m)}/${Number(d)} ${timeLabel(instant)}`;
}

/** UTC ISO instant -> "12/3（四）19:00" in Taipei time. */
export function bookingLabel(startsAt: string): string {
  return `${dateLabel(taipeiDate(new Date(startsAt)))}${timeLabel(startsAt)}`;
}
