import { useId, useState, type ReactNode } from "react";
import {
  METRIC_LIMITS,
  MUSCLE_GROUPS,
  MUSCLE_GROUP_LABELS,
  trailingAverage,
  type CoachStudentOverview,
  type MetricKey,
} from "@gac/shared";
import { formatChange, seriesFor, shortDate } from "../../bodyMetricsView";
import { TrendChart } from "../../components/TrendChart";
import { ACTIVITY_LABELS, GOAL_LABELS, SEX_LABELS } from "../../profileLabels";

export type Range = 7 | 30 | 90;

const RANGES: readonly Range[] = [7, 30, 90];
const KEYS: readonly MetricKey[] = ["weightKg", "bodyFatPct", "waistCm"];

interface StudentOverviewProps {
  overview: CoachStudentOverview;
  /** The range the shown numbers cover. */
  days: Range;
  /** A range being loaded; the old numbers stay until it arrives. */
  pending: Range | null;
  onDays: (days: Range) => void;
  /** Loading a new range failed. */
  failed: boolean;
}

/** A card named by its heading, so it is a landmark region. */
function Card({
  title,
  busy,
  children,
}: {
  title: string;
  busy?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section
      className="card stack"
      aria-labelledby={id}
      aria-busy={busy || undefined}
    >
      <h2 id={id}>{title}</h2>
      {children}
    </section>
  );
}

const formatNumber = (n: number) => n.toLocaleString("en-US");

const dateOrDash = (date: string | null) =>
  date === null ? "—" : shortDate(date);

export function StudentOverview({
  overview,
  days,
  pending,
  onDays,
  failed,
}: StudentOverviewProps) {
  const [metric, setMetric] = useState<MetricKey>("weightKg");
  const { profile, targets, metrics, week } = overview;

  const { label, unit } = METRIC_LIMITS[metric];
  const series = seriesFor(metrics.points, metric);
  const average = trailingAverage(series);
  const first = series[0];
  const last = series.at(-1);
  const change = formatChange(series);

  const muscles = MUSCLE_GROUPS.filter((m) => week.setsByMuscle[m] > 0).sort(
    (a, b) => week.setsByMuscle[b] - week.setsByMuscle[a],
  );

  return (
    <>
      <p className="muted last-activity">
        {`最近訓練 ${dateOrDash(overview.lastWorkoutOn)}・最近記錄飲食 ${dateOrDash(overview.lastMealOn)}`}
      </p>

      {profile === null ? (
        <section className="card">
          <p className="muted">學員還沒填個人檔案</p>
        </section>
      ) : (
        <>
          <Card title="訓練目標">
            <span className="goal-pill">{GOAL_LABELS[profile.goal]}</span>
            {profile.goalNote && (
              <p className="goal-note">{profile.goalNote}</p>
            )}
          </Card>
          <Card title="基本資料">
            <dl className="fact-grid">
              <div>
                <dt>性別</dt>
                <dd>{SEX_LABELS[profile.sex]}</dd>
              </div>
              <div>
                <dt>年齡</dt>
                <dd className="num">{`${profile.age} 歲`}</dd>
              </div>
              <div>
                <dt>身高</dt>
                <dd className="num">{`${profile.heightCm} cm`}</dd>
              </div>
              <div>
                <dt>體重</dt>
                <dd className="num">{`${profile.weightKg} kg`}</dd>
              </div>
              <div className="span-2">
                <dt>活動量</dt>
                <dd>{ACTIVITY_LABELS[profile.activityLevel]}</dd>
              </div>
            </dl>
          </Card>
          <Card title="每日目標">
            {targets ? (
              <div className="target-tiles">
                {(
                  [
                    [targets.kcal, "大卡"],
                    [targets.proteinG, "蛋白質 g"],
                    [targets.carbG, "碳水 g"],
                    [targets.fatG, "脂肪 g"],
                  ] as const
                ).map(([value, name]) => (
                  <p className="target-tile" key={name}>
                    <strong className="num">{formatNumber(value)}</strong>
                    <span className="muted">{name}</span>
                  </p>
                ))}
              </div>
            ) : (
              <p className="muted">還沒有每日目標</p>
            )}
          </Card>
        </>
      )}

      <Card title="身體數據" busy={pending !== null}>
        <div className="seg" role="group" aria-label="時間範圍">
          {RANGES.map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={(pending ?? days) === r}
              onClick={() => onDays(r)}
            >
              {r} 天
            </button>
          ))}
        </div>
        {metrics.points.length === 0 ? (
          <p className="muted">還沒有記錄</p>
        ) : (
          <>
            <div className="seg" role="group" aria-label="指標">
              {KEYS.map((k) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={metric === k}
                  onClick={() => setMetric(k)}
                >
                  {METRIC_LIMITS[k].label}
                </button>
              ))}
            </div>
            {first && last ? (
              <>
                <TrendChart
                  points={series}
                  average={average}
                  label={label}
                  unit={unit}
                  days={days}
                  markExtremes
                />
                <p className="muted num">
                  {`${shortDate(first.date)}–${shortDate(last.date)}・${days} 天內 ${change}${change === "—" ? "" : ` ${unit}`}`}
                </p>
              </>
            ) : (
              <p className="muted">這段期間沒有{label}紀錄</p>
            )}
          </>
        )}
        {failed && (
          <p className="error-text" role="alert">
            載入失敗，請再試一次。
          </p>
        )}
      </Card>

      <Card title="本週訓練">
        <div className="stat-pair">
          <p className="stat">
            <span className="stat-value">
              <span className="num">{week.sessions}</span>
              <small>次</small>
            </span>
            <span className="stat-label">訓練</span>
          </p>
          <p className="stat">
            <span className="stat-value">
              <span className="num">{week.cardioMinutes}</span>
              <small>分</small>
            </span>
            <span className="stat-label">有氧</span>
          </p>
        </div>
        <p className="muted">
          {muscles.length > 0
            ? muscles
                .map(
                  (m) => `${MUSCLE_GROUP_LABELS[m]} ${week.setsByMuscle[m]} 組`,
                )
                .join("・")
            : "本週還沒有重量訓練"}
        </p>
      </Card>
    </>
  );
}
