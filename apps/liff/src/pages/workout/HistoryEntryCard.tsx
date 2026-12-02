import type { ReactNode } from "react";
import type { CardioEntry, WorkoutHistoryEntry, WorkoutSet } from "@gac/shared";
import { Icon } from "../../components/Icon";
import { formatRest } from "./RestTimer";

/** `2026-10-05` -> `10/5` (no leading zeros). */
function shortDate(date: string): string {
  const [, m, d] = date.split("-");
  return `${Number(m)}/${Number(d)}`;
}

function setLine(set: WorkoutSet): string {
  let line = `第 ${set.setIndex} 組\u3000${set.weightKg} kg × ${set.reps}`;
  if (set.rpe !== undefined) line += `（RPE ${set.rpe}）`;
  if (set.restSec !== undefined) line += `・休息 ${formatRest(set.restSec)}`;
  return line;
}

function cardioLine(c: CardioEntry): string {
  return [
    `${c.durationMin} 分鐘`,
    c.distanceKm !== undefined && `${c.distanceKm} km`,
    c.inclinePct !== undefined && `坡度 ${c.inclinePct}%`,
    c.speedKmh !== undefined && `${c.speedKmh} km/h`,
    c.level !== undefined && `阻力 ${c.level}`,
  ]
    .filter(Boolean)
    .join("・");
}

/**
 * One finished session: date, template, stats, then each exercise with its
 * sets. `children` go at the bottom of the card (the session's comments).
 */
export function HistoryEntryCard({
  entry,
  children,
}: {
  entry: WorkoutHistoryEntry;
  children?: ReactNode;
}) {
  let sets = 0;
  let volume = 0;
  let cardioMin = 0;
  for (const item of entry.items) {
    if ("sets" in item) {
      sets += item.sets.length;
      for (const s of item.sets) volume += s.weightKg * s.reps;
    } else {
      for (const c of item.cardio) cardioMin += c.durationMin;
    }
  }
  const stats = [
    `${entry.items.length} 個動作`,
    sets > 0 && `${sets} 組`,
    volume > 0 && `${Math.round(volume).toLocaleString("en-US")} kg`,
    cardioMin > 0 && `有氧 ${cardioMin} 分`,
  ].filter(Boolean);
  return (
    <section className="card history-card">
      <div className="card-head">
        <span className="card-icon">
          <Icon name="dumbbell" />
        </span>
        <h2>
          {shortDate(entry.date)}・{entry.templateName ?? "訓練"}
        </h2>
      </div>
      <p className="history-stats muted num">{stats.join(" · ")}</p>
      {entry.items.map((item) => (
        <div className="history-item" key={item.exercise.id}>
          <h3>{item.exercise.nameZh}</h3>
          <div className="history-sets num">
            {"sets" in item
              ? item.sets.map((s) => <p key={s.setIndex}>{setLine(s)}</p>)
              : item.cardio.map((c) => (
                  <p key={c.entryIndex}>{cardioLine(c)}</p>
                ))}
          </div>
        </div>
      ))}
      {children}
    </section>
  );
}
