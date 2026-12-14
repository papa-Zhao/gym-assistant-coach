import { useState } from "react";
import { shortDate } from "../bodyMetricsView";
interface Point {
  date: string;
  value: number;
}

interface TrendChartProps {
  points: Point[];
  average: Point[];
  label: string;
  unit: string;
  /** Window length, used only for the accessible name. */
  days?: number;
  /** Label the highest and lowest daily values. */
  markExtremes?: boolean;
  interactive?: boolean;
}

const W = 320;
const H = 160;
const PAD_X = 12;
const PAD_Y = 12;

const dayNumber = (date: string) =>
  Date.parse(`${date}T00:00:00Z`) / 86_400_000;

/** Hand-written SVG: daily dots plus a trailing-average line. */
export function TrendChart({
  points,
  average,
  label,
  unit,
  days,
  markExtremes = false,
  interactive = false,
}: TrendChartProps) {
  const [date, select] = useState<string>();
  const left = interactive ? 50 : PAD_X;
  const values = [...points, ...average].map((p) => p.value);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const margin = (hi - lo) * 0.1;
  const min = lo - margin;
  const span = hi - lo + margin * 2;

  const dates = points.map((p) => dayNumber(p.date));
  const x0 = Math.min(...dates);
  const xSpan = Math.max(...dates) - x0;

  const x = (date: string) =>
    xSpan === 0
      ? W / 2
      : left + ((dayNumber(date) - x0) / xSpan) * (W - left - PAD_X);
  // A flat series (one point, or all equal) sits on the middle line.
  const y = (value: number) =>
    span === 0 ? H / 2 : H - PAD_Y - ((value - min) / span) * (H - PAD_Y * 2);

  const first = points[0];
  const last = points.at(-1);
  const name = `${days ? `${label} ${days} 天` : label}趨勢：從 ${first?.value} 到 ${last?.value} ${unit}`;
  // First occurrence wins on ties; a flat series has nothing to mark.
  const high = points.reduce<Point | undefined>(
    (best, p) => (best && best.value >= p.value ? best : p),
    undefined,
  );
  const low = points.reduce<Point | undefined>(
    (best, p) => (best && best.value <= p.value ? best : p),
    undefined,
  );
  const extremes =
    markExtremes && high && low && high.value !== low.value
      ? [
          { point: high, text: `最高 ${high.value}`, dy: -9 },
          { point: low, text: `最低 ${low.value}`, dy: 17 },
        ]
      : [];
  // Keep the labels inside the chart horizontally.
  const labelX = (date: string) =>
    Math.min(W - PAD_X - 24, Math.max(PAD_X + 24, x(date)));
  const line = average.map((p) => `${x(p.date)},${y(p.value)}`).join(" ");

  const selected = points.find((p) => p.date === date) ?? last;
  const index = selected ? points.indexOf(selected) : -1;
  const ticks = lo === hi ? [lo] : [hi, (lo + hi) / 2, lo];
  return (
    <>
      <svg
        onClick={
          interactive
            ? (e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const target = ((e.clientX - rect.left) * W) / rect.width;
                if (first)
                  select(
                    points.reduce(
                      (best, p) =>
                        Math.abs(x(p.date) - target) <
                        Math.abs(x(best.date) - target)
                          ? p
                          : best,
                      first,
                    ).date,
                  );
              }
            : undefined
        }
        className="chart"
        role="img"
        aria-label={name}
        viewBox={`0 0 ${W} ${interactive ? H + 24 : H}`}
        width="100%"
      >
        {interactive && selected && (
          <>
            {ticks.map((t) => (
              <g key={t}>
                <line
                  x1={left}
                  x2={W - PAD_X}
                  y1={y(t)}
                  y2={y(t)}
                  stroke="var(--color-border)"
                />
                <text
                  x={left - 8}
                  y={y(t) + 4}
                  textAnchor="end"
                  fontSize="13"
                  fill="var(--color-text-muted)"
                >
                  {Number(t.toFixed(2))}
                </text>
              </g>
            ))}
            {points
              .filter((_, i) => i === 0 || i === points.length - 1)
              .map((p) => (
                <text
                  key={p.date}
                  x={x(p.date)}
                  y={H + 15}
                  textAnchor={
                    points.length === 1
                      ? "middle"
                      : p === first
                        ? "start"
                        : "end"
                  }
                  fontSize="13"
                  fill="var(--color-text-muted)"
                >
                  {shortDate(p.date)}
                </text>
              ))}
            <line
              x1={x(selected.date)}
              x2={x(selected.date)}
              y1={PAD_Y}
              y2={H - PAD_Y}
              stroke="var(--color-text-muted)"
              strokeDasharray="3 4"
            />
          </>
        )}
        {average.length > 1 && (
          <polyline
            points={line}
            fill="none"
            stroke="var(--color-primary)"
            strokeWidth={3}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
        {points.map((p, i) => (
          <circle
            key={p.date}
            cx={x(p.date)}
            cy={y(p.value)}
            r={
              interactive && p === selected
                ? 6
                : i === points.length - 1
                  ? 5
                  : 3
            }
            stroke={
              interactive && p === selected ? "var(--color-text)" : undefined
            }
            fill="var(--color-chart-daily)"
          />
        ))}
        {extremes.map(({ point, text, dy }) => (
          <text
            key={text}
            x={labelX(point.date)}
            y={y(point.value) + dy}
            textAnchor="middle"
            fontSize={11}
            fill="var(--color-text-muted)"
            aria-hidden="true"
          >
            {text}
          </text>
        ))}
      </svg>
      {interactive && selected && (
        <>
          <div className="chart-steps">
            <button
              className="secondary"
              type="button"
              aria-label="上一筆"
              disabled={index <= 0}
              onClick={() => select(points[index - 1]?.date)}
            >
              ‹
            </button>
            <output className="num">
              {selected.date} · {selected.value} {unit}
            </output>
            <button
              className="secondary"
              type="button"
              aria-label="下一筆"
              disabled={index >= points.length - 1}
              onClick={() => select(points[index + 1]?.date)}
            >
              ›
            </button>
          </div>
          <details className="chart-history">
            <summary>歷史紀錄（{points.length} 筆）</summary>
            {[...points].reverse().map((p) => (
              <button
                key={p.date}
                type="button"
                className="text-button num"
                aria-pressed={selected === p}
                onClick={() => select(p.date)}
              >
                {p.date} · {p.value} {unit}
              </button>
            ))}
          </details>
        </>
      )}
    </>
  );
}
