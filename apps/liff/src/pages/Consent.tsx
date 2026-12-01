import { useState } from "react";
import type { ConsentResult } from "../auth";
import { Icon, type IconName } from "../components/Icon";

interface ConsentProps {
  /** Records consent; resolves `ready` when the session has started. */
  onAccept: () => Promise<ConsentResult>;
}

type Problem = "failed" | "stale" | null;

/**
 * Shown when the api has no current consent for this LINE user, e.g. someone
 * who opened a coach invite before adding the bot, or anyone after the policy
 * version changes. Same documents and age statement as the bot's welcome card.
 * The URL is untouched, so once accepted the page they opened (with its query)
 * renders straight away.
 */
export function Consent({ onAccept }: ConsentProps) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem>(null);

  const accept = async () => {
    setBusy(true);
    setProblem(null);
    const res = await onAccept();
    // On ready the parent swaps this page out; nothing left to do here.
    if (res.kind !== "ready") {
      setProblem(res.kind);
      setBusy(false);
    }
  };

  return (
    <main>
      <section className="card stack">
        <h1>歡迎使用 Gym Assistant Coach</h1>
        <p className="muted">
          我可以幫你記錄訓練、拍照記飲食，也能依你的資料給建議。開始前請先閱讀並同意以下文件。
        </p>
      </section>
      <section className="card list">
        <DocRow icon="file" href="/terms.html" label="服務條款" />
        <DocRow icon="shield" href="/privacy.html" label="隱私權政策" />
      </section>
      <section className="card stack">
        {problem === "failed" && (
          <p className="error-text" role="alert">
            沒有成功，請稍後再試。
          </p>
        )}
        {problem === "stale" ? (
          <>
            <p className="error-text" role="alert">
              條款剛更新，請重新整理後再看一次。
            </p>
            <button type="button" onClick={() => window.location.reload()}>
              重新整理
            </button>
          </>
        ) : (
          <button type="button" disabled={busy} onClick={() => void accept()}>
            我已滿 18 歲，同意並開始
          </button>
        )}
      </section>
    </main>
  );
}

function DocRow(props: { icon: IconName; href: string; label: string }) {
  return (
    <a className="row" href={props.href}>
      <span className="row-icon">
        <Icon name={props.icon} size={18} />
      </span>
      <span className="row-name">{props.label}</span>
      <Icon name="chevronRight" className="row-chevron" />
    </a>
  );
}
