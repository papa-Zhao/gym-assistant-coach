import {
  addStudentNote,
  deleteCoachComment,
  getStudentNotes,
} from "../../commentApi";
import { CommentThread } from "../../components/CommentThread";
import { Icon } from "../../components/Icon";
import { handledBy, recoverUnlessUnlinked, type ReportError } from "./report";

interface StudentNotesProps {
  studentId: string;
  studentName: string;
  report: ReportError;
}

/**
 * The coach's notes with the student: one thread, all of it, the composer
 * pinned to the bottom. Needs only the link, not the share grant.
 */
export function StudentNotes({
  studentId,
  studentName,
  report,
}: StudentNotesProps) {
  return (
    <section className="card student-notes">
      <CommentThread
        composer="bottom"
        load={() => getStudentNotes(studentId)}
        send={(body) => addStudentNote(studentId, body)}
        remove={(commentId) => deleteCoachComment(studentId, commentId)}
        report={handledBy(report)}
        recover={recoverUnlessUnlinked(studentId, "notes")}
        label={`和${studentName}的整體備註`}
        composerLabel={`寫給${studentName}`}
        placeholder="建議、提醒…"
        theirName={studentName}
        otherParty="學員"
        empty={
          <div className="comment-empty-notes">
            <span className="card-icon">
              <Icon name="file" />
            </span>
            <span>
              還沒有備註。
              <br />
              可以寫下這位學員的長期目標、注意事項。
            </span>
          </div>
        }
      />
    </section>
  );
}
