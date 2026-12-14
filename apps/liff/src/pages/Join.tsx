import { useEffect, useState } from "react";
import type { JoinPreviewResponse } from "@gac/shared";
import { ApiHttpError, failureMessage } from "../api";
import { join, previewJoin } from "../coachApi";
import { Skeleton } from "../components/Skeleton";
import { isAuthExpired } from "./workout/fields";

interface JoinProps {
  code: string | null;
  onClose: () => void;
  /** Called when the session cannot be recovered. */
  onFatal: (err?: unknown) => void;
}

type View =
  | { kind: "loading" }
  | { kind: "expired" }
  | { kind: "own" }
  | { kind: "ready"; preview: JoinPreviewResponse }
  | { kind: "joined" };

export function Join({ code, onClose, onFatal }: JoinProps) {
  const [view, setView] = useState<View>(
    code ? { kind: "loading" } : { kind: "expired" },
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!code) return;
    let live = true;
    previewJoin(code)
      .then((preview) => {
        if (live) setView({ kind: "ready", preview });
      })
      .catch((err: unknown) => {
        if (!live) return;
        if (isAuthExpired(err)) return onFatal(err);
        if (err instanceof ApiHttpError && err.status === 403)
          return setView({ kind: "own" });
        if (err instanceof ApiHttpError && err.status === 404)
          return setView({ kind: "expired" });
        onFatal(err);
      });
    return () => {
      live = false;
    };
  }, [code, onFatal]);

  const submit = async (replace: boolean) => {
    if (!code) return;
    setBusy(true);
    setError(null);
    try {
      await join(code, replace);
      setView({ kind: "joined" });
    } catch (err) {
      if (isAuthExpired(err)) return onFatal(err);
      if (err instanceof ApiHttpError && err.status === 404)
        setView({ kind: "expired" });
      else if (err instanceof ApiHttpError && err.status === 403)
        setView({ kind: "own" });
      else if (err instanceof ApiHttpError && err.status === 409) {
        // Linked to another coach in the meantime: show the switch prompt.
        try {
          setView({ kind: "ready", preview: await previewJoin(code) });
        } catch (previewErr) {
          if (isAuthExpired(previewErr)) return onFatal(previewErr);
          setError(failureMessage(previewErr, "沒有成功，請稍後再試。"));
        }
      } else setError(failureMessage(err, "沒有成功，請稍後再試。"));
    } finally {
      setBusy(false);
    }
  };

  if (view.kind === "loading")
    return (
      <main>
        <Skeleton layout="rows" />
      </main>
    );

  const close = (
    <button type="button" className="secondary" onClick={onClose}>
      關閉
    </button>
  );

  if (view.kind === "expired" || view.kind === "own")
    return (
      <main>
        <section className="card stack">
          <p>
            {view.kind === "own"
              ? "這是你自己的邀請連結"
              : "這個邀請連結已失效，請向教練索取新的"}
          </p>
          {close}
        </section>
      </main>
    );

  const nextSteps = (
    <nav className="card-links" aria-label="加入後的選項">
      <a href="/bookings" className="pill-link primary">
        前往約課
      </a>
      <a href="/settings#coach-sharing" className="pill-link">
        設定資料分享
      </a>
    </nav>
  );
  if (view.kind === "joined")
    return (
      <main>
        <section className="card stack">
          <h1>加入成功</h1>
          {nextSteps}
          {close}
        </section>
      </main>
    );

  const { coachName, currentCoachName, alreadyLinked } = view.preview;
  if (alreadyLinked)
    return (
      <main>
        <section className="card stack">
          <h1>你已經是{coachName}的學員</h1>
          {nextSteps}
          {close}
        </section>
      </main>
    );

  const switching = currentCoachName !== null;
  return (
    <main>
      <section className="card stack">
        {switching ? (
          <>
            <h1>
              你目前是{currentCoachName}的學員，要改成{coachName}嗎？
            </h1>
            <p className="muted">已確定的課會保留</p>
          </>
        ) : (
          <h1>加入{coachName}的學員名單</h1>
        )}
        <p>
          加入後就能約課。資料分享需另外開啟，你可以在設定中隨時停止分享訓練、飲食與身體數據。
        </p>
        {switching && <p>更換教練後，原有的資料分享會自動關閉。</p>}
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        <button type="button" disabled={busy} onClick={() => submit(switching)}>
          {switching ? `改成${coachName}` : "加入"}
        </button>
      </section>
    </main>
  );
}
