import { useState, useEffect, type FormEvent } from "react";
import {
  METRIC_LIMITS,
  type BodyMetricsResponse,
  type MetricKey,
  type Exercise,
  type PastWorkout,
} from "@gac/shared";
import { apiFetch, failureMessage } from "../api";
import { isAuthExpired } from "./workout/fields";
import { WorkoutHistory } from "./WorkoutHistory";

type Props = { date: string; onFatal: (err?: unknown) => void };
const keys = Object.keys(METRIC_LIMITS) as MetricKey[];
export function PastDay({ date, onFatal }: Props) {
  const [revision, refresh] = useState(0);
  const [adding, add] = useState(false);
  return (
    <>
      <section className="card stack">
        <h2>訓練紀錄</h2>
        <WorkoutHistory key={revision} date={date} onFatal={onFatal} />
        {revision > 0 && !adding && <p role="status">訓練已補登</p>}
        {adding ? (
          <WorkoutForm
            date={date}
            onFatal={onFatal}
            finish={(saved) => {
              add(false);
              if (saved) refresh((v) => v + 1);
            }}
          />
        ) : (
          <button type="button" onClick={() => add(true)}>
            補登訓練
          </button>
        )}
      </section>
      <PastMetrics date={date} onFatal={onFatal} />
    </>
  );
}

