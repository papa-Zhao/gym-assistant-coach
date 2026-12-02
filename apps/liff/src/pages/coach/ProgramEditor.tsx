import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  PROGRAM_LIMITS,
  SET_LIMITS,
  type Exercise,
  type ProgramInput,
  type Template,
} from "@gac/shared";
import { ApiHttpError, failureMessage } from "../../api";
import {
  createStudentProgram,
  getStudentPrograms,
  updateStudentProgram,
} from "../../coachApi";
import { Icon } from "../../components/Icon";
import {
  DEFAULT_REPS,
  DEFAULT_SETS,
  ProgramExercisePicker,
} from "./ProgramExercisePicker";
import type { ReportError } from "./StudentDetail";

interface ProgramEditorProps {
  studentId: string;
  studentName: string;
  /** null for a new program. */
  program: Template | null;
  loadExercises: () => Promise<Exercise[]>;
  report: ReportError;
  onSaved: (program: Template) => void;
  /** The edited program no longer exists (the student deleted it). */
  onMissing: () => void;
  onClose: () => void;
}

interface Row {
  exercise: Exercise;
  sets: string;
  reps: string;
}

const FAILED = "沒有成功，請稍後再試。";
const LIMIT = `已達 ${PROGRAM_LIMITS.perStudent} 份上限，刪除舊的課表才能新增。`;
const NAME_ERROR = "請輸入課表名稱";
const SETS_ERROR = `組數 ${PROGRAM_LIMITS.sets.min}–${PROGRAM_LIMITS.sets.max}`;
const REPS_ERROR = `次數 ${SET_LIMITS.reps.min}–${SET_LIMITS.reps.max}`;
const ITEMS_ERROR = "至少加入一個動作";

/** The history entry the editor pushes, on top of the detail page's. */
const EDITOR_KEY = "programEditor";
const isEditorState = (state: unknown) =>
  typeof state === "object" &&
  state !== null &&
  (state as Record<string, unknown>)[EDITOR_KEY] === true;

/** Whole number within [min, max], or null. */
function intIn(text: string, min: number, max: number): number | null {
  if (!/^\d+$/.test(text.trim())) return null;
  const n = Number(text.trim());
  return n >= min && n <= max ? n : null;
}

const toRows = (program: Template | null): Row[] =>
  (program?.items ?? []).map((i) => ({
    exercise: i.exercise,
    sets: String(i.targetSets),
    reps: String(i.targetReps),
  }));

const snapshot = (name: string, rows: Row[]) =>
  JSON.stringify([name, rows.map((r) => [r.exercise.id, r.sets, r.reps])]);

