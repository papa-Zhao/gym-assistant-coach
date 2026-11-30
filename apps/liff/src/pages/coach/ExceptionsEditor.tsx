import {
  addDays,
  taipeiDate,
  timeOptions,
  type AvailabilityException,
  type ConflictBooking,
} from "@gac/shared";
import { useEffect, useState } from "react";
import { failureMessage } from "../../api";
import { addException, deleteException, getExceptions } from "../../coachApi";
import { isAuthExpired } from "../workout/fields";
import { dateLabel } from "./availabilityFormat";
import { ConflictsCard } from "./ConflictsCard";

const TIMES = timeOptions();

const label = (e: AvailabilityException) =>
  e.startTime && e.endTime
    ? `${dateLabel(e.date)}${e.startTime}–${e.endTime}`
    : `${dateLabel(e.date)}整天`;

const byWhen = (a: AvailabilityException, b: AvailabilityException) =>
  `${a.date}${a.startTime ?? ""}`.localeCompare(
    `${b.date}${b.startTime ?? ""}`,
  );

interface ExceptionsEditorProps {
  onFatal: (err?: unknown) => void;
}

export function ExceptionsEditor({ onFatal }: ExceptionsEditorProps) {
  const today = taipeiDate(new Date());
  const [items, setItems] = useState<AvailabilityException[] | null>(null);
  const [date, setDate] = useState("");
  const [allDay, setAllDay] = useState(true);
  const [startTime, setStartTime] = useState("19:00");
  const [endTime, setEndTime] = useState("20:00");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<ConflictBooking[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    const now = taipeiDate(new Date());
    getExceptions()
      .then((res) => {
        if (!live) return;
        setLoadError(null);
        setItems(res.exceptions.filter((e) => e.date >= now).sort(byWhen));
      })
      .catch((err) => {
        if (!live) return;
        if (isAuthExpired(err)) return onFatal(err);
        setLoadError(failureMessage(err, "讀取失敗，請稍後再試。"));
      });
    return () => {
      live = false;
    };
  }, [onFatal, attempt]);

  if (!items) {
    if (!loadError) return <section className="card stack" aria-busy="true" />;
    return (
      <section className="card stack">
        <h2>不開放的日子</h2>
        <p className="error-text" role="alert">
          {loadError}
        </p>
        <button
          type="button"
          onClick={() => {
            setLoadError(null);
            setAttempt((n) => n + 1);
          }}
        >
          重新載入
        </button>
      </section>
    );
  }

  const add = async () => {
    if (!allDay && endTime <= startTime) {
      setError("結束時間要晚於開始時間");
      return;
    }
    setBusy(true);
    setError(null);
    setConflicts([]);
    try {
      const res = await addException(
        allDay ? { date } : { date, startTime, endTime },
      );
      setItems((prev) => [...(prev ?? []), res.exception].sort(byWhen));
      setConflicts(res.conflicts);
      setDate("");
    } catch (err) {
      if (isAuthExpired(err)) return onFatal(err);
      setError(failureMessage(err, "沒有成功，請稍後再試。"));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (item: AvailabilityException) => {
    setError(null);
    try {
      await deleteException(item.id);
      setItems((prev) => (prev ?? []).filter((e) => e.id !== item.id));
    } catch (err) {
      if (isAuthExpired(err)) return onFatal(err);
      setError(failureMessage(err, "沒有成功，請稍後再試。"));
    }
  };

  return (
    <section className="card stack">
      <h2>不開放的日子</h2>
      {items.length > 0 && (
        <ul className="exception-list">
          {items.map((item) => (
            <li key={item.id} className="exception-row">
              <span>{label(item)}</span>
              <button
                type="button"
                className="text-danger"
                aria-label={`刪除 ${label(item)}`}
                onClick={() => void remove(item)}
              >
                刪除
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="field">
        <label htmlFor="exception-date">日期</label>
        <input
          id="exception-date"
          type="date"
          min={today}
          max={addDays(today, 365)}
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />
      </div>
      <div className="switch-row">
        <label htmlFor="exception-all-day">整天</label>
        <input
          id="exception-all-day"
          type="checkbox"
          role="switch"
          checked={allDay}
          onChange={(e) => setAllDay(e.target.checked)}
        />
      </div>
      {!allDay && (
        <div className="segment">
          <select
            aria-label="開始時間"
            value={startTime}
            onChange={(e) => setStartTime(e.target.value)}
          >
            {TIMES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <span aria-hidden="true">–</span>
          <select
            aria-label="結束時間"
            value={endTime}
            onChange={(e) => setEndTime(e.target.value)}
          >
            {TIMES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>
      )}
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {conflicts.length > 0 && (
        <ConflictsCard
          title={`這天有 ${conflicts.length} 堂課受影響`}
          conflicts={conflicts}
        />
      )}
      <button type="button" disabled={busy || !date} onClick={() => void add()}>
        新增
      </button>
    </section>
  );
}
