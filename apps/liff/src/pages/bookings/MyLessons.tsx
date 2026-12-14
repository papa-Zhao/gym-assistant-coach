import { useState } from "react";
import { canStudentCancel, taipeiDate, type StudentBooking } from "@gac/shared";
import { failureMessage } from "../../api";
import {
  HISTORY_STATUS,
  bookingLabel,
  deadlineLabel,
  dateLabel,
  timeLabel,
} from "../coach/availabilityFormat";
import { ConfirmRow } from "../workout/ConfirmRow";

function LessonTime({ lesson }: { lesson: StudentBooking }) {
  return (
    <time dateTime={lesson.startsAt} aria-label={bookingLabel(lesson.startsAt)}>
      {dateLabel(taipeiDate(new Date(lesson.startsAt)))}
      <strong className="num">
        {timeLabel(lesson.startsAt)} – {timeLabel(lesson.endsAt)}
      </strong>
    </time>
  );
}
interface MyLessonsProps {
  upcoming: StudentBooking[];
  history: StudentBooking[];
  /** Resolves "too_late" on a 409; rejects on any other failure. */
  onCancel: (id: string) => Promise<"ok" | "too_late">;
  /** Resolve "expired" on a 409; reject on any other failure. */
  onAccept: (booking: StudentBooking) => Promise<"ok" | "expired">;
  onDecline: (booking: StudentBooking) => Promise<"ok" | "expired">;
  onFindSlots: () => void;
}

const FAILED = "沒有成功，請稍後再試。";

export function MyLessons({
  upcoming,
  history,
  onCancel,
  onAccept,
  onDecline,
  onFindSlots,
}: MyLessonsProps) {
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const now = new Date();
  const invites = upcoming.filter((b) => b.status === "pending");
  const lessons = upcoming.filter((b) => b.status === "confirmed");

  const cancel = async (id: string) => {
    setBusy(true);
    setError(null);
    try {
      const result = await onCancel(id);
      if (result === "too_late") setError("已在 24 小時內，無法取消");
      setConfirming(null);
    } catch (err) {
      setError(failureMessage(err, FAILED));
    } finally {
      setBusy(false);
    }
  };

  const respond = async (
    action: (b: StudentBooking) => Promise<"ok" | "expired">,
    b: StudentBooking,
  ) => {
    setBusy(true);
    setInviteError(null);
    try {
      if ((await action(b)) === "expired") setInviteError("這個邀請已經失效了");
      setConfirming(null);
    } catch (err) {
      setInviteError(failureMessage(err, FAILED));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      {(invites.length > 0 || inviteError) && (
        <section className="invite-block" aria-label="待回覆">
          {invites.length > 0 && (
            <h2 className="invite-title">待回覆・{invites.length}</h2>
          )}
          {inviteError && (
            <p className="error-text invite-error" role="alert">
              {inviteError}
            </p>
          )}
          <ul className="lesson-list">
            {invites.map((b) => (
              <li key={b.id} className="invite-row">
                <div className="lesson-text">
                  <LessonTime lesson={b} />
                  <span className="muted">
                    {b.coachName}排的課
                    {b.expiresAt && `・${deadlineLabel(b.expiresAt)} 前回覆`}
                  </span>
                </div>
                {confirming === `decline:${b.id}` ? (
                  <div className="lesson-confirm">
                    <ConfirmRow
                      label="確認婉拒"
                      message="婉拒這堂課？"
                      confirmLabel="婉拒"
                      busy={busy}
                      onConfirm={() => void respond(onDecline, b)}
                      onCancel={() => setConfirming(null)}
                    />
                  </div>
                ) : (
                  <div className="invite-actions">
                    <button
                      type="button"
                      disabled={busy}
                      aria-label={`接受 ${bookingLabel(b.startsAt)}`}
                      onClick={() => void respond(onAccept, b)}
                    >
                      接受
                    </button>
                    <button
                      type="button"
                      className="secondary"
                      disabled={busy}
                      aria-label={`婉拒 ${bookingLabel(b.startsAt)}`}
                      onClick={() => {
                        setInviteError(null);
                        setConfirming(`decline:${b.id}`);
                      }}
                    >
                      婉拒
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      <h2 className="section-label">已確定</h2>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {lessons.length === 0 ? (
        <section className="card stack">
          <p className="muted">還沒有預約的課</p>
          <button type="button" className="secondary" onClick={onFindSlots}>
            去找空檔
          </button>
        </section>
      ) : (
        <ul className="card lesson-list">
          {lessons.map((b) => {
            const label = bookingLabel(b.startsAt);
            const cancellable = canStudentCancel(b, now);
            return (
              <li key={b.id} className="lesson-row">
                <span className="lesson-bar" aria-hidden="true" />
                <div className="lesson-text">
                  <LessonTime lesson={b} />
                  <span className="muted">
                    {cancellable
                      ? `${b.coachName}${b.createdBy === "coach" ? "・教練排的課" : ""}`
                      : "已無法取消，請聯絡教練"}
                  </span>
                </div>
                {cancellable && confirming !== b.id && (
                  <button
                    type="button"
                    className="text-danger lesson-cancel"
                    aria-label={`取消 ${label}`}
                    onClick={() => {
                      setError(null);
                      setConfirming(b.id);
                    }}
                  >
                    取消
                  </button>
                )}
                {confirming === b.id && (
                  <div className="lesson-confirm">
                    <ConfirmRow
                      label="確認取消"
                      message={`取消 ${label} 的課？`}
                      confirmLabel="取消這堂課"
                      busy={busy}
                      onConfirm={() => void cancel(b.id)}
                      onCancel={() => setConfirming(null)}
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {history.length > 0 && (
        <details className="card history-details">
          <summary>過去的課</summary>
          <ul className="lesson-list plain">
            {history.map((b) => (
              <li key={b.id} className="lesson-row history-row">
                {bookingLabel(b.startsAt)} {b.coachName}・
                {HISTORY_STATUS[b.status]}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
