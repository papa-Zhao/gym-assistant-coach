import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { taipeiDate, type CoachStudent } from "@gac/shared";
import { ConfirmRow } from "../workout/ConfirmRow";

interface CoachStudentsProps {
  students: CoachStudent[];
  inviteLink: string;
  /** Resolve on success; reject to show a failure message. */
  onRotate: () => Promise<void>;
  onRemove: (userId: string) => Promise<void>;
}

const FAILED = "沒有成功，請稍後再試。";

/** ISO instant -> Taipei `M/D`. */
function joinedOn(iso: string): string {
  const [, m, d] = taipeiDate(new Date(iso)).split("-");
  return `${Number(m)}/${Number(d)}`;
}

export function CoachStudents({
  students,
  inviteLink,
  onRotate,
  onRemove,
}: CoachStudentsProps) {
  const [qr, setQr] = useState<string | null>(null);
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  const [rotating, setRotating] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<"rotate" | "remove" | null>(null);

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

  const run = async (
    kind: "rotate" | "remove",
    action: () => Promise<void>,
    done: () => void,
  ) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      done();
    } catch {
      setError(kind);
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
        {error === "rotate" && (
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
            onConfirm={() =>
              void run("rotate", onRotate, () => {
                setRotating(false);
                setCopy("idle");
              })
            }
            onCancel={() => setRotating(false)}
          />
        ) : (
          <button
            type="button"
            className="secondary"
            onClick={() => {
              setError(null);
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
        {students.map((s) =>
          removing === s.userId ? (
            <ConfirmRow
              key={s.userId}
              label={`移除 ${s.displayName}`}
              message="移除後他的待接受邀請會一併取消"
              confirmLabel="移除"
              busy={busy}
              onConfirm={() =>
                void run(
                  "remove",
                  () => onRemove(s.userId),
                  () => setRemoving(null),
                )
              }
              onCancel={() => setRemoving(null)}
            />
          ) : (
            <div className="row student-row" key={s.userId}>
              <span className="row-name">{s.displayName}</span>
              <span className="muted">加入於 {joinedOn(s.linkedAt)}</span>
              <button
                type="button"
                className="text-danger"
                disabled={busy}
                onClick={() => {
                  setError(null);
                  setRemoving(s.userId);
                }}
              >
                移除
              </button>
            </div>
          ),
        )}
        {error === "remove" && (
          <p className="error-text" role="alert">
            {FAILED}
          </p>
        )}
      </section>
    </>
  );
}