function PastMetrics({ date, onFatal }: Props) {
  const [data, setData] = useState<BodyMetricsResponse>();
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let live = true;
    apiFetch<BodyMetricsResponse>(`/body-metrics?date=${date}`).then(
      (res) => {
        if (live) setData(res);
      },
      (err) => {
        if (live) {
          if (isAuthExpired(err)) onFatal(err);
          else setError("無法讀取身體數據");
        }
      },
    );
    return () => {
      live = false;
    };
  }, [date, onFatal, attempt]);
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const values = new FormData(e.currentTarget);
    const body: Partial<Record<MetricKey, number>> = {};
    for (const key of keys) {
      const val = values.get(key);
      if (val && Number(val) !== data?.points[0]?.[key])
        body[key] = Number(val);
    }
    if (!Object.keys(body).length) {
      setError("請輸入要新增或修改的數值。");
      return;
    }
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      setData(
        await apiFetch<BodyMetricsResponse>(`/body-metrics/${date}`, {
          method: "PUT",
          body: JSON.stringify(body),
        }),
      );
      setSaved(true);
    } catch (err) {
      if (isAuthExpired(err)) onFatal(err);
      else setError(failureMessage(err, "未儲存，請再試一次。"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card stack">
      <h2>身體數據</h2>
      {data ? (
        <form
          key={JSON.stringify(data.points)}
          className="stack"
          onSubmit={(e) => void save(e)}
          onChange={() => {
            setSaved(false);
            setError("");
          }}
        >
          <p className="muted">只更新填寫的欄位，留空會保留原值。</p>
          {keys.map((key) => {
            const { min, max, label, unit } = METRIC_LIMITS[key];
            return (
              <label key={key} className="field">
                {label}（{unit}）
                <input
                  disabled={busy}
                  type="number"
                  inputMode="decimal"
                  step="0.1"
                  min={min}
                  max={max}
                  name={key}
                  defaultValue={data.points[0]?.[key] ?? ""}
                />
              </label>
            );
          })}
          <button disabled={busy}>{busy ? "儲存中…" : "儲存身體數據"}</button>
        </form>
      ) : error ? (
        <button
          onClick={() => {
            setError("");
            retry((v) => v + 1);
          }}
        >
          重新讀取
        </button>
      ) : (
        <p role="status">讀取中…</p>
      )}
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
      {saved && <p role="status">已儲存 {date} 的數據</p>}
    </section>
  );
}
type Row = {
  id: number;
  exerciseId: string;
  weight: string;
  reps: string;
  minutes: string;
};
const blank = (id: number): Row => ({
  id,
  exerciseId: "",
  weight: "",
  reps: "",
  minutes: "",
});
function WorkoutForm({
  date,
  onFatal,
  finish,
}: Props & { finish: (saved: boolean) => void }) {
  const [choices, setChoices] = useState<Exercise[]>([]);
  const [rows, setRows] = useState<Row[]>([blank(1)]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    apiFetch<Exercise[]>("/exercises").then(
      (res) => {
        if (live) setChoices(res);
      },
      (err) => {
        if (live) {
          if (isAuthExpired(err)) onFatal(err);
          else setError("無法載入動作，請取消後重試。");
        }
      },
    );
    return () => {
      live = false;
    };
  }, [onFatal]);
  const kind = (row: Row) =>
    choices.find((ex) => ex.id === row.exerciseId)?.kind;
  function update(row: Row, change: Partial<Row>) {
    setRows((old) =>
      old.map((r) => (r.id === row.id ? { ...r, ...change } : r)),
    );
  }
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = new FormData(e.currentTarget);
    const input: PastWorkout = {
      date,
      startTime: String(form.get("time")),
      durationMin: Number(form.get("duration")),
      entries: rows.map((r) =>
        kind(r) === "cardio"
          ? {
              exerciseId: r.exerciseId,
              kind: "cardio",
              durationMin: Number(r.minutes),
            }
          : {
              exerciseId: r.exerciseId,
              kind: "strength",
              weightKg: Number(r.weight),
              reps: Number(r.reps),
            },
      ),
    };
    if (
      input.entries.reduce(
        (sum, e) => sum + (e.kind === "cardio" ? e.durationMin : 0),
        0,
      ) > input.durationMin
    ) {
      setError("有氧總時間不能超過訓練時間。");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await apiFetch("/workouts/history", {
        method: "POST",
        body: JSON.stringify(input),
      });
      finish(true);
    } catch (err) {
      if (isAuthExpired(err)) onFatal(err);
      else setError(failureMessage(err, "補登失敗，請確認時間與數值。"));
      setBusy(false);
    }
  }
  return (
    <form className="stack" onSubmit={(e) => void save(e)}>
      <h3>補登 {date} 的訓練</h3>
      <label className="field">
        開始時間（台北）
        <input type="time" required name="time" disabled={busy} />
      </label>
      <label className="field">
        訓練時間（分鐘）
        <input
          type="number"
          inputMode="numeric"
          min={1}
          max={1440}
          required
          name="duration"
          disabled={busy}
        />
      </label>
      {rows.map((row, i) => (
        <fieldset key={row.id} disabled={busy} className="stack">
          <legend>第 {i + 1} 筆</legend>
          <label className="field">
            動作
            <select
              required
              value={row.exerciseId}
              onChange={(e) =>
                update(row, { ...blank(row.id), exerciseId: e.target.value })
              }
            >
              <option value="">選擇動作</option>
              {choices.map((ex) => (
                <option key={ex.id} value={ex.id}>
                  {ex.nameZh}
                </option>
              ))}
            </select>
          </label>
          {kind(row) === "cardio" ? (
            <label className="field">
              有氧分鐘
              <input
                type="number"
                inputMode="numeric"
                required
                min={1}
                max={600}
                value={row.minutes}
                onChange={(e) => update(row, { minutes: e.target.value })}
              />
            </label>
          ) : (
            kind(row) === "strength" && (
              <>
                <label className="field">
                  重量（kg）
                  <input
                    type="number"
                    inputMode="decimal"
                    required
                    step="0.1"
                    min={0}
                    max={500}
                    value={row.weight}
                    onChange={(e) => update(row, { weight: e.target.value })}
                  />
                </label>
                <label className="field">
                  次數
                  <input
                    type="number"
                    inputMode="numeric"
                    required
                    min={1}
                    max={100}
                    value={row.reps}
                    onChange={(e) => update(row, { reps: e.target.value })}
                  />
                </label>
              </>
            )
          )}
          {rows.length > 1 && (
            <button
              type="button"
              className="text-button"
              onClick={() => setRows(rows.filter((r) => r.id !== row.id))}
            >
              移除第 {i + 1} 筆
            </button>
          )}
        </fieldset>
      ))}
      <div className="card-links">
        <button
          type="button"
          className="secondary"
          disabled={busy || rows.length >= 200}
          onClick={() => setRows([...rows, blank((rows.at(-1)?.id ?? 0) + 1)])}
        >
          ＋ 加動作
        </button>
        <button
          type="button"
          className="secondary"
          disabled={busy || rows.length >= 200 || !rows.at(-1)?.exerciseId}
          onClick={() => {
            const last = rows.at(-1);
            if (last) setRows([...rows, { ...last, id: last.id + 1 }]);
          }}
        >
          複製上一筆
        </button>
      </div>
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
      <button disabled={busy || !choices.length}>
        {busy ? "儲存中…" : "儲存訓練"}
      </button>
      <button
        type="button"
        className="secondary"
        disabled={busy}
        onClick={() => finish(false)}
      >
        取消
      </button>
    </form>
  );
}
