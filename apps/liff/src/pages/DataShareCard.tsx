import { useEffect, useState } from "react";
import type { DataShareStatus } from "@gac/shared";
import { failureMessage, isNotFound } from "../api";
import { getDataShare, setDataShare } from "../coachApi";
import { isAuthExpired } from "./workout/fields";

const SHARED_ITEMS = [
  "個人檔案與訓練目標",
  "身體數據",
  "訓練紀錄",
  "已確認的飲食紀錄與照片",
];

/** The student's switch for sharing data with their coach. */
export function DataShareCard({
  onFatal,
}: {
  onFatal: (err?: unknown) => void;
}) {
  const [status, setStatus] = useState<DataShareStatus | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stopped, setStopped] = useState(false);

  useEffect(() => {
    let live = true;
    getDataShare()
      .then((res) => {
        if (live) setStatus(res);
      })
      .catch((err: unknown) => {
        if (!live) return;
        if (isAuthExpired(err)) onFatal(err);
        // Shown rather than hidden: this is where sharing gets turned off.
        else setLoadError(failureMessage(err, "讀取失敗，請稍後再試。"));
      });
    return () => {
      live = false;
    };
  }, [onFatal]);

  const shareVisible = Boolean(status?.coach || loadError);
  useEffect(() => {
    if (shareVisible && window.location.hash === "#coach-sharing") {
      document
        .getElementById("coach-sharing")
        ?.scrollIntoView?.({ block: "center" });
    }
  }, [shareVisible]);

  if (loadError)
    return (
      <section id="coach-sharing" className="card stack share-card">
        <h2>教練</h2>
        <p className="error-text" role="alert">
          {loadError}
        </p>
      </section>
    );
  if (!status?.coach) return null;
  const { name, binding } = status.coach;

  const save = async (granted: boolean) => {
    setBusy(true);
    setError(null);
    setStopped(false);
    try {
      setStatus(await setDataShare(granted, binding));
      setStopped(!granted);
    } catch (err) {
      if (isAuthExpired(err)) return onFatal(err);
      setError(
        isNotFound(err)
          ? "教練綁定已變更，請重新整理後再確認。"
          : failureMessage(err, "沒有成功，請稍後再試。"),
      );
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  };

  const toggle = (on: boolean) => {
    setError(null);
    setStopped(false);
    // Turning on waits for the confirm button; the switch stays off until then.
    if (on) setConfirming(true);
    else void save(false);
  };

  return (
    <section
      id="coach-sharing"
      className={`card stack share-card${confirming ? " confirming" : ""}`}
    >
      <h2>教練</h2>
      <div className="switch-row">
        <label htmlFor="data-share">分享資料給{name}</label>
        <input
          id="data-share"
          type="checkbox"
          role="switch"
          checked={status.granted}
          disabled={busy}
          onChange={(e) => toggle(e.target.checked)}
        />
      </div>
      {confirming ? (
        <>
          <div className="explain">
            <p>開啟後，{name}可以看到（包含開啟前的紀錄）：</p>
            <ul className="share-items">
              {SHARED_ITEMS.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
            <p>
              教練不能修改你的資料。你可以隨時關閉；解除綁定或改綁其他教練時會自動關閉。
            </p>
          </div>
          <div className="confirm-actions">
            <button
              type="button"
              disabled={busy}
              onClick={() => void save(true)}
            >
              確定分享
            </button>
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => setConfirming(false)}
            >
              取消
            </button>
          </div>
        </>
      ) : (
        <p className="muted">
          {status.granted
            ? `${name}看得到你的個人檔案、身體數據、訓練與飲食紀錄。關閉後立刻停止。`
            : `目前${name}只看得到你的名稱與約課紀錄`}
        </p>
      )}
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {stopped && (
        <p className="share-stopped" role="status">
          已停止分享
        </p>
      )}
    </section>
  );
}
