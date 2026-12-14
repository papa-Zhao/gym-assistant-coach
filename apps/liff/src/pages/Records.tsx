import { useEffect, useState } from "react";
import {
  METRIC_LIMITS,
  taipeiDate,
  addDays,
  type ActiveSession,
  type StudentBooking,
  type BodyMetricsResponse,
  type WeekStats,
} from "@gac/shared";
import { apiFetch } from "../api";
import {
  formatChange,
  seriesFor,
  trendOf,
  type SeriesPoint,
} from "../bodyMetricsView";
import { Icon } from "../components/Icon";
import { Skeleton } from "../components/Skeleton";
import { PastDay } from "./PastDay";
import { MealsCard } from "./meal/MealsCard";

import { getMyBookings } from "../bookingApi";
import { getCommentsInbox } from "../commentApi";
import { timeLabel } from "./coach/availabilityFormat";
import { isAuthExpired } from "./workout/fields";

function TodayActions({ onFatal }: RecordsProps) {
  const today = taipeiDate(new Date());
  const [active, setActive] = useState<ActiveSession | null>(null);
  const [lessons, setLessons] = useState<StudentBooking[]>([]);
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    let live = true;
    function failed(err: unknown) {
      if (live && isAuthExpired(err)) onFatal(err);
    }
    apiFetch<ActiveSession | null>("/workouts/active").then((session) => {
      if (live) setActive(session);
    }, failed);
    getMyBookings().then((data) => {
      if (live) setLessons(data.upcoming ?? []);
    }, failed);
    getCommentsInbox().then((data) => {
      if (live) setUnread(data.unread);
    }, failed);
    return () => {
      live = false;
    };
  }, [onFatal]);

  const confirmed = lessons.filter(
    (b) =>
      b.status === "confirmed" && taipeiDate(new Date(b.startsAt)) === today,
  );
  const pending = lessons.filter((b) => b.status === "pending").length;
  if (!active && !confirmed.length && !pending && !unread) return null;
  return (
    <section className="card list today-actions">
      <h2>今日安排與提醒</h2>
      {active && (
        <a className="row" href="/workout">
          繼續訓練{active.templateName && ` · ${active.templateName}`}
        </a>
      )}
      {confirmed.map((b) => (
        <a className="row" href="/bookings" key={b.id}>
          今天 {timeLabel(b.startsAt)} · {b.coachName}的課
        </a>
      ))}
      {pending > 0 && (
        <a className="row" href="/bookings">
          {pending} 堂課程待回覆
        </a>
      )}
      {unread > 0 && (
        <a className="row" href="/comments">
          {unread} 則未讀留言
        </a>
      )}
    </section>
  );
}
interface RecordsProps {
  /** Called when the session cannot be recovered or loading failed. */
  onFatal: (err?: unknown) => void;
}

