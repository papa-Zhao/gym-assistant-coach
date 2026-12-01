import { useCallback, useEffect, useRef, useState } from "react";
import type { CoachStudent, CoachStudentOverview } from "@gac/shared";
import { ApiHttpError } from "../../api";
import { getStudentOverview } from "../../coachApi";
import { Icon } from "../../components/Icon";
import { Skeleton } from "../../components/Skeleton";
import { ConfirmRow } from "../workout/ConfirmRow";
import { isAuthExpired } from "../workout/fields";
import { StudentMeals } from "./StudentMeals";
import { StudentOverview, type Range } from "./StudentOverview";
import { StudentWorkouts } from "./StudentWorkouts";

/**
 * Reports a failed load. 403 and 404 are handled by the detail page; other
 * errors go to `soft` when given (shown inline), otherwise they are fatal.
 */
export type ReportError = (err: unknown, soft?: () => void) => void;

interface StudentDetailProps {
  student: CoachStudent;
  /** Leaves the detail page (the caller goes back in history). */
  onBack: () => void;
  /** The student is no longer linked (404); drop them from the list. */
  onGone: (userId: string) => void;
  /** Resolve on success; reject to show a failure message. */
  onRemove: (userId: string) => Promise<void>;
  onFatal: (err?: unknown) => void;
}

type Tab = "overview" | "workouts" | "meals";

const TABS: readonly { id: Tab; label: string }[] = [
  { id: "overview", label: "概況" },
  { id: "workouts", label: "訓練" },
  { id: "meals", label: "飲食" },
];

const FAILED = "沒有成功，請稍後再試。";

function RemoveStudent({
  student,
  onRemove,
}: {
  student: CoachStudent;
  onRemove: (userId: string) => Promise<void>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const remove = async () => {
    setBusy(true);
    setFailed(false);
    try {
      // On success the caller closes this page.
      await onRemove(student.userId);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="remove-student">
      {confirming ? (
        <ConfirmRow
          label={`移除 ${student.displayName}`}
          message="移除後他的待接受邀請會一併取消"
          confirmLabel="移除"
          busy={busy}
          onConfirm={() => void remove()}
          onCancel={() => setConfirming(false)}
        />
      ) : (
        <>
          <button
            type="button"
            className="danger-outline block"
            onClick={() => {
              setFailed(false);
              setConfirming(true);
            }}
          >
            移除學員
          </button>
          <p className="muted">
            按下後會再確認；移除後他的待接受邀請會一併取消
          </p>
        </>
      )}
      {failed && (
        <p className="error-text" role="alert">
          {FAILED}
        </p>
      )}
    </section>
  );
}

/** One student's overview, workouts and meals, for their coach. */
export function StudentDetail({
  student,
  onBack,
  onGone,
  onRemove,
  onFatal,
}: StudentDetailProps) {
  const [tab, setTab] = useState<Tab>("overview");
  // null until the first overview answer says whether data is shared.
  const [shared, setShared] = useState<boolean | null>(null);
  // A new object per request, so retrying the same range fetches again.
  const [request, setRequest] = useState<{ days: Range }>({ days: 30 });
  // The range the shown overview covers, and the one being loaded.
  const [shownDays, setShownDays] = useState<Range>(30);
  const [pendingDays, setPendingDays] = useState<Range | null>(null);
  const [overview, setOverview] = useState<CoachStudentOverview | null>(null);
  const [overviewFailed, setOverviewFailed] = useState(false);
  const overviewLoaded = useRef(false);
  const { userId } = student;

  const report = useCallback<ReportError>(
    (err, soft) => {
      // Sticky: no later success may bring the data back after a 403.
      if (err instanceof ApiHttpError && err.status === 403) setShared(false);
      else if (err instanceof ApiHttpError && err.status === 404) {
        onGone(userId);
        onBack();
      } else if (soft && !isAuthExpired(err)) soft();
      else onFatal(err);
    },
    [userId, onBack, onGone, onFatal],
  );

  useEffect(() => {
    let live = true;
    const { days } = request;
    getStudentOverview(userId, days).then(
      (res) => {
        if (!live) return;
        overviewLoaded.current = true;
        setOverview(res);
        setShownDays(days);
        setShared((s) => s ?? true);
        setPendingDays(null);
        setOverviewFailed(false);
      },
      (err: unknown) => {
        if (!live) return;
        setPendingDays(null);
        // A range change that fails keeps the old chart and says so.
        report(
          err,
          overviewLoaded.current ? () => setOverviewFailed(true) : undefined,
        );
      },
    );
    return () => {
      live = false;
    };
  }, [userId, request, report]);

  const changeDays = (next: Range) => {
    if (next === (pendingDays ?? shownDays)) return;
    setPendingDays(next);
    setOverviewFailed(false);
    setRequest({ days: next });
  };

  // While the first answer is pending, trust the list's share flag.
  const showTabs = shared ?? student.dataShared;

  return (
    <>
      <div className="detail-head">
        <button
          type="button"
          className="icon-btn detail-back"
          aria-label="返回學員清單"
          onClick={onBack}
        >
          <Icon name="chevronLeft" size={24} />
        </button>
        <h1>{student.displayName}</h1>
      </div>

      {shared === false ? (
        <section className="card stack not-shared">
          <span className="card-icon not-shared-icon">
            <Icon name="lock" size={24} />
          </span>
          <h2>學員尚未開啟分享</h2>
          <p className="muted">
            學員在
            LIFF「設定」開啟「分享資料給教練」後，你才看得到他的身體數據、訓練與飲食紀錄。
          </p>
        </section>
      ) : !showTabs ? (
        <Skeleton layout="body" />
      ) : (
        <>
          <div className="seg detail-tabs" role="tablist" aria-label="學員資料">
            {TABS.map((t) => (
              <button
                key={t.id}
                id={`student-tab-${t.id}`}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                aria-controls="student-panel"
                onClick={() => setTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div
            id="student-panel"
            role="tabpanel"
            aria-labelledby={`student-tab-${tab}`}
          >
            {tab === "overview" &&
              (overview === null ? (
                <Skeleton layout="body" />
              ) : (
                <StudentOverview
                  overview={overview}
                  days={shownDays}
                  pending={pendingDays}
                  onDays={changeDays}
                  failed={overviewFailed}
                />
              ))}
            {tab === "workouts" && (
              <StudentWorkouts studentId={userId} report={report} />
            )}
            {tab === "meals" && (
              <StudentMeals
                studentId={userId}
                targets={overview?.targets ?? null}
                report={report}
              />
            )}
          </div>
        </>
      )}

      <RemoveStudent student={student} onRemove={onRemove} />
    </>
  );
}
