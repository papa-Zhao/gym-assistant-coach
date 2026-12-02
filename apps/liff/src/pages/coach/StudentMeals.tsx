import { useEffect, useId, useState } from "react";
import {
  MEAL_TYPE_LABELS,
  addDays,
  taipeiDate,
  type CoachStudentMealsDay,
  type MealDetail,
  type Nutrition,
  type Targets,
  type ThreadSummary,
} from "@gac/shared";
import { shortDate } from "../../bodyMetricsView";
import { getStudentMeals } from "../../coachApi";
import { Icon } from "../../components/Icon";
import { Skeleton } from "../../components/Skeleton";
import { CoachRecordComments } from "./CoachRecordComments";
import { LoadError } from "./LoadError";
import type { ReportError } from "./StudentDetail";

interface StudentMealsProps {
  studentId: string;
  studentName: string;
  /** From the overview; null hides the progress bar. */
  targets: Targets | null;
  report: ReportError;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

function macroLine(n: Nutrition): string {
  return `蛋白質 ${round1(n.proteinG)} g・碳水 ${round1(n.carbG)} g・脂肪 ${round1(n.fatG)} g`;
}

function DayTotal({
  consumed,
  target,
}: {
  consumed: Nutrition;
  target: number | null;
}) {
  const id = useId();
  return (
    <section className="card stack" aria-labelledby={id}>
      <h2 id={id}>當日合計</h2>
      <p className="day-kcal">
        <span className="metric-value num">
          {consumed.kcal.toLocaleString("en-US")}
        </span>
        <span className="metric-unit">
          {target === null
            ? "kcal"
            : `／ ${target.toLocaleString("en-US")} kcal`}
        </span>
      </p>
      {target !== null && (
        <div
          className="bar-track"
          role="progressbar"
          aria-label="當日熱量"
          aria-valuemin={0}
          aria-valuemax={target}
          aria-valuenow={Math.min(consumed.kcal, target)}
        >
          <span
            className="bar-fill"
            style={{
              width: `${Math.min(100, Math.round((consumed.kcal / target) * 100))}%`,
            }}
          />
        </div>
      )}
      <p className="muted num">{macroLine(consumed)}</p>
    </section>
  );
}

interface MealCardProps {
  meal: MealDetail;
  studentId: string;
  studentName: string;
  summary: ThreadSummary | undefined;
  commentsOpen: boolean;
  onToggleComments: () => void;
  report: ReportError;
}

function MealCard({
  meal,
  studentId,
  studentName,
  summary,
  commentsOpen,
  onToggleComments,
  report,
}: MealCardProps) {
  const id = useId();
  // Signed urls expire; a failed load just hides the photo.
  const [photoFailed, setPhotoFailed] = useState(false);
  const name = MEAL_TYPE_LABELS[meal.mealType];
  return (
    <section className="card stack coach-meal" aria-labelledby={id}>
      <div className="coach-meal-head">
        <h2 id={id}>{name}</h2>
        <span className="num">{meal.total.kcal} kcal</span>
      </div>
      {meal.photoUrl !== null && !photoFailed && (
        <a
          className="coach-meal-photo"
          href={meal.photoUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`放大${name}照片`}
        >
          <img
            className="meal-photo"
            src={meal.photoUrl}
            alt=""
            onError={() => setPhotoFailed(true)}
          />
        </a>
      )}
      <ul className="coach-meal-items">
        {meal.items.map((i) => (
          <li key={i.id} className="num">
            {`${i.name} ${i.quantity}${i.unit}・${i.kcal} kcal`}
          </li>
        ))}
      </ul>
      <p className="muted num">{macroLine(meal.total)}</p>
      <CoachRecordComments
        studentId={studentId}
        studentName={studentName}
        kind="meal"
        id={meal.id}
        title={name}
        replyLabel="回覆這一餐"
        summary={summary}
        open={commentsOpen}
        onToggle={onToggleComments}
        report={report}
      />
    </section>
  );
}

/** One day of the student's confirmed meals, with a date stepper. */
export function StudentMeals({
  studentId,
  studentName,
  targets,
  report,
}: StudentMealsProps) {
  const [today] = useState(() => taipeiDate(new Date()));
  const [date, setDate] = useState(today);
  const [day, setDay] = useState<CoachStudentMealsDay | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  // Bumped by 重試 to fetch the same date again.
  const [attempt, setAttempt] = useState(0);
  // One meal's comments open at a time.
  const [openId, setOpenId] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    getStudentMeals(studentId, date).then(
      (res) => {
        if (!live) return;
        setDay(res);
        setBusy(false);
        setFailed(false);
      },
      (err: unknown) => {
        if (!live) return;
        setBusy(false);
        report(err, () => setFailed(true));
      },
    );
    return () => {
      live = false;
    };
  }, [studentId, date, attempt, report]);

  const step = (n: number) => {
    setBusy(true);
    setFailed(false);
    setDate((d) => addDays(d, n));
  };

  const target = targets && targets.kcal > 0 ? targets.kcal : null;
  // Keep the previous day on screen while the next one loads; after a
  // failure it no longer matches the stepper, so hide it.
  const shown = day && (day.date === date || busy) ? day : null;

  return (
    <>
      <div className="date-stepper">
        <button
          type="button"
          className="icon-btn"
          aria-label="前一天"
          onClick={() => step(-1)}
        >
          <Icon name="chevronLeft" size={24} />
        </button>
        <span className="date-stepper-label num">
          {`${shortDate(date)}${date === today ? "（今天）" : ""}`}
        </span>
        <button
          type="button"
          className="icon-btn"
          aria-label="後一天"
          disabled={date >= today}
          onClick={() => step(1)}
        >
          <Icon name="chevronRight" size={24} />
        </button>
      </div>
      {failed ? (
        <LoadError
          onRetry={() => {
            setFailed(false);
            setBusy(true);
            setAttempt((a) => a + 1);
          }}
        />
      ) : day === null ? (
        <Skeleton layout="rows" />
      ) : (
        shown && (
          <div aria-busy={busy || undefined}>
            {shown.meals.length === 0 ? (
              <section className="card">
                <p className="muted">這天沒有已確認的餐點</p>
              </section>
            ) : (
              <>
                <DayTotal consumed={shown.consumed} target={target} />
                {shown.meals.map((m) => (
                  <MealCard
                    key={m.id}
                    meal={m}
                    studentId={studentId}
                    studentName={studentName}
                    summary={shown.comments[m.id]}
                    commentsOpen={openId === m.id}
                    onToggleComments={() =>
                      setOpenId((o) => (o === m.id ? null : m.id))
                    }
                    report={report}
                  />
                ))}
              </>
            )}
          </div>
        )
      )}
    </>
  );
}
