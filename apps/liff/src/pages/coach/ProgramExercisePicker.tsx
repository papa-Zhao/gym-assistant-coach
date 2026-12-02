import { useEffect, useMemo, useState } from "react";
import {
  EQUIPMENT_LABELS,
  MUSCLE_GROUPS,
  MUSCLE_GROUP_LABELS,
  PROGRAM_LIMITS,
  type Exercise,
  type MuscleGroup,
} from "@gac/shared";
import { Icon } from "../../components/Icon";
import { Skeleton } from "../../components/Skeleton";
import { LoadError } from "./LoadError";
import type { ReportError } from "./StudentDetail";

interface ProgramExercisePickerProps {
  loadExercises: () => Promise<Exercise[]>;
  report: ReportError;
  /** Exercises already in the program; shown but not selectable. */
  alreadyIds: ReadonlySet<string>;
  /** How many more the program can take. */
  room: number;
  /** The picked exercises, in the order they were tapped. */
  onDone: (picked: Exercise[]) => void;
  onClose: () => void;
}

export const DEFAULT_SETS = 3;
export const DEFAULT_REPS = 10;

const subtitle = (e: Exercise) =>
  [
    e.muscleGroup && MUSCLE_GROUP_LABELS[e.muscleGroup],
    EQUIPMENT_LABELS[e.equipment],
  ]
    .filter(Boolean)
    .join("・");

/** Pick several built-in strength exercises at once. */
export function ProgramExercisePicker({
  loadExercises,
  report,
  alreadyIds,
  room,
  onDone,
  onClose,
}: ProgramExercisePickerProps) {
  const [all, setAll] = useState<Exercise[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState("");
  const [muscle, setMuscle] = useState<MuscleGroup | null>(null);
  const [picked, setPicked] = useState<Exercise[]>([]);

  useEffect(() => {
    let live = true;
    loadExercises().then(
      (list) => {
        if (live) setAll(list);
      },
      (err: unknown) => {
        if (live) report(err, () => setFailed(true));
      },
    );
    return () => {
      live = false;
    };
  }, [loadExercises, report, attempt]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (all ?? []).filter(
      (e) =>
        (muscle === null || e.muscleGroup === muscle) &&
        (q === "" ||
          e.nameZh.toLowerCase().includes(q) ||
          (e.nameEn ?? "").toLowerCase().includes(q)),
    );
  }, [all, query, muscle]);

  const pickedIds = new Set(picked.map((e) => e.id));
  const full = picked.length >= room;

  const toggle = (e: Exercise) =>
    setPicked((list) =>
      list.some((p) => p.id === e.id)
        ? list.filter((p) => p.id !== e.id)
        : list.length >= room
          ? list
          : [...list, e],
    );

  const chip = (value: MuscleGroup | null, label: string) => (
    <button
      key={value ?? "all"}
      type="button"
      className="chip"
      aria-pressed={muscle === value}
      onClick={() => setMuscle(value)}
    >
      {label}
    </button>
  );

  return (
    <div className="program-picker">
      <div className="program-picker-head">
        <h1>加入動作</h1>
        <button
          type="button"
          className="icon-btn"
          aria-label="關閉"
          onClick={onClose}
        >
          <Icon name="x" size={24} />
        </button>
      </div>

      <label htmlFor="program-search" className="sr-only">
        搜尋動作
      </label>
      <div className="program-search">
        <Icon name="search" />
        <input
          id="program-search"
          type="search"
          placeholder="搜尋，例如：臥推"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      <div className="chips program-muscles" role="group" aria-label="肌群">
        {chip(null, "全部")}
        {MUSCLE_GROUPS.map((m) => chip(m, MUSCLE_GROUP_LABELS[m]))}
      </div>

      {all === null ? (
        failed ? (
          <LoadError
            onRetry={() => {
              setFailed(false);
              setAttempt((a) => a + 1);
            }}
          />
        ) : (
          <Skeleton layout="rows" />
        )
      ) : shown.length === 0 ? (
        <p className="card muted program-picker-empty">
          找不到動作，換個關鍵字或肌群
        </p>
      ) : (
        <ul className="card program-picker-list">
          {shown.map((e) => {
            const already = alreadyIds.has(e.id);
            const selected = pickedIds.has(e.id);
            return (
              <li key={e.id}>
                <button
                  type="button"
                  className="program-pick-row"
                  aria-pressed={already ? undefined : selected}
                  disabled={already || (full && !selected)}
                  onClick={() => toggle(e)}
                >
                  <span className="row-name">
                    <strong>{e.nameZh}</strong>
                    <span className="muted">
                      {subtitle(e)}
                      {already && "・已在課表中"}
                    </span>
                  </span>
                  {!already &&
                    (selected ? (
                      <span className="pick-tag picked">
                        <Icon name="check" size={14} />
                        已選
                      </span>
                    ) : (
                      <span className="pick-tag">
                        <Icon name="plus" size={14} />
                        選擇
                      </span>
                    ))}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <div className="bottom-bar program-picker-bar">
        <span className="muted">
          {full
            ? `課表最多 ${PROGRAM_LIMITS.items} 個動作，已經選滿`
            : `再點一次可以取消；加入後預設 ${DEFAULT_SETS} 組 × ${DEFAULT_REPS} 下`}
        </span>
        <button
          type="button"
          disabled={picked.length === 0}
          onClick={() => onDone(picked)}
        >
          完成（已選 {picked.length} 個）
        </button>
      </div>
    </div>
  );
}
