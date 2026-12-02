import type { ThreadSummary } from "@gac/shared";
import {
  addCoachRecordComment,
  deleteCoachComment,
  getCoachRecordThread,
  type RecordKind,
} from "../../commentApi";
import { RecordComments } from "../../components/RecordComments";
import type { ReportError } from "./StudentDetail";

/**
 * Adapts the detail page's `report` to a comment thread's: true when the
 * page handled the error (unshared, unlinked, expired session).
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

interface CoachRecordCommentsProps {
  studentId: string;
  studentName: string;
  kind: RecordKind;
  id: string;
  /** Names the record, e.g. 「午餐」. */
  title: string;
  /** The composer label, e.g. 「回覆這一餐」. */
  replyLabel: string;
  summary: ThreadSummary | undefined;
  open: boolean;
  onToggle: () => void;
  report: ReportError;
}

/** The coach's thread on one of the student's meals or sessions. */
export function CoachRecordComments({
  studentId,
  studentName,
  kind,
  id,
  title,
  replyLabel,
  summary,
  open,
  onToggle,
  report,
}: CoachRecordCommentsProps) {
  return (
    <RecordComments
      summary={summary}
      open={open}
      onToggle={onToggle}
      load={() => getCoachRecordThread(studentId, kind, id)}
      send={(body) => addCoachRecordComment(studentId, kind, id, body)}
      remove={(commentId) => deleteCoachComment(studentId, commentId)}
      report={handledBy(report)}
      label={`${title}的留言`}
      composerLabel={replyLabel}
      theirName={studentName}
      otherParty="學員"
      empty={<p className="muted">還沒有留言。</p>}
    />
  );
}
