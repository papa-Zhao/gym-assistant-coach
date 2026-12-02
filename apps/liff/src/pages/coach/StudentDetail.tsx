import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { CoachStudent, CoachStudentOverview } from "@gac/shared";
import { ApiHttpError } from "../../api";
import { getStudentOverview } from "../../coachApi";
import { Icon } from "../../components/Icon";
import { Skeleton } from "../../components/Skeleton";
import { ConfirmRow } from "../workout/ConfirmRow";
import { LoadError } from "./LoadError";
import { isAuthExpired } from "../workout/fields";
import { StudentMeals } from "./StudentMeals";
import { StudentNotes } from "./StudentNotes";
import { StudentOverview, type Range } from "./StudentOverview";
import { StudentPrograms } from "./StudentPrograms";
import { StudentWorkouts } from "./StudentWorkouts";

/**
 * Reports a failed load. A 403 and an unlink 404 are handled by the detail
 * page and an expired session is fatal; anything else goes to `soft`, which
 * shows it inline.
 */
export type ReportError = (err: unknown, soft: () => void) => void;

interface StudentDetailProps {
  student: CoachStudent;
  /** Leaves the detail page (the caller goes back in history). */
  onBack: () => void;
  /** The student is no longer linked (404); drop them from the list. */
  onGone: (userId: string) => void;
  /** The student stopped sharing (403); update the list badge. */
  onUnshared: (userId: string) => void;
  /** Resolve on success; reject to show a failure message. */
  onRemove: (userId: string) => Promise<void>;
  onFatal: (err?: unknown) => void;
}

type Tab = "overview" | "workouts" | "meals" | "programs" | "notes";

/** `shared`: the tab shows the student's data, so it needs the share grant. */
const TABS: readonly { id: Tab; label: string; shared: boolean }[] = [
  { id: "overview", label: "概況", shared: true },
  { id: "workouts", label: "訓練", shared: true },
  { id: "meals", label: "飲食", shared: true },
  // Assigning programs only needs the link.
  { id: "programs", label: "課表", shared: false },
  // The notes too.
  { id: "notes", label: "備註", shared: false },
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

function NotShared({ onPrograms }: { onPrograms: () => void }) {
  return (
    <section className="card stack not-shared">
      <span className="card-icon not-shared-icon">
        <Icon name="lock" size={24} />
      </span>
      <h2>學員尚未開啟分享</h2>
      <p className="muted">
        學員在
        LIFF「設定」開啟「分享資料給教練」後，你才看得到他的身體數據、訓練與飲食紀錄。
      </p>
      <p className="muted">指派課表不需要分享，可以直接到「課表」分頁。</p>
      <button type="button" className="secondary" onClick={onPrograms}>
        前往課表
      </button>
    </section>
  );
}

/** One student's overview, workouts, meals and assigned programs, for their coach. */
export function StudentDetail({
  student,
  onBack,
  onGone,
  onUnshared,
  onRemove,
  onFatal,
}: StudentDetailProps) {
  const [tab, setTab] = useState<Tab>("overview");
  // Panels mount on first view and then stay, so switching back keeps their
  // state (the meals date) and does not fetch again.
  const [visited, setVisited] = useState<ReadonlySet<Tab>>(
    () => new Set<Tab>(["overview"]),
  );
  // null until the first overview answer says whether data is shared.
  const [shared, setShared] = useState<boolean | null>(null);
  // A new object per request, so retrying the same range fetches again.
  const [request, setRequest] = useState<{ days: Range }>({ days: 30 });
  // The range the shown overview covers, and the one being loaded.
  const [shownDays, setShownDays] = useState<Range>(30);
  const [pendingDays, setPendingDays] = useState<Range | null>(null);
  const [overview, setOverview] = useState<CoachStudentOverview | null>(null);
  const [overviewFailed, setOverviewFailed] = useState(false);
  // The program editor takes over the whole page while open.
  const [editing, setEditing] = useState(false);
  const { userId } = student;

  const report = useCallback<ReportError>(
    (err, soft) => {
      if (err instanceof ApiHttpError && err.status === 403) {
        // Sticky: no later success may bring the data back after a 403.
        setShared(false);
        onUnshared(userId);
      } else if (
        err instanceof ApiHttpError &&
        err.status === 404 &&
        err.code === "not_found"
      ) {
        // Only the API's own "no link" answer means unlinked; any other 404
        // (say, a route missing mid-deploy) is an ordinary failure.
        onGone(userId);
        onBack();
      } else if (isAuthExpired(err)) onFatal(err);
      else soft();
    },
    [userId, onBack, onGone, onUnshared, onFatal],
  );

  useEffect(() => {
    let live = true;
    const { days } = request;
    getStudentOverview(userId, days).then(
      (res) => {
        if (!live) return;
        setOverview(res);
        setShownDays(days);
        setShared((s) => s ?? true);
        setPendingDays(null);
        setOverviewFailed(false);
      },
      (err: unknown) => {
        if (!live) return;
        setPendingDays(null);
        // A failed first load offers a retry; a failed range change keeps
        // the old chart and says so.
        report(err, () => setOverviewFailed(true));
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

  const retryOverview = () => {
    setOverviewFailed(false);
    setRequest((r) => ({ ...r }));
  };

  const openTab = (next: Tab) => {
    setTab(next);
    setVisited((v) => (v.has(next) ? v : new Set(v).add(next)));
  };

  const panel = (id: Tab, content: ReactNode) =>
    visited.has(id) && (
      <div
        key={id}
        id={`student-panel-${id}`}
        role="tabpanel"
        aria-labelledby={`student-tab-${id}`}
        hidden={tab !== id}
      >
        {content}
      </div>
    );

  const notShared = shared === false;
  const sharedPanel = (content: ReactNode) =>
    notShared ? <NotShared onPrograms={() => openTab("programs")} /> : content;

  return (
    <>
      {!editing && (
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

          <div className="seg detail-tabs" role="tablist" aria-label="學員資料">
            {TABS.map((t) => (
              <button
                key={t.id}
                id={`student-tab-${t.id}`}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                aria-controls={`student-panel-${t.id}`}
                onClick={() => openTab(t.id)}
              >
                {notShared && t.shared && <Icon name="lock" size={14} />}
                {t.label}
              </button>
            ))}
          </div>
        </>
      )}
      {panel(
        "overview",
        sharedPanel(
          overview === null ? (
            overviewFailed ? (
              <LoadError onRetry={retryOverview} />
            ) : (
              <Skeleton layout="body" />
            )
          ) : (
            <StudentOverview
              overview={overview}
              days={shownDays}
              pending={pendingDays}
              onDays={changeDays}
              failed={overviewFailed}
            />
          ),
        ),
      )}
      {panel(
        "workouts",
        sharedPanel(
          <StudentWorkouts
            studentId={userId}
            studentName={student.displayName}
            report={report}
          />,
        ),
      )}
      {panel(
        "meals",
        sharedPanel(
          <StudentMeals
            studentId={userId}
            studentName={student.displayName}
            targets={overview?.targets ?? null}
            report={report}
          />,
        ),
      )}
      {panel(
        "programs",
        <StudentPrograms
          studentId={userId}
          studentName={student.displayName}
          report={report}
          onEditing={setEditing}
        />,
      )}
      {panel(
        "notes",
        <StudentNotes
          studentId={userId}
          studentName={student.displayName}
          report={report}
        />,
      )}

      {!editing && <RemoveStudent student={student} onRemove={onRemove} />}
    </>
  );
}
