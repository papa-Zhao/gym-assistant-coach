import { useEffect, useState } from "react";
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
import { CoachSettings } from "./CoachSettings";
import { CoachStudents } from "./CoachStudents";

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

export function CoachHome({ liffId, onFatal }: CoachHomeProps) {
  const [data, setData] = useState<Data>({ kind: "loading" });
  const [tab, setTab] = useState<Tab>("students");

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
            <section className="card">
              <p className="muted">排課與行程即將推出</p>
            </section>
          </>
        )}
        {tab === "students" && (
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
              onRemove={(userId) =>
                guard(async () => {
                  try {
                    await removeStudent(userId);
                  } catch (err) {
                    // 404: already unlinked elsewhere; the row should go anyway.
                    if (!(err instanceof ApiHttpError && err.status === 404))
                      throw err;
                  }
                  setData((d) =>
                    d.kind === "ready"
                      ? {
                          ...d,
                          students: d.students.filter(
                            (s) => s.userId !== userId,
                          ),
                        }
                      : d,
                  );
                })
              }
            />
          </>
        )}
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