/** Builds and edits one assigned program; owns its own history entry. */
export function ProgramEditor({
  studentId,
  studentName,
  program,
  loadExercises,
  report,
  onSaved,
  onMissing,
  onClose,
}: ProgramEditorProps) {
  const [name, setName] = useState(program?.name ?? "");
  const [rows, setRows] = useState<Row[]>(() => toRows(program));
  const [picking, setPicking] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const initial = useRef(snapshot(program?.name ?? "", toRows(program)));
  const dirty = snapshot(name, rows) !== initial.current;

  // The popstate handler reads these without re-subscribing.
  const live = useRef({ dirty, picking, onClose });
  live.current = { dirty, picking, onClose };
  // Set while our own history.back() is on its way out, with what to run
  // once it lands (onClose unless a save or a missing program says else).
  const leaving = useRef<(() => void) | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    const state = { ...(history.state as object | null), [EDITOR_KEY]: true };
    // Once per editor: StrictMode's second mount finds the entry already there.
    if (!isEditorState(history.state)) history.pushState(state, "");
    // Back (on screen, the phone gesture or LINE's) pops our entry. Unsaved
    // work or an open picker puts it back and stays.
    const onPop = (e: PopStateEvent) => {
      if (isEditorState(e.state)) return;
      if (leaving.current) {
        const done = leaving.current;
        leaving.current = null;
        done();
        return;
      }
      if (live.current.picking) {
        history.pushState(state, "");
        setPicking(false);
        return;
      }
      if (live.current.dirty) {
        history.pushState(state, "");
        setConfirmLeave(true);
        return;
      }
      live.current.onClose();
    };
    window.addEventListener("popstate", onPop);
    return () => {
      mounted.current = false;
      window.removeEventListener("popstate", onPop);
    };
  }, []);

  /** Leaves through history so our entry is consumed. */
  const leave = (then: () => void = onClose) => {
    if (isEditorState(history.state)) {
      leaving.current = then;
      history.back();
    } else {
      then();
    }
  };

  const requestLeave = () => {
    if (dirty) setConfirmLeave(true);
    else leave();
  };

  const nameError = name.trim() === "" ? NAME_ERROR : null;
  const rowErrors = rows.map((r) => ({
    sets:
      intIn(r.sets, PROGRAM_LIMITS.sets.min, PROGRAM_LIMITS.sets.max) === null
        ? SETS_ERROR
        : null,
    reps:
      intIn(r.reps, SET_LIMITS.reps.min, SET_LIMITS.reps.max) === null
        ? REPS_ERROR
        : null,
  }));
  const itemsError = rows.length === 0 ? ITEMS_ERROR : null;

  const firstErrorId = (): string | null => {
    if (nameError) return "program-name";
    const i = rowErrors.findIndex((e) => e.sets || e.reps);
    if (i >= 0) return rowErrors[i]!.sets ? `sets-${i}` : `reps-${i}`;
    if (itemsError) return "program-add-exercise";
    return null;
  };

  const update = (i: number, patch: Partial<Row>) =>
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const move = (i: number, by: -1 | 1) =>
    setRows((rs) => {
      const next = [...rs];
      const [row] = next.splice(i, 1);
      next.splice(i + by, 0, row!);
      return next;
    });
  const removeRow = (i: number) =>
    setRows((rs) => rs.filter((_, j) => j !== i));

  const save = async () => {
    setSubmitted(true);
    setError(null);
    const bad = firstErrorId();
    if (bad) {
      document.getElementById(bad)?.focus();
      return;
    }
    const input: ProgramInput = {
      name: name.trim(),
      items: rows.map((r) => ({
        exerciseId: r.exercise.id,
        sets: Number(r.sets.trim()),
        reps: Number(r.reps.trim()),
      })),
    };
    setBusy(true);
    try {
      const result = program
        ? await updateStudentProgram(studentId, program.id, input)
        : await createStudentProgram(studentId, input);
      if (!mounted.current) return;
      leave(() => onSaved(result));
    } catch (err) {
      if (!mounted.current) return;
      if (err instanceof ApiHttpError && err.status === 409) {
        setError(LIMIT);
      } else if (
        program &&
        err instanceof ApiHttpError &&
        err.status === 404 &&
        err.code === "not_found"
      ) {
        // Either the student deleted this program or the link is gone; the
        // list answers 404 only in the second case.
        try {
          await getStudentPrograms(studentId);
          if (mounted.current) leave(onMissing);
        } catch (listErr) {
          if (mounted.current)
            report(listErr, () => setError(failureMessage(listErr, FAILED)));
        }
      } else {
        report(err, () => setError(failureMessage(err, FAILED)));
      }
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  const addExercises = (picked: Exercise[]) => {
    setRows((rs) => [
      ...rs,
      ...picked.map((exercise) => ({
        exercise,
        sets: String(DEFAULT_SETS),
        reps: String(DEFAULT_REPS),
      })),
    ]);
    setPicking(false);
  };

  if (picking) {
    return (
      <ProgramExercisePicker
        loadExercises={loadExercises}
        report={report}
        alreadyIds={new Set(rows.map((r) => r.exercise.id))}
        room={PROGRAM_LIMITS.items - rows.length}
        onDone={addExercises}
        onClose={() => setPicking(false)}
      />
    );
  }

  const title = program ? "編輯課表" : "新增課表";
  const show = (msg: string | null) => (submitted ? msg : null);

  return (
    <div className="program-editor">
      <div className="detail-head">
        <button
          type="button"
          className="icon-btn detail-back"
          aria-label="返回"
          onClick={requestLeave}
        >
          <Icon name="chevronLeft" size={24} />
        </button>
        <div className="program-editor-title">
          <span className="muted">
            {studentName}・{title}
          </span>
          <h1>{name.trim() || title}</h1>
        </div>
      </div>

      <section className="card stack">
        <div className="field">
          <label htmlFor="program-name">課表名稱</label>
          <input
            id="program-name"
            value={name}
            maxLength={PROGRAM_LIMITS.nameMax}
            aria-invalid={show(nameError) ? true : undefined}
            aria-describedby={
              show(nameError) ? "program-name-error" : undefined
            }
            onChange={(e) => setName(e.target.value)}
          />
          <span className="program-name-foot">
            {show(nameError) && (
              <FieldError id="program-name-error">{nameError}</FieldError>
            )}
            <span className="muted program-name-count">
              {[...name].length} / {PROGRAM_LIMITS.nameMax}
            </span>
          </span>
        </div>
      </section>

      <section
        className="card program-items"
        aria-labelledby="program-items-title"
      >
        <div className="program-items-head">
          <h2 id="program-items-title">動作</h2>
          <span className="muted">
            {rows.length} / {PROGRAM_LIMITS.items}
          </span>
        </div>
        {rows.length === 0 && <p className="muted">還沒有動作。</p>}
        <ol className="program-item-list">
          {rows.map((r, i) => {
            const label = r.exercise.nameZh;
            const err = submitted ? rowErrors[i]! : { sets: null, reps: null };
            return (
              <li key={r.exercise.id} className="program-item">
                <div className="program-item-head">
                  <span className="program-item-no">{i + 1}</span>
                  <strong>{label}</strong>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`上移 ${label}`}
                    disabled={i === 0}
                    onClick={() => move(i, -1)}
                  >
                    <Icon name="chevronUp" />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`下移 ${label}`}
                    disabled={i === rows.length - 1}
                    onClick={() => move(i, 1)}
                  >
                    <Icon name="chevronDown" />
                  </button>
                </div>
                <div className="program-item-fields">
                  <NumberField
                    id={`sets-${i}`}
                    label="組數"
                    value={r.sets}
                    error={err.sets}
                    onChange={(sets) => update(i, { sets })}
                  />
                  <NumberField
                    id={`reps-${i}`}
                    label="次數"
                    value={r.reps}
                    error={err.reps}
                    onChange={(reps) => update(i, { reps })}
                  />
                  <button
                    type="button"
                    className="text-button danger-text"
                    aria-label={`移除 ${label}`}
                    onClick={() => removeRow(i)}
                  >
                    移除
                  </button>
                </div>
              </li>
            );
          })}
        </ol>
        <button
          id="program-add-exercise"
          type="button"
          className="secondary block program-add-exercise"
          disabled={rows.length >= PROGRAM_LIMITS.items}
          aria-describedby={
            show(itemsError) ? "program-items-error" : undefined
          }
          onClick={() => setPicking(true)}
        >
          <Icon name="plus" />
          加入動作
        </button>
        {show(itemsError) && (
          <FieldError id="program-items-error">{itemsError}</FieldError>
        )}
      </section>

      <div className="bottom-bar program-editor-bar">
        {confirmLeave ? (
          <div
            className="confirm-row"
            role="alertdialog"
            aria-labelledby="leave-title"
          >
            <strong id="leave-title">還沒儲存，確定離開？</strong>
            <div className="confirm-actions">
              <button
                type="button"
                className="secondary"
                onClick={() => setConfirmLeave(false)}
              >
                繼續編輯
              </button>
              <button type="button" className="danger" onClick={() => leave()}>
                放棄修改
              </button>
            </div>
          </div>
        ) : (
          <>
            {error !== null && (
              <p className="error-text" role="alert">
                {error}
              </p>
            )}
            <div className="program-editor-actions">
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={requestLeave}
              >
                取消
              </button>
              <button type="button" disabled={busy} onClick={() => void save()}>
                {busy ? "儲存中…" : "儲存"}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function FieldError({ id, children }: { id: string; children: ReactNode }) {
  return (
    <span id={id} className="field-error error-text">
      <Icon name="alert" size={14} />
      {children}
    </span>
  );
}

function NumberField({
  id,
  label,
  value,
  error,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  error: string | null;
  onChange: (value: string) => void;
}) {
  return (
    <div className="field program-number">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        inputMode="numeric"
        value={value}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(e) => onChange(e.target.value)}
      />
      {error && <FieldError id={`${id}-error`}>{error}</FieldError>}
    </div>
  );
}
