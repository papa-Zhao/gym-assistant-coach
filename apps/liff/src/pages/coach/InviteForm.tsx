import { useEffect, useState } from "react";
import {
  COACH_INVITE_MAX_DAYS,
  addDays,
  rangeCoveredByRules,
  taipeiDate,
  timeOptions,
  type CoachBooking,
  type CoachStudent,
  type WeeklyRule,
} from "@gac/shared";
import { ApiHttpError, failureMessage } from "../../api";
import { createInvite, getCoachStudents, getRules } from "../../coachApi";
import { isAuthExpired } from "../workout/fields";

interface InviteFormProps {
  upcoming: CoachBooking[];
  onSent: (studentName: string) => void;
  onClose: () => void;
  onFatal: (err?: unknown) => void;
}

const TIMES = timeOptions().filter((t) => t !== "24:00");

export function InviteForm({
  upcoming,
  onSent,
  onClose,
  onFatal,
}: InviteFormProps) {
  const today = taipeiDate(new Date());
  const [students, setStudents] = useState<CoachStudent[] | null>(null);
  const [rules, setRules] = useState<WeeklyRule[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [studentId, setStudentId] = useState("");
  const [date, setDate] = useState(today);
  const [time, setTime] = useState("19:00");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const fail = (err: unknown) => {
      if (!live) return;
      if (isAuthExpired(err)) return onFatal(err);
      setLoadError(failureMessage(err, "讀取失敗，請稍後再試。"));
    };
    getCoachStudents().then((res) => {
      if (!live) return;
      setStudents(res.students);
      setStudentId(res.students[0]?.userId ?? "");
    }, fail);
    // The rules only drive a hint; a failure there is not worth blocking on.
    getRules().then(
      (res) => {
        if (live) setRules(res.rules);
      },
      (err: unknown) => {
        if (live && isAuthExpired(err)) onFatal(err);
      },
    );
    return () => {
      live = false;
    };
  }, [onFatal]);

  if (loadError)
    return (
      <section className="card stack">
        <p className="error-text" role="alert">
          {loadError}
        </p>
        <button type="button" className="secondary" onClick={onClose}>
          關閉
        </button>
      </section>
    );
  if (!students) return <section className="card stack" aria-busy="true" />;
  if (students.length === 0)
    return (
      <section className="card stack">
        <p className="muted">還沒有學員，先到「學員」分頁分享邀請連結</p>
        <button type="button" className="secondary" onClick={onClose}>
          關閉
        </button>
      </section>
    );

  const dateValid =
    date >= today && date <= addDays(today, COACH_INVITE_MAX_DAYS);
  const startsAt = `${date}T${time}:00+08:00`;
  const outsideRules =
    dateValid &&
    rules !== null &&
    !rangeCoveredByRules(
      rules,
      startsAt,
      new Date(Date.parse(startsAt) + 3_600_000).toISOString(),
    );

  // Warning only: the server's 409 stays authoritative (it also knows the
  // student's other lessons, which the coach cannot see).
  const slotStart = Date.parse(startsAt);
  const overlapsOwn =
    dateValid &&
    upcoming.some(
      (b) =>
        Date.parse(b.startsAt) < slotStart + 3_600_000 &&
        Date.parse(b.endsAt) > slotStart,
    );

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await createInvite(studentId, startsAt);
      const name = students.find((s) => s.userId === studentId)?.displayName;
      onSent(name ?? "學員");
    } catch (err) {
      if (isAuthExpired(err)) return onFatal(err);
      const status = err instanceof ApiHttpError ? err.status : 0;
      setError(
        status === 409
          ? "這個時間你或學員已經有課了"
          : status === 400
            ? "時間不在可排範圍內"
            : failureMessage(err, "沒有成功，請稍後再試。"),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card stack" aria-label="排課">
      <label className="field">
        學員
        <select
          value={studentId}
          onChange={(e) => setStudentId(e.target.value)}
        >
          {students.map((s) => (
            <option key={s.userId} value={s.userId}>
              {s.displayName}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        日期
        <input
          type="date"
          value={date}
          min={today}
          max={addDays(today, COACH_INVITE_MAX_DAYS)}
          onChange={(e) => setDate(e.target.value)}
        />
      </label>
      <label className="field">
        時間
        <select value={time} onChange={(e) => setTime(e.target.value)}>
          {TIMES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      </label>
      {outsideRules && (
        <p className="muted">這個時間不在你的每週時段內，仍可排課</p>
      )}
      {overlapsOwn && <p className="muted">這個時間你已經有其他課了</p>}
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      <button
        type="button"
        disabled={busy || !dateValid}
        onClick={() => void submit()}
      >
        送出邀請
      </button>
      <button type="button" className="secondary" onClick={onClose}>
        取消
      </button>
    </section>
  );
}
