import { useEffect, useState } from "react";
import type {
  ThreadSummaries,
  WorkoutHistoryEntry,
  WorkoutHistoryPage,
} from "@gac/shared";
import { apiFetch } from "../api";
import { shortDate } from "../bodyMetricsView";
import { Icon } from "../components/Icon";
import { Skeleton } from "../components/Skeleton";
import { MyRecordComments } from "./MyRecordComments";
import { HistoryEntryCard } from "./workout/HistoryEntryCard";
import { isAuthExpired } from "./workout/fields";

interface WorkoutHistoryProps {
  /** Called when the session cannot be recovered or loading failed. */
  onFatal: (err?: unknown) => void;
}

export function WorkoutHistory({ onFatal }: WorkoutHistoryProps) {
  const [entries, setEntries] = useState<WorkoutHistoryEntry[] | null>(null);
  const [summaries, setSummaries] = useState<ThreadSummaries>({});
  // One session's comments open at a time.
  const [openId, setOpenId] = useState<string | null>(null);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState(false);

  useEffect(() => {
    let live = true;
    apiFetch<WorkoutHistoryPage>("/workouts/history")
      .then((res) => {
        if (!live) return;
        setEntries(res.entries);
        setSummaries(res.comments);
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
      setSummaries((prev) => ({ ...prev, ...res.comments }));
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
        entries.map((e) => (
          <HistoryEntryCard key={e.id} entry={e}>
            <MyRecordComments
              kind="session"
              id={e.id}
              title={`${shortDate(e.date)}・${e.templateName ?? "訓練"}`}
              replyLabel="回覆這次訓練"
              placeholder="這次訓練的感覺…"
              summary={summaries[e.id]}
              open={openId === e.id}
              onToggle={() => setOpenId((o) => (o === e.id ? null : e.id))}
              onFatal={onFatal}
            />
          </HistoryEntryCard>
        ))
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
