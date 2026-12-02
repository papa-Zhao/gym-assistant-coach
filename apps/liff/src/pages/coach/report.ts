/**
 * Reports a failed load. A 403 and an unlink 404 are handled by the detail
 * page and an expired session is fatal; anything else goes to `soft`, which
 * shows it inline.
 */
export type ReportError = (err: unknown, soft: () => void) => void;

/**
 * Adapts `report` to a comment thread's: true when the page handled the
 * error (unshared, unlinked, expired session). Relies on `report` calling
 * `soft` synchronously, before it returns, for errors it leaves to the caller.
 */
export function handledBy(report: ReportError): (err: unknown) => boolean {
  return (err) => {
    let handled = true;
    report(err, () => {
      handled = false;
    });
    return handled;
  };
}
