import { useCallback, useEffect, useRef, useState } from "react";
import { PROGRAM_LIMITS, type Exercise, type Template } from "@gac/shared";
import { ApiHttpError, failureMessage } from "../../api";
import {
  deleteStudentProgram,
  getStrengthExercises,
  getStudentPrograms,
} from "../../coachApi";
import { Icon } from "../../components/Icon";
import { Skeleton } from "../../components/Skeleton";
import { ConfirmRow } from "../workout/ConfirmRow";
import { LoadError } from "./LoadError";
import { ProgramEditor } from "./ProgramEditor";
import type { ReportError } from "./StudentDetail";

interface StudentProgramsProps {
  studentId: string;
  studentName: string;
  report: ReportError;
  /** The editor opened (true) or closed (false). */
  onEditing: (editing: boolean) => void;
}

const FAILED = "沒有成功，請稍後再試。";
const NOTICE_MS = 4000;
const LIMIT_HINT = `已達 ${PROGRAM_LIMITS.perStudent} 份上限，刪除舊的課表才能新增。`;

const isNotFound = (err: unknown) =>
  err instanceof ApiHttpError && err.status === 404 && err.code === "not_found";

/** Taipei M/D of an ISO timestamp. */
const createdDay = (iso: string) =>
  new Date(iso).toLocaleDateString("zh-TW", {
    timeZone: "Asia/Taipei",
    month: "numeric",
    day: "numeric",
  });

/** The templates this coach assigned to the student, and the editor. */
export function StudentPrograms({
  studentId,
  studentName,
  report,
  onEditing,
}: StudentProgramsProps) {
  const [programs, setPrograms] = useState<Template[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // undefined: the list shows; null: a new program; else the one edited.
  const [editing, setEditing] = useState<Template | null | undefined>();
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    let live = true;
    getStudentPrograms(studentId).then(
      (res) => {
        if (!live) return;
        setPrograms(res.programs);
        setLoadFailed(false);
      },
      (err: unknown) => {
        if (live) report(err, () => setLoadFailed(true));
      },
    );
    return () => {
      live = false;
    };
  }, [studentId, attempt, report]);

  const reload = useCallback(() => setAttempt((a) => a + 1), []);

  useEffect(() => {
    if (notice === null) return;
    const id = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(id);
  }, [notice]);

  // One fetch per page visit, shared by every picker opened from here.
  const exercises = useRef<Promise<Exercise[]> | null>(null);
  const loadExercises = useCallback(() => {
    exercises.current ??= getStrengthExercises().catch((err: unknown) => {
      exercises.current = null;
      throw err;
    });
    return exercises.current;
  }, []);

  const open = (program: Template | null) => {
    setError(null);
    setNotice(null);
    setConfirmId(null);
    setEditing(program);
    onEditing(true);
  };
  const close = useCallback(() => {
    setEditing(undefined);
    onEditing(false);
  }, [onEditing]);

  const saved = useCallback(
    (program: Template) => {
      setPrograms((list) => [
        program,
        ...(list ?? []).filter((p) => p.id !== program.id),
      ]);
      setNotice("已儲存，學員的「我的範本」已更新");
      close();
    },
    [close],
  );
  const missing = useCallback(() => {
    setNotice("這份課表已被學員刪除");
    close();
    reload();
  }, [close, reload]);

  const remove = async (id: string) => {
    setBusy(true);
    setError(null);
    try {
      await deleteStudentProgram(studentId, id);
      if (!mounted.current) return;
      setPrograms((list) => (list ?? []).filter((p) => p.id !== id));
      setConfirmId(null);
    } catch (err) {
      if (!mounted.current) return;
      setConfirmId(null);
      // Gone already (the student deleted it), or the link is gone: the
      // reload tells which.
      if (isNotFound(err)) reload();
      else report(err, () => setError(failureMessage(err, FAILED)));
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  if (editing !== undefined) {
    return (
      <ProgramEditor
        studentId={studentId}
        studentName={studentName}
        program={editing}
        loadExercises={loadExercises}
        report={report}
        onSaved={saved}
        onMissing={missing}
        onClose={close}
      />
    );
  }

  if (programs === null) {
    return loadFailed ? (
      <LoadError onRetry={reload} />
    ) : (
      <Skeleton layout="body" />
    );
  }

  const full = programs.length >= PROGRAM_LIMITS.perStudent;

  return (
    <section className="card student-programs">
      {notice !== null && (
        <p className="program-notice" role="status">
          <Icon name="check" size={18} />
          {notice}
        </p>
      )}
      <div className="card-head">
        <span className="card-icon">
          <Icon name="layers" />
        </span>
        <h2>指派的課表</h2>
        <span
          className={full ? "badge program-count full" : "badge program-count"}
        >
          {programs.length} / {PROGRAM_LIMITS.perStudent}
        </span>
      </div>

      {programs.length === 0 ? (
        <p className="muted">還沒有指派課表。</p>
      ) : (
        <div className="program-list">
          {programs.map((p) =>
            confirmId === p.id ? (
              <div className="program-row confirming" key={p.id}>
                <ConfirmRow
                  label={`確認刪除 ${p.name}`}
                  message={`確定刪除「${p.name}」？學員的「我的範本」也會一起刪除；做過的訓練紀錄不受影響。`}
                  confirmLabel="刪除"
                  busy={busy}
                  onConfirm={() => void remove(p.id)}
                  onCancel={() => setConfirmId(null)}
                />
              </div>
            ) : (
              <div className="program-row" key={p.id}>
                <div className="row-name">
                  <strong>{p.name}</strong>
                  <span className="muted">
                    {p.items.length} 個動作・{createdDay(p.createdAt)} 指派
                  </span>
                </div>
                <button
                  type="button"
                  className="text-button"
                  aria-label={`編輯 ${p.name}`}
                  disabled={busy}
                  onClick={() => open(p)}
                >
                  編輯
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`刪除 ${p.name}`}
                  disabled={busy}
                  onClick={() => {
                    setError(null);
                    setConfirmId(p.id);
                  }}
                >
                  <Icon name="trash" size={20} />
                </button>
              </div>
            ),
          )}
        </div>
      )}

      {error !== null && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      <button
        type="button"
        className="block program-add"
        disabled={full || busy}
        aria-describedby={full ? "program-limit-hint" : undefined}
        onClick={() => open(null)}
      >
        <Icon name="plus" />
        新增課表
      </button>
      {full ? (
        <p id="program-limit-hint" className="program-limit-hint">
          {LIMIT_HINT}
        </p>
      ) : (
        <p className="muted">
          學員會在「我的範本」看到，可以直接開始訓練，也可以自己刪除。
        </p>
      )}
    </section>
  );
}
