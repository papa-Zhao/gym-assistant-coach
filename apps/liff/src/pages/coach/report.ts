import { isNotFound } from "../../api";
import { getStudentPrograms } from "../../coachApi";
import type { Recovery, ThreadOp } from "../../components/CommentThread";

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

/**
 * A coach thread's `recover`. The API answers 404 `not_found` both when the
 * student is unlinked and when the record or comment is gone, so a 404 is
 * checked against the link: the student's program list needs only the link,
 * changes nothing and writes no access log. Unlinked goes to `report` (the
 * detail page closes); linked means the record or comment is gone. The notes
 * cannot be gone while linked, so there only a deleted comment is recovered.
 */
export function recoverUnlessUnlinked(
  studentId: string,
  thread: "record" | "notes",
): (err: unknown, op: ThreadOp) => Promise<Recovery> {
  return async (err, op) => {
    if (!isNotFound(err)) return "report";
    try {
      await getStudentPrograms(studentId);
    } catch (probe) {
      return isNotFound(probe) ? "report" : "failed";
    }
    if (op === "remove") return "removed";
    return thread === "record" ? "gone" : "failed";
  };
}
