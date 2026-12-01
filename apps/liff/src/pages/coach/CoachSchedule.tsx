import { useEffect, useRef, useState } from "react";
import {
  SCHEDULE_CHANGES_LIMIT,
  taipeiDate,
  type CoachBooking,
  type ScheduleChange,
} from "@gac/shared";
import { ApiHttpError, failureMessage } from "../../api";
import {
  cancelCoachBooking,
  getCoachBookings,
  markScheduleSeen,
} from "../../coachApi";
import { ConfirmRow } from "../workout/ConfirmRow";
import { isAuthExpired } from "../workout/fields";
import {
  HISTORY_STATUS,
  bookingLabel,
  dateLabel,
  timeLabel,
} from "./availabilityFormat";
import { InviteForm } from "./InviteForm";

interface CoachScheduleProps {
  onFatal: (err?: unknown) => void;
}

type Loaded = { upcoming: CoachBooking[]; history: CoachBooking[] };

const CHANGE_VERB: Record<ScheduleChange["kind"], string> = {
  booked: "自己預約了",
  accepted: "接受了",
  declined: "婉拒了",
  expired: "沒有回覆，邀請已失效：",
  student_cancelled: "取消了",
};

function groupByDay(upcoming: CoachBooking[]): [string, CoachBooking[]][] {
  const days = new Map<string, CoachBooking[]>();
  for (const b of upcoming) {
    const day = taipeiDate(new Date(b.startsAt));
    days.set(day, [...(days.get(day) ?? []), b]);
  }
  return [...days];
}

export function CoachSchedule({ onFatal }: CoachScheduleProps) {
  const [data, setData] = useState<Loaded | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  // What changed is fixed by the first load: once seen, reloads report none.
  const [changes, setChanges] = useState<ScheduleChange[]>([]);
  const marked = useRef(false);

  useEffect(() => {
    let live = true;
    getCoachBookings().then(
      (res) => {
        if (!live) return;
        setLoadError(null);
        setData(res);
        if (marked.current) return;
        marked.current = true;
        setChanges(res.changes);
        markScheduleSeen(res.seenUpTo).catch((err: unknown) => {
          if (live && isAuthExpired(err)) onFatal(err);
        });
      },
      (err: unknown) => {
        if (!live) return;
        if (isAuthExpired(err)) return onFatal(err);
        setLoadError(failureMessage(err, "讀取失敗，請稍後再試。"));
      },
    );
    return () => {
      live = false;
    };
  }, [onFatal, attempt]);

  const reload = () => setAttempt((n) => n + 1);

  const cancel = async (b: CoachBooking) => {
    setBusy(true);
    setError(null);
    try {
      await cancelCoachBooking(b.id);
    } catch (err) {
      // 404: already gone (or started); the reload shows where it went.
      if (!(err instanceof ApiHttpError && err.status === 404)) {
        if (isAuthExpired(err)) return onFatal(err);
        setError(failureMessage(err, "沒有成功，請稍後再試。"));
        setBusy(false);
        return;
      }
    }
    setBusy(false);
    setOpen(null);
    reload();
  };

  const loadErrorBlock = loadError && (
    <>
      <p className="error-text" role="alert">
        {loadError}
      </p>
      <button
        type="button"
        onClick={() => {
          setLoadError(null);
          reload();
        }}
      >
        重新載入
      </button>
    </>
  );

  if (!data)
    return loadErrorBlock ? (
      <section className="card stack">{loadErrorBlock}</section>
    ) : (
      <section className="card stack" aria-busy="true" />
    );

  return (
    <div className="schedule-page">
      {sent && (
        <p className="status-pill" role="status">
          已送出邀請給{sent}
        </p>
      )}
      {changes.length > 0 && (
        <section className="card changes-card" aria-label="上次查看後的變化">
          <h2>{`上次查看後有 ${changes.length}${changes.length >= SCHEDULE_CHANGES_LIMIT ? "+" : ""} 個變化`}</h2>
          <ul>
            {changes.map((c, i) => (
              <li key={`${c.kind}-${c.at}-${i}`}>
                <strong>{c.studentName}</strong>
                {CHANGE_VERB[c.kind]}{" "}
                <span className="change-time">{bookingLabel(c.startsAt)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {formOpen && (
        <InviteForm
          upcoming={data.upcoming}
          onFatal={onFatal}
          onClose={() => setFormOpen(false)}
          onSent={(name) => {
            setFormOpen(false);
            setSent(name);
            reload();
          }}
        />
      )}
      {loadErrorBlock && (
        <section className="card stack">{loadErrorBlock}</section>
      )}
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {data.upcoming.length === 0 ? (
        <section className="card">
          <p className="muted">還沒有排定的課</p>
        </section>
      ) : (
        groupByDay(data.upcoming).map(([day, items]) => (
          <section key={day} className="schedule-day">
            <h2>{dateLabel(day)}</h2>
            <ul className="card schedule-list">
              {items.map((b) => {
                const pending = b.status === "pending";
                const badge = pending ? "待接受" : "已確定";
                return (
                  <li key={b.id} className="schedule-item">
                    <button
                      type="button"
                      className="schedule-row"
                      aria-expanded={open === b.id}
                      aria-label={`${timeLabel(b.startsAt)} ${b.studentName} ${badge}`}
                      onClick={() => {
                        setError(null);
                        setOpen(open === b.id ? null : b.id);
                      }}
                    >
                      <span className="schedule-time">
                        {timeLabel(b.startsAt)}
                      </span>
                      <span className="schedule-name">{b.studentName}</span>
                      <span
                        className={`schedule-badge ${pending ? "pending" : "confirmed"}`}
                      >
                        {badge}
                      </span>
                    </button>
                    {open === b.id && (
                      <ConfirmRow
                        label={pending ? "確認撤回" : "確認取消"}
                        message={
                          pending
                            ? `撤回給${b.studentName}的邀請？`
                            : `取消 ${bookingLabel(b.startsAt)} ${b.studentName}的課？`
                        }
                        confirmLabel={pending ? "撤回邀請" : "取消這堂課"}
                        busy={busy}
                        onConfirm={() => void cancel(b)}
                        onCancel={() => setOpen(null)}
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}
      {data.history.length > 0 && (
        <details className="card history-details">
          <summary>過去的課</summary>
          <ul className="lesson-list plain">
            {data.history.map((b) => (
              <li key={b.id} className="lesson-row history-row">
                {bookingLabel(b.startsAt)} {b.studentName}・
                {HISTORY_STATUS[b.status]}
              </li>
            ))}
          </ul>
        </details>
      )}
      {!formOpen && (
        <button
          type="button"
          className="schedule-fab"
          onClick={() => {
            setSent(null);
            setFormOpen(true);
          }}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="M12 5v14M5 12h14" />
          </svg>
          排課
        </button>
      )}
    </div>
  );
}
