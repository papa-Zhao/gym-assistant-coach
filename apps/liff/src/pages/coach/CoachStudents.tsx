import { useEffect, useState } from "react";
import QRCode from "qrcode";
import type { CoachStudent } from "@gac/shared";
import { ConfirmRow } from "../workout/ConfirmRow";

interface CoachStudentsProps {
  students: CoachStudent[];
  inviteLink: string;
  /** Resolve on success; reject to show a failure message. */
  onRotate: () => Promise<void>;
  /** Opens the student's detail page. */
  onOpen: (userId: string) => void;
}

const FAILED = "沒有成功，請稍後再試。";

export function CoachStudents({
  students,
  inviteLink,
  onRotate,
  onOpen,
}: CoachStudentsProps) {
  const [qr, setQr] = useState<string | null>(null);
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  const [rotating, setRotating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    QRCode.toString(inviteLink, { type: "svg" })
      .then((svg) => {
        if (live)
          setQr(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
      })
      .catch(() => {
        if (live) setQr(null);
      });
    return () => {
      live = false;
    };
  }, [inviteLink]);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(inviteLink);
      setCopy("copied");
    } catch {
      setCopy("failed");
    }
  };

  const rotate = async () => {
    setBusy(true);
    setFailed(false);
    try {
      await onRotate();
      setRotating(false);
      setCopy("idle");
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <section className="card stack invite-card">
        <h2>邀請學員</h2>
        {qr && <img className="qr" src={qr} alt="邀請連結 QR code" />}
        <button type="button" onClick={() => void copyLink()}>
          複製邀請連結
        </button>
        {copy === "copied" && (
          <p className="muted" role="status">
            已複製
          </p>
        )}
        {copy === "failed" && <p className="invite-link">{inviteLink}</p>}
        {failed && (
          <p className="error-text" role="alert">
            {FAILED}
          </p>
        )}
        {rotating ? (
          <ConfirmRow
            label="重新產生連結"
            message="舊的連結會失效，已加入的學員不受影響"
            confirmLabel="確定"
            busy={busy}
            onConfirm={() => void rotate()}
            onCancel={() => setRotating(false)}
          />
        ) : (
          <button
            type="button"
            className="secondary"
            onClick={() => {
              setFailed(false);
              setRotating(true);
            }}
          >
            重新產生連結
          </button>
        )}
      </section>
      <section className="card list">
        <h2>學員</h2>
        {students.length === 0 && (
          <p className="muted">還沒有學員，把上面的連結傳給學員吧</p>
        )}
        {students.map((s) => (
          <div className="row student-row" key={s.userId}>
            <div className="student-who">
              <button
                type="button"
                className="student-open"
                aria-describedby={
                  s.unreadComments > 0
                    ? `student-unread-${s.userId}`
                    : undefined
                }
                onClick={() => onOpen(s.userId)}
              >
                {s.displayName}
              </button>
              {s.unreadComments > 0 && (
                <span
                  className="comment-new-line"
                  id={`student-unread-${s.userId}`}
                >
                  <span className="comment-dot" aria-hidden="true" />
                  {`${s.unreadComments} 則新留言`}
                </span>
              )}
            </div>
            <span
              className={s.dataShared ? "share-badge shared" : "share-badge"}
            >
              {s.dataShared ? "已分享" : "未分享"}
            </span>
          </div>
        ))}
      </section>
    </>
  );
}
