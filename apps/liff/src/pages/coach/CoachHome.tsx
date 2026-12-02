import { useCallback, useEffect, useRef, useState } from "react";
import type { CoachStudent } from "@gac/shared";
import {
  getCoachSettings,
  getCoachStudents,
  getMe,
  removeStudent,
  rotateInviteCode,
} from "../../coachApi";
import { ApiHttpError } from "../../api";
import { Skeleton } from "../../components/Skeleton";
import { isAuthExpired } from "../workout/fields";
import { CoachSchedule } from "./CoachSchedule";
import { CoachSettings } from "./CoachSettings";
import { CoachStudents } from "./CoachStudents";
import { StudentDetail } from "./StudentDetail";

interface CoachHomeProps {
  liffId: string;
  onFatal: (err?: unknown) => void;
}

type Tab = "schedule" | "students" | "settings";

const TABS: readonly { id: Tab; label: string }[] = [
  { id: "schedule", label: "行程" },
  { id: "students", label: "學員" },
  { id: "settings", label: "設定" },
];

type Data =
  | { kind: "loading" }
  | { kind: "not_coach" }
  | {
      kind: "ready";
      inviteCode: string;
      selfBookingEnabled: boolean;
      students: CoachStudent[];
    };

/** A history entry pushed when a student's detail page opened. */
function isDetailState(state: unknown): state is { coachStudent: string } {
  return (
    typeof state === "object" &&
    state !== null &&
    typeof (state as { coachStudent?: unknown }).coachStudent === "string"
  );
}

export function CoachHome({ liffId, onFatal }: CoachHomeProps) {
  const [data, setData] = useState<Data>({ kind: "loading" });
  const [tab, setTab] = useState<Tab>("schedule");
  // The student whose detail page is open; one history entry per open page.
  const [openId, setOpenId] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      const me = await getMe();
      if (me.role !== "coach") return { kind: "not_coach" } as const;
      const [settings, list] = await Promise.all([
        getCoachSettings(),
        getCoachStudents(),
      ]);
      return {
        kind: "ready",
        inviteCode: settings.inviteCode,
        selfBookingEnabled: settings.selfBookingEnabled,
        students: list.students,
      } as const;
    })().then(
      (next) => {
        if (live) setData(next);
      },
      (err: unknown) => {
        if (live) onFatal(err);
      },
    );
    return () => {
      live = false;
    };
  }, [onFatal]);

  // Set while our history.back() is on its way, so a second close is a no-op.
  const backPending = useRef(false);

  // Browser / LINE back closes the detail page. A reload starts on the list.
  useEffect(() => {
    // After a reload the entry still carries the old student; clear it so a
    // later popstate cannot reopen that student.
    if (isDetailState(history.state)) history.replaceState(null, "");
    const onPop = (e: PopStateEvent) => {
      backPending.current = false;
      setOpenId(isDetailState(e.state) ? e.state.coachStudent : null);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const openStudent = useCallback((userId: string) => {
    history.pushState({ coachStudent: userId }, "");
    setOpenId(userId);
  }, []);
  // Leaving goes through history so the pushed entry is consumed. Only our
  // own entry is popped, and only once, so a late second close never leaves
  // the coach page.
  const closeStudent = useCallback(() => {
    setOpenId(null);
    if (backPending.current || !isDetailState(history.state)) return;
    backPending.current = true;
    // The program editor pushes one more entry on top of the detail page's.
    const editor = (history.state as { programEditor?: unknown }).programEditor;
    if (editor === true) history.go(-2);
    else history.back();
  }, []);
  const dropStudent = useCallback((userId: string) => {
    setData((d) =>
      d.kind === "ready"
        ? { ...d, students: d.students.filter((s) => s.userId !== userId) }
        : d,
    );
  }, []);

  // Keeps the list badge in step with a 403 seen on the detail page.
  const markUnshared = useCallback((userId: string) => {
    setData((d) =>
      d.kind === "ready"
        ? {
            ...d,
            students: d.students.map((s) =>
              s.userId === userId ? { ...s, dataShared: false } : s,
            ),
          }
        : d,
    );
  }, []);

  if (data.kind === "loading")
    return (
      <main>
        <Skeleton layout="rows" />
      </main>
    );

  if (data.kind === "not_coach")
    return (
      <main>
        <section className="card">
          <p>這個頁面只有教練能使用</p>
        </section>
      </main>
    );

  const ready = data;
  const openStudentRow =
    openId === null
      ? undefined
      : ready.students.find((s) => s.userId === openId);
  const patch = (
    next: Partial<Omit<Extract<Data, { kind: "ready" }>, "kind">>,
  ) => setData((d) => (d.kind === "ready" ? { ...d, ...next } : d));
  const guard = async (action: () => Promise<void>) => {
    try {
      await action();
    } catch (err) {
      if (isAuthExpired(err)) onFatal(err);
      throw err;
    }
  };

  return (
    <>
      <main className="with-tab-bar">
        {tab === "schedule" && (
          <>
            <h1>行程</h1>
            <CoachSchedule onFatal={onFatal} />
          </>
        )}
        {tab === "students" &&
          (openStudentRow ? (
            <StudentDetail
              key={openStudentRow.userId}
              student={openStudentRow}
              onBack={closeStudent}
              onGone={dropStudent}
              onUnshared={markUnshared}
              onRemove={(userId) =>
                guard(async () => {
                  try {
                    await removeStudent(userId);
                  } catch (err) {
                    // 404: already unlinked elsewhere; the row should go anyway.
                    if (!(err instanceof ApiHttpError && err.status === 404))
                      throw err;
                  }
                  dropStudent(userId);
                  closeStudent();
                })
              }
              onFatal={onFatal}
            />
          ) : (
            <>
              <h1>學員</h1>
              <CoachStudents
                students={ready.students}
                inviteLink={`https://liff.line.me/${liffId}/join?code=${ready.inviteCode}`}
                onRotate={() =>
                  guard(async () => {
                    const next = await rotateInviteCode();
                    patch({ inviteCode: next.inviteCode });
                  })
                }
                onOpen={openStudent}
              />
            </>
          ))}
        {tab === "settings" && (
          <>
            <h1>設定</h1>
            <CoachSettings
              selfBookingEnabled={ready.selfBookingEnabled}
              onChange={(selfBookingEnabled) => patch({ selfBookingEnabled })}
              onFatal={onFatal}
            />
          </>
        )}
      </main>
      <nav className="tab-bar" aria-label="教練功能">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            aria-current={tab === t.id ? "page" : undefined}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </nav>
    </>
  );
}
