import { useEffect, useState } from "react";
import type { WorkoutHistoryEntry, WorkoutHistoryPage } from "@gac/shared";
import { apiFetch } from "../api";
import { Icon } from "../components/Icon";
import { Skeleton } from "../components/Skeleton";
import { HistoryEntryCard } from "./workout/HistoryEntryCard";
import { isAuthExpired } from "./workout/fields";

interface WorkoutHistoryProps {
  /** Called when the session cannot be recovered or loading failed. */
  onFatal: (err?: unknown) => void;
}

export function WorkoutHistory({ onFatal }: WorkoutHistoryProps) {
  const [entries, setEntries] = useState<WorkoutHistoryEntry[] | null>(null);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState(false);

  useEffect(() => {
    let live = true;
    apiFetch<WorkoutHistoryPage>("/workouts/history")
      .then((res) => {
        if (!live) return;
        setEntries(res.entries);
        setNextBefore(res.nextBefore);
      })
      .catch((err: unknown) => {
        if (live) onFatal(err);
      });
    return () => {
      live = false;
    };
  }, [onFatal]);

  const loadMore = async () => {
    if (nextBefore === null) return;
    setLoadingMore(true);
    setMoreError(false);
    try {
      const res = await apiFetch<WorkoutHistoryPage>(
        `/workouts/history?before=${encodeURIComponent(nextBefore)}`,
      );
      setEntries((prev) => [...(prev ?? []), ...res.entries]);
      setNextBefore(res.nextBefore);
    } catch (err) {
      if (isAuthExpired(err)) onFatal(err);
      else setMoreError(true);
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <main className="history">
      <a className="back-link" href="/records">
        <Icon name="chevronLeft" size={18} />
        我的紀錄
      </a>
      <h1>訓練紀錄</h1>
      {entries === null ? (
        <Skeleton layout="rows" />
      ) : entries.length === 0 ? (
        <p className="muted">還沒有完成的訓練</p>
      ) : (
        entries.map((e) => <HistoryEntryCard key={e.id} entry={e} />)
      )}
      {moreError && (
        <p className="error-text" role="alert">
          載入失敗，請再試一次。
        </p>
      )}
      {nextBefore !== null && (
        <button
          type="button"
          className="secondary"
          disabled={loadingMore}
          onClick={() => void loadMore()}
        >
          載入更多
        </button>
      )}
    </main>
  );
}
