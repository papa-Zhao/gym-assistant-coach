// ISO-8601 with an explicit offset; Date.parse alone also accepts "12345".
export const INSTANT_PATTERN =
  "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}(:\\d{2}(\\.\\d+)?)?(Z|[+-]\\d{2}:\\d{2})$";

/** Parseable, on a :00 or :30 mark, with no seconds or milliseconds. */
export function isSlotStart(value: string): boolean {
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return false;
  const d = new Date(ms);
  return (
    (d.getUTCMinutes() === 0 || d.getUTCMinutes() === 30) &&
    d.getUTCSeconds() === 0 &&
    d.getUTCMilliseconds() === 0
  );
}