export function Records({
  onFatal,
  today = taipeiDate(new Date()),
  initialDate = today,
}: RecordsProps & { today?: string; initialDate?: string }) {
  const [date, setDate] = useState(initialDate);
  function select(next: string) {
    if (next.length !== 10 || next > today || next < "1000-01-01") return;
    setDate(next);
    const url = new URL(window.location.href);
    if (next === today) url.searchParams.delete("date");
    else url.searchParams.set("date", next);
    window.history.replaceState(window.history.state, "", url);
  }
  const picker = (
    <div className="record-date">
      <button
        type="button"
        className="secondary"
        aria-label="前一天"
        disabled={date === "1000-01-01"}
        onClick={() => select(addDays(date, -1))}
      >
        ‹
      </button>
      <input
        aria-label="紀錄日期"
        type="date"
        min="1000-01-01"
        max={today}
        value={date}
        onChange={(e) => select(e.target.value)}
      />
      <button
        type="button"
        className="secondary"
        aria-label="後一天"
        disabled={date >= today}
        onClick={() => select(addDays(date, 1))}
      >
        ›
      </button>
      <button
        type="button"
        className="text-button"
        disabled={date === today}
        onClick={() => select(today)}
      >
        今天
      </button>
    </div>
  );
  if (date === today) return <TodayRecords onFatal={onFatal} picker={picker} />;
  return (
    <main className="records">
      <h1>我的紀錄</h1>
      {picker}
      <section className="past-records" key={date}>
        <PastDay date={date} onFatal={onFatal} />
        <MealsCard date={date} onFatal={onFatal} />
      </section>
    </main>
  );
}
function TodayRecords({
  onFatal,
  picker,
}: RecordsProps & { picker: React.ReactNode }) {
  const [data, setData] = useState<BodyMetricsResponse | null>(null);
  const [week, setWeek] = useState<WeekStats | null>(null);

  useEffect(() => {
    let live = true;
    apiFetch<BodyMetricsResponse>("/body-metrics?days=30")
      .then((res) => {
        if (live) setData(res);
      })
      .catch((err: unknown) => {
        if (live) onFatal(err);
      });
    apiFetch<WeekStats>("/workouts/week")
      .then((res) => {
        if (live) setWeek(res);
      })
      .catch((err: unknown) => {
        if (live) onFatal(err);
      });
    return () => {
      live = false;
    };
  }, [onFatal]);

  const weight = data ? seriesFor(data.points, "weightKg") : [];
  const latest = weight.at(-1);
  const change = formatChange(weight);
  const { unit } = METRIC_LIMITS.weightKg;

  const trend = trendOf(change);

  return (
    <main className="records">
      <h1>我的紀錄</h1>
      {picker}
      <TodayActions onFatal={onFatal} />
      <MealsCard onFatal={onFatal} />
      <a className="card link" href="/records/body">
        <div className="card-head">
          <span className="card-icon">
            <Icon name="scale" />
          </span>
          <h2>身體數據</h2>
          <Icon name="chevronRight" className="card-chevron" />
        </div>
        {!data ? (
          <Skeleton layout="value" />
        ) : latest ? (
          <div className="weight-row">
            <div>
              <p className="weight-value">
                <span className="metric-value num">{latest.value}</span>
                <span className="metric-unit">{unit}</span>
              </p>
              <p className={trend ? `change ${trend}` : "change"}>
                {trend && (
                  <Icon
                    name={trend === "down" ? "trendDown" : "trendUp"}
                    size={16}
                  />
                )}
                {change === "—"
                  ? "目前只有一筆紀錄"
                  : `30 天內 ${change} ${unit}`}
              </p>
            </div>
            {weight.length >= 2 && <Sparkline points={weight} />}
          </div>
        ) : (
          <p className="muted">還沒有紀錄</p>
        )}
      </a>
      <section className="card">
        <div className="card-head">
          <span className="card-icon">
            <Icon name="dumbbell" />
          </span>
          <h2>訓練</h2>
        </div>
        {week ? (
          <div className="stat-pair">
            <p className="stat">
              <span className="sr-only">本週訓練 {week.sessions} 次</span>
              <span className="stat-label" aria-hidden="true">
                本週訓練
              </span>
              <span className="stat-value num" aria-hidden="true">
                {week.sessions}
                <small>次</small>
              </span>
            </p>
            <p className="stat">
              <span className="stat-label">本週有氧</span>
              <span className="stat-value num">
                {week.cardioMinutes}
                <small>分鐘</small>
              </span>
            </p>
          </div>
        ) : (
          <Skeleton layout="value" />
        )}
        <div className="card-links">
          <a className="pill-link primary" href="/workout">
            <Icon name="plus" size={18} />
            記訓練
          </a>
          <a className="pill-link" href="/records/workouts">
            看紀錄
            <Icon name="chevronRight" size={18} />
          </a>
        </div>
      </section>
    </main>
  );
}

/** Decorative 30-day weight line; the number above carries the meaning. */
function Sparkline({ points }: { points: SeriesPoint[] }) {
  const W = 120;
  const H = 44;
  const values = points.map((p) => p.value);
  const lo = Math.min(...values);
  const span = Math.max(...values) - lo || 1;
  const d = points
    .map((p, i) => {
      const x = (i / (points.length - 1)) * (W - 4) + 2;
      const y = H - 4 - ((p.value - lo) / span) * (H - 8);
      return `${i === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(" ");
  return (
    <svg
      className="sparkline"
      width={W}
      height={H}
      viewBox={`0 0 ${W} ${H}`}
      aria-hidden="true"
      focusable="false"
    >
      <path d={d} />
    </svg>
  );
}
