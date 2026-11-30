import {
  timeOptions,
  validateRules,
  type ConflictBooking,
  MAX_RULES,
  type WeeklyRule,
} from "@gac/shared";
import { useEffect, useRef, useState } from "react";
import { failureMessage } from "../../api";
import { getRules, saveRules } from "../../coachApi";
import { isAuthExpired } from "../workout/fields";
import { ConflictsCard } from "./ConflictsCard";

const TIMES = timeOptions();
// Monday first; stored weekday stays 0 = Sunday.
const WEEK: { weekday: number; name: string }[] = [
  { weekday: 1, name: "週一" },
  { weekday: 2, name: "週二" },
  { weekday: 3, name: "週三" },
  { weekday: 4, name: "週四" },
  { weekday: 5, name: "週五" },
  { weekday: 6, name: "週六" },
  { weekday: 0, name: "週日" },
];

interface Row {
  key: number;
  rule: WeeklyRule;
}

interface WeeklyRulesEditorProps {
  onFatal: (err?: unknown) => void;
}

export function WeeklyRulesEditor({ onFatal }: WeeklyRulesEditorProps) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const nextKey = useRef(0);
  const toRows = (list: WeeklyRule[]): Row[] =>
    list.map((rule) => ({ key: nextKey.current++, rule }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [conflicts, setConflicts] = useState<ConflictBooking[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    getRules()
      .then((res) => {
        if (!live) return;
        setLoadError(null);
        setRows(toRows(res.rules));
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

  // Never show an editable empty week after a failed load: saving would
  // replace the coach's real rules.
  if (!rows) {
    if (!loadError) return <section className="card stack" aria-busy="true" />;
    return (
      <section className="card stack">
        <h2>每週時段</h2>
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

  const rules = rows.map((r) => r.rule);
  const edit = (next: Row[]) => {
    setRows(next);
    setSaved(false);
    setError(null);
  };
  const patch = (index: number, change: Partial<WeeklyRule>) =>
    edit(
      rows.map((r, i) =>
        i === index ? { ...r, rule: { ...r.rule, ...change } } : r,
      ),
    );

  const save = async () => {
    if (validateRules(rules) !== "ok") {
      setSaved(false);
      setError(
        rules.length > MAX_RULES
          ? `最多 ${MAX_RULES} 段時段`
          : "時段有重疊，或短於 1 小時，請調整",
      );
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await saveRules(rules);
      setRows(toRows(res.rules));
      setConflicts(res.conflicts);
      setSaved(true);
    } catch (err) {
      if (isAuthExpired(err)) return onFatal(err);
      setError(failureMessage(err, "沒有成功，請稍後再試。"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card stack">
      <h2>每週時段</h2>
      {rows.length === 0 && (
        <p className="muted">還沒設定時段，學員看不到可以預約的空檔</p>
      )}
      <ul className="week-rules">
        {WEEK.map(({ weekday, name }) => {
          const segments = rows
            .map((row, index) => ({ row, index }))
            .filter(({ row }) => row.rule.weekday === weekday);
          return (
            <li key={weekday} className="week-row">
              <span className="week-name">{name}</span>
              <div className="week-segments">
                {segments.map(({ row, index }, n) => {
                  const rule = row.rule;
                  return (
                    <div key={row.key} className="segment">
                      <select
                        aria-label={`${name} 開始時間 ${n + 1}`}
                        value={rule.startTime}
                        onChange={(e) =>
                          patch(index, { startTime: e.target.value })
                        }
                      >
                        {TIMES.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                      <span aria-hidden="true">–</span>
                      <select
                        aria-label={`${name} 結束時間 ${n + 1}`}
                        value={rule.endTime}
                        onChange={(e) =>
                          patch(index, { endTime: e.target.value })
                        }
                      >
                        {TIMES.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={`刪除${name} ${rule.startTime}–${rule.endTime}`}
                        onClick={() => edit(rows.filter((_, i) => i !== index))}
                      >
                        <svg
                          width="20"
                          height="20"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          aria-hidden="true"
                        >
                          <path d="M6 6l12 12M18 6L6 18" />
                        </svg>
                      </button>
                    </div>
                  );
                })}
                <button
                  type="button"
                  className="text-button"
                  onClick={() =>
                    edit([
                      ...rows,
                      ...toRows([
                        { weekday, startTime: "19:00", endTime: "22:00" },
                      ]),
                    ])
                  }
                >
                  ＋ 加一段
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {saved && <p className="muted">已儲存</p>}
      {saved && conflicts.length > 0 && (
        <ConflictsCard
          title={`以下 ${conflicts.length} 堂學員自己約的課不在新時段內`}
          conflicts={conflicts}
        />
      )}
      <button type="button" disabled={busy} onClick={() => void save()}>
        儲存每週時段
      </button>
    </section>
  );
}
