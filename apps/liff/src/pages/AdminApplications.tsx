import { useCallback, useEffect, useState } from "react";
import {
  COACH_APPLICATION_LIMITS as LIMITS,
  type AdminCoachApplication,
} from "@gac/shared";
import { ApiHttpError, failureMessage } from "../api";
import {
  approveApplication,
  getAdminApplications,
  rejectApplication,
} from "../applicationApi";
import { getMe } from "../coachApi";
import { Skeleton } from "../components/Skeleton";
import { isAuthExpired } from "./workout/fields";

interface AdminApplicationsProps {
  /** Called when the page cannot load or the session cannot be recovered. */
  onFatal: (err?: unknown) => void;
}

type Data =
  | { kind: "loading" }
  | { kind: "forbidden" }
  | { kind: "ready"; applications: AdminCoachApplication[] };

const HANDLED = "這筆已經處理過了";

export function AdminApplications({ onFatal }: AdminApplicationsProps) {
  const [data, setData] = useState<Data>({ kind: "loading" });
  const [notice, setNotice] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const { applications } = await getAdminApplications();
    setData({ kind: "ready", applications });
  }, []);

  useEffect(() => {
    let live = true;
    (async () => {
      const me = await getMe();
      if (!live) return;
      if (!me.isAdmin) return setData({ kind: "forbidden" });
      const { applications } = await getAdminApplications();
      if (live) setData({ kind: "ready", applications });
    })().catch((err: unknown) => {
      if (live) onFatal(err);
    });
    return () => {
      live = false;
    };
  }, [onFatal]);

  if (data.kind === "loading")
    return (
      <main>
        <Skeleton layout="rows" />
      </main>
    );

  if (data.kind === "forbidden")
    return (
      <main>
        <section className="card">
          <p>沒有權限</p>
        </section>
      </main>
    );

  /** Runs a review; 409 means someone else already handled it. */
  const act = async (action: () => Promise<void>): Promise<string | null> => {
    setNotice(null);
    try {
      await action();
    } catch (err) {
      if (isAuthExpired(err)) {
        onFatal(err);
        return null;
      }
      if (!(err instanceof ApiHttpError && err.status === 409))
        return failureMessage(err, "沒有成功，請稍後再試。");
      setNotice(HANDLED);
    }
    try {
      await reload();
    } catch (err) {
      onFatal(err);
    }
    return null;
  };

  return (
    <main>
      <h1>待審核 ({data.applications.length})</h1>
      {notice && (
        <p className="muted" role="status">
          {notice}
        </p>
      )}
      {data.applications.length === 0 ? (
        <section className="card">
          <p>目前沒有待審核的申請</p>
        </section>
      ) : (
        data.applications.map((a) => (
          // A resubmission is a new card: no confirm step or draft carries over.
          <ApplicationCard
            key={`${a.userId}:${a.submittedAt}`}
            application={a}
            act={act}
          />
        ))
      )}
    </main>
  );
}

function ApplicationCard({
  application: a,
  act,
}: {
  application: AdminCoachApplication;
  act: (action: () => Promise<void>) => Promise<string | null>;
}) {
  const [step, setStep] = useState<"idle" | "approve" | "reject">("idle");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    const failed = await act(action);
    // The card may be gone after a reload; only a failure keeps it here.
    if (failed) {
      setError(failed);
      setBusy(false);
    }
  };

  const cancel = () => {
    setStep("idle");
    setError(null);
  };

  return (
    <section className="card stack">
      <h2>
        {a.fullName}（LINE：{a.displayName}）
      </h2>
      <p>{a.gym}</p>
      <p className="application-intro">{a.intro}</p>
      {step === "approve" && <p>確定通過{a.fullName}？</p>}
      {step === "reject" && (
        <label className="field">
          原因（可不填）
          <textarea
            value={reason}
            maxLength={LIMITS.rejectReason}
            rows={3}
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
      )}
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      <div className="confirm-actions">
        {step === "idle" && (
          <>
            <button type="button" onClick={() => setStep("approve")}>
              通過
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => setStep("reject")}
            >
              退回
            </button>
          </>
        )}
        {step === "approve" && (
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              run(() => approveApplication(a.userId, a.submittedAt))
            }
          >
            確認通過
          </button>
        )}
        {step === "reject" && (
          <button
            type="button"
            className="danger"
            disabled={busy}
            onClick={() =>
              run(() =>
                rejectApplication(a.userId, a.submittedAt, reason.trim()),
              )
            }
          >
            確認退回
          </button>
        )}
        {step !== "idle" && (
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={cancel}
          >
            取消
          </button>
        )}
      </div>
    </section>
  );
}
