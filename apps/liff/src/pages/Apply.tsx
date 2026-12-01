import { useEffect, useState } from "react";
import {
  COACH_APPLICATION_LIMITS as LIMITS,
  type CoachApplicationInput,
  type CoachApplicationResponse,
} from "@gac/shared";
import { ApiHttpError, failureMessage } from "../api";
import { getApplication, submitApplication } from "../applicationApi";
import { Skeleton } from "../components/Skeleton";
import { isAuthExpired } from "./workout/fields";

interface ApplyProps {
  /** Called when the page cannot load or the session cannot be recovered. */
  onFatal: (err?: unknown) => void;
}

const EMPTY: CoachApplicationInput = { fullName: "", gym: "", intro: "" };

export function Apply({ onFatal }: ApplyProps) {
  const [data, setData] = useState<CoachApplicationResponse | null>(null);
  const [form, setForm] = useState<CoachApplicationInput>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const show = (next: CoachApplicationResponse) => {
    setData(next);
    if (next.status === "rejected" && next.application)
      setForm(next.application);
  };

  useEffect(() => {
    let live = true;
    getApplication().then(
      (next) => {
        if (live) show(next);
      },
      (err: unknown) => {
        if (live) onFatal(err);
      },
    );
    return () => {
      live = false;
    };
  }, [onFatal]);

  if (data === null)
    return (
      <main>
        <Skeleton layout="rows" />
      </main>
    );

  if (data.status === "approved")
    return (
      <main>
        <h1>申請成為教練</h1>
        <section className="card stack">
          <p>你已經是教練</p>
          <a href="/coach">打開教練頁</a>
        </section>
      </main>
    );

  if (data.status === "pending" && data.application)
    return (
      <main>
        <h1>申請成為教練</h1>
        <section className="card stack">
          <h2>審核中</h2>
          <p className="muted">管理員審核後會用 LINE 通知你。</p>
          <Summary application={data.application} />
        </section>
      </main>
    );

  const trimmed = {
    fullName: form.fullName.trim(),
    gym: form.gym.trim(),
    intro: form.intro.trim(),
  };
  const ready = Object.values(trimmed).every((v) => v.length > 0);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      show(await submitApplication(trimmed));
    } catch (err) {
      if (isAuthExpired(err)) return onFatal(err);
      if (err instanceof ApiHttpError && err.status === 409) {
        try {
          show(await getApplication());
        } catch (reloadErr) {
          if (isAuthExpired(reloadErr)) return onFatal(reloadErr);
          setError(failureMessage(reloadErr, "沒有成功，請稍後再試。"));
        }
      } else setError(failureMessage(err, "沒有成功，請稍後再試。"));
    } finally {
      setBusy(false);
    }
  };

  const set =
    (key: keyof CoachApplicationInput) => (e: { target: { value: string } }) =>
      setForm((f) => ({ ...f, [key]: e.target.value }));

  return (
    <main>
      <h1>申請成為教練</h1>
      {data.status === "rejected" && (
        <section className="card stack">
          <h2>申請沒有通過</h2>
          {data.rejectReason && <p>原因：{data.rejectReason}</p>}
          <p className="muted">可以修改後重新送出。</p>
        </section>
      )}
      <section className="card stack">
        <label className="field">
          姓名
          <input
            value={form.fullName}
            maxLength={LIMITS.fullName}
            onChange={set("fullName")}
          />
        </label>
        <label className="field">
          任教場館
          <input
            value={form.gym}
            maxLength={LIMITS.gym}
            onChange={set("gym")}
          />
        </label>
        <label className="field">
          簡介
          <textarea
            value={form.intro}
            maxLength={LIMITS.intro}
            rows={5}
            onChange={set("intro")}
          />
        </label>
        <p className="muted">這些資料只給管理員審核用，刪除帳號時一併刪除</p>
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
        <button type="button" disabled={!ready || busy} onClick={submit}>
          {data.status === "rejected" ? "重新送出" : "送出申請"}
        </button>
      </section>
    </main>
  );
}

function Summary({ application }: { application: CoachApplicationInput }) {
  return (
    <dl className="application-summary">
      <dt>姓名</dt>
      <dd>{application.fullName}</dd>
      <dt>任教場館</dt>
      <dd>{application.gym}</dd>
      <dt>簡介</dt>
      <dd>{application.intro}</dd>
    </dl>
  );
}
