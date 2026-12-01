import { useEffect, useRef, useState } from "react";
import type { WorkoutHistoryEntry } from "@gac/shared";
import { getStudentWorkouts } from "../../coachApi";
import { Skeleton } from "../../components/Skeleton";
import { HistoryEntryCard } from "../workout/HistoryEntryCard";
import { LoadError } from "./LoadError";
import type { ReportError } from "./StudentDetail";

interface StudentWorkoutsProps {
  studentId: string;
  report: ReportError;
}

/** The student's finished sessions, newest first, in pages. */
export function StudentWorkouts({ studentId, report }: StudentWorkoutsProps) {
  const [entries, setEntries] = useState<WorkoutHistoryEntry[] | null>(null);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  // A failed first load; `attempt` refetches it.
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // A load-more that settles after the tab closed must not report.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    let live = true;
    getStudentWorkouts(studentId, undefined).then(
      (res) => {
        if (!live) return;
        setEntries(res.entries);
        setNextBefore(res.nextBefore);
      },
      (err: unknown) => {
        if (live) report(err, () => setLoadFailed(true));
      },
    );
    return () => {
      live = false;
    };
  }, [studentId, attempt, report]);

  const loadMore = async () => {
    if (nextBefore === null) return;
    setLoadingMore(true);
    setMoreFailed(false);
    try {
      const res = await getStudentWorkouts(studentId, nextBefore);
      if (!mounted.current) return;
      setEntries((prev) => [...(prev ?? []), ...res.entries]);
      setNextBefore(res.nextBefore);
    } catch (err) {
      if (mounted.current) report(err, () => setMoreFailed(true));
    } finally {
      setLoadingMore(false);
    }
  };

  if (entries === null)
    return loadFailed ? (
      <LoadError
        onRetry={() => {
          setLoadFailed(false);
          setAttempt((a) => a + 1);
        }}
      />
    ) : (
      <Skeleton layout="rows" />
    );

  return (
    <div className="history" aria-busy={loadingMore || undefined}>
      {entries.length === 0 ? (
        <section className="card">
          <p className="muted">還沒有訓練紀錄</p>
        </section>
      ) : (
        entries.map((e) => <HistoryEntryCard key={e.id} entry={e} />)
      )}
      {moreFailed && (
        <p className="error-text" role="alert">
          載入失敗，請再試一次。
        </p>
      )}
      {nextBefore !== null && (
        <button
          type="button"
          className="secondary block load-more"
          disabled={loadingMore}
          onClick={() => void loadMore()}
        >
          載入更多
        </button>
      )}
    </div>
  );
}
