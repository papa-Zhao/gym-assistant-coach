import { useEffect, useState } from "react";
import {
  calcTargets,
  isBelowFloor,
  TARGET_LIMITS,
  validateProfile,
  type ActivityLevel,
  type Goal,
  type ProfileInput,
  type ProfileResponse,
  type Sex,
  type Targets,
} from "@gac/shared";
import {
  ApiHttpError,
  AuthExpiredError,
  apiFetch,
  failureMessage,
} from "../api";
import { Skeleton } from "../components/Skeleton";
import { ACTIVITY_LABELS, GOAL_LABELS, SEX_LABELS } from "../profileLabels";

const FIELD_ERRORS: Record<string, string> = {
  sex: "請選擇生理性別。",
  birthYear: "出生年需讓年齡介於 18 到 100 歲之間。",
  heightCm: "身高需介於 100 到 250 公分。",
  weightKg: "體重需介於 30 到 300 公斤。",
  activityLevel: "請選擇活動量。",
};

interface Form {
  sex: Sex | "";
  birthYear: string;
  heightCm: string;
  weightKg: string;
  activityLevel: ActivityLevel | "";
  goal: Goal;
}

interface ManualForm {
  kcal: string;
  proteinG: string;
  carbG: string;
  fatG: string;
}

type Step = "loading" | 1 | 2 | "done";

const EMPTY_FORM: Form = {
  sex: "",
  birthYear: "",
  heightCm: "",
  weightKg: "",
  activityLevel: "",
  goal: "maintain",
};

function formFrom(input: ProfileInput): Form {
  return {
    sex: input.sex,
    birthYear: String(input.birthYear),
    heightCm: String(input.heightCm),
    weightKg: String(input.weightKg),
    activityLevel: input.activityLevel,
    goal: input.goal,
  };
}

/** Builds a `ProfileInput` from the form; unset or blank fields become invalid values. */
function inputFrom(form: Form): ProfileInput {
  return {
    sex: form.sex as Sex,
    birthYear: Number(form.birthYear),
    heightCm: Number(form.heightCm),
    weightKg: Number(form.weightKg),
    activityLevel: form.activityLevel as ActivityLevel,
    goal: form.goal,
  };
}

function manualFrom(t: Targets): ManualForm {
  return {
    kcal: String(t.kcal),
    proteinG: String(t.proteinG),
    carbG: String(t.carbG),
    fatG: String(t.fatG),
  };
}

const KCAL_ERROR = `請輸入 ${TARGET_LIMITS.kcal.min}–${TARGET_LIMITS.kcal.max} 的整數`;
const GRAM_ERROR = `請輸入 ${TARGET_LIMITS.gram.min}–${TARGET_LIMITS.gram.max} 的整數`;

type ManualErrors = Partial<Record<keyof ManualForm, string>>;

function inRange(text: string, min: number, max: number): number | null {
  const n = text.trim() === "" ? NaN : Number(text);
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
}

/** Validates the manual form against the shared limits (same as the api). */
function parseManual(m: ManualForm): {
  targets: Targets | null;
  errors: ManualErrors;
} {
  const { kcal: k, gram: g } = TARGET_LIMITS;
  const kcal = inRange(m.kcal, k.min, k.max);
  const proteinG = inRange(m.proteinG, g.min, g.max);
  const carbG = inRange(m.carbG, g.min, g.max);
  const fatG = inRange(m.fatG, g.min, g.max);
  const errors: ManualErrors = {};
  if (kcal === null) errors.kcal = KCAL_ERROR;
  if (proteinG === null) errors.proteinG = GRAM_ERROR;
  if (carbG === null) errors.carbG = GRAM_ERROR;
  if (fatG === null) errors.fatG = GRAM_ERROR;
  const valid =
    kcal !== null && proteinG !== null && carbG !== null && fatG !== null;
  return {
    targets: valid ? { kcal, proteinG, carbG, fatG } : null,
    errors,
  };
}

interface ProfileProps {
  today: string;
  /** Step to open on when a profile exists: 1 edits basic data, 2 the targets. */
  initialStep?: 1 | 2;
  onClose: () => void;
  /** Called when the session cannot be recovered or loading failed. */
  onFatal: (err?: unknown) => void;
}

export function Profile({
  today,
  initialStep = 2,
  onClose,
  onFatal,
}: ProfileProps) {
  const [step, setStep] = useState<Step>("loading");
  const [form, setForm] = useState<Form>(EMPTY_FORM);
  const [goalNote, setGoalNote] = useState("");
  // The note as the server has it, to tell whether it needs saving.
  const [savedNote, setSavedNote] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  const [hasProfile, setHasProfile] = useState(false);
  const [savedTargets, setSavedTargets] = useState<Targets | null>(null);
  // True while the saved manual targets are shown untouched (not yet recalculated).
  const [keepOverride, setKeepOverride] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [manual, setManual] = useState<ManualForm>({
    kcal: "",
    proteinG: "",
    carbG: "",
    fatG: "",
  });
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    apiFetch<ProfileResponse>("/profile")
      .then((res) => {
        if (!live) return;
        if (res.profile) {
          const { targetsOverridden, goalNote, ...input } = res.profile;
          setForm(formFrom(input));
          setGoalNote(goalNote ?? "");
          setSavedNote(goalNote ?? "");
          setHasProfile(true);
          setKeepOverride(targetsOverridden && res.targets !== null);
          setSavedTargets(res.targets);
          setStep(initialStep);
        } else {
          setStep(1);
        }
      })
      .catch((err: unknown) => {
        if (live) onFatal(err);
      });
    return () => {
      live = false;
    };
  }, [initialStep, onFatal]);

  const set = <K extends keyof Form>(key: K, value: Form[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  async function request<T>(
    path: string,
    body: unknown,
    badRequestMessage = "資料格式有誤，請回上一步檢查。",
  ): Promise<T | null> {
    setSaving(true);
    setSaveError(null);
    try {
      return await apiFetch<T>(path, {
        method: "PUT",
        body: JSON.stringify(body),
      });
    } catch (err) {
      if (err instanceof AuthExpiredError) onFatal();
      else if (err instanceof ApiHttpError && err.status === 400)
        setSaveError(badRequestMessage);
      else setSaveError(failureMessage(err, "儲存失敗，請稍後再試。"));
      return null;
    } finally {
      setSaving(false);
    }
  }

  function next() {
    const bad = validateProfile(inputFrom(form), today);
    setErrors(bad);
    if (bad.length === 0) setStep(2);
  }

  const note = goalNote.trim();

  /** `PUT /profile` recalculates the targets and also stores the note. */
  async function saveProfile(): Promise<boolean> {
    const res = await request<ProfileResponse>("/profile", {
      ...inputFrom(form),
      goalNote: note || null,
    });
    if (res) {
      setSavedNote(note);
      setSavedTargets(res.targets);
    }
    return res !== null;
  }

  /** Saves a changed note on its own, leaving manual targets alone. */
  async function saveNote(): Promise<boolean> {
    if (note === savedNote) return true;
    const res = await request<ProfileResponse>(
      "/profile/goal-note",
      { goalNote: note || null },
      "訓練目標格式有誤，請修改後再試。",
    );
    if (res) setSavedNote(note);
    return res !== null;
  }

  async function saveGoal() {
    if (await saveProfile()) setStep("done");
  }

  async function keepTargets() {
    if (await saveNote()) setStep("done");
  }

  async function saveManual() {
    const { targets } = parseManual(manual);
    if (!targets) return;
    if (hasProfile) {
      if (!(await saveNote())) return;
    } else {
      if (!(await saveProfile())) return;
      setHasProfile(true);
    }
    const res = await request<ProfileResponse>(
      "/profile/targets",
      targets,
      "數字格式有誤，請檢查上面的欄位。",
    );
    if (res) {
      setSavedTargets(res.targets ?? targets);
      setStep("done");
    }
  }

  if (step === "loading")
    return (
      <main>
        <Skeleton layout="profile" />
      </main>
    );

  if (step === "done")
    return (
      <main>
        <section className="card stack">
          <h1>每日目標設定完成</h1>
          {savedTargets && (
            <p className="stat-value num">{savedTargets.kcal} kcal</p>
          )}
          <nav className="card-links" aria-label="開始記錄">
            <a className="pill-link primary" href="/meal">
              記錄一餐
            </a>
            <a className="pill-link" href="/workout">
              開始訓練
            </a>
          </nav>
          <button type="button" className="secondary" onClick={onClose}>
            回到聊天室
          </button>
        </section>
      </main>
    );

  if (step === 1)
    return (
      <main className="profile">
        <StepBar step={1} />
        <h1>先認識你一下</h1>
        <p className="muted">用這些資料估算每天所需的熱量與營養。</p>
        <form
          className="card stack"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            next();
          }}
        >
          <fieldset>
            <legend>生理性別</legend>
            <div className="chips split">
              {(Object.keys(SEX_LABELS) as Sex[]).map((sex) => (
                <Chip
                  key={sex}
                  name="sex"
                  label={SEX_LABELS[sex]}
                  checked={form.sex === sex}
                  onSelect={() => set("sex", sex)}
                />
              ))}
            </div>
          </fieldset>
          <TextField
            label="出生年"
            inputMode="numeric"
            value={form.birthYear}
            onChange={(v) => set("birthYear", v)}
          />
          <div className="profile-measures">
            <TextField
              label="身高（公分）"
              inputMode="decimal"
              value={form.heightCm}
              onChange={(v) => set("heightCm", v)}
            />
            <TextField
              label="體重（公斤）"
              inputMode="decimal"
              value={form.weightKg}
              onChange={(v) => set("weightKg", v)}
            />
          </div>
          <label className="field">
            活動量
            <select
              value={form.activityLevel}
              onChange={(e) =>
                set("activityLevel", e.target.value as ActivityLevel)
              }
            >
              <option value="" disabled>
                請選擇活動量
              </option>
              {(Object.keys(ACTIVITY_LABELS) as ActivityLevel[]).map((a) => (
                <option key={a} value={a}>
                  {ACTIVITY_LABELS[a]}
                </option>
              ))}
            </select>
          </label>
          <p className="muted">本服務限 18 歲以上使用。</p>
          {errors.length > 0 && (
            <ul className="errors" role="alert">
              {errors.map((field) => (
                <li key={field}>{FIELD_ERRORS[field] ?? "資料有誤。"}</li>
              ))}
            </ul>
          )}
          <button type="submit">下一步</button>
        </form>
      </main>
    );

  const input = inputFrom(form);
  const calc = calcTargets(input, today);
  const { targets: manualTargets, errors: manualErrors } = parseManual(manual);
  const shown = keepOverride && savedTargets ? savedTargets : calc.targets;
  const showWarning =
    manualOpen &&
    manualTargets !== null &&
    isBelowFloor(input, manualTargets.kcal, today);

  function toggleManual() {
    if (!manualOpen) setManual(manualFrom(shown));
    setManualOpen(!manualOpen);
  }

  return (
    <main className="profile">
      <StepBar step={2} />
      <button
        type="button"
        className="text-button profile-back"
        disabled={saving}
        onClick={() => {
          setKeepOverride(false);
          setStep(1);
        }}
      >
        修改基本資料
      </button>
      <h1>你的每日目標</h1>
      <section className="card stack">
        <fieldset>
          <legend>目標</legend>
          <div className="chips split">
            {(Object.keys(GOAL_LABELS) as Goal[]).map((goal) => (
              <Chip
                key={goal}
                name="goal"
                label={GOAL_LABELS[goal]}
                checked={form.goal === goal}
                onSelect={() => {
                  set("goal", goal);
                  setKeepOverride(false);
                }}
              />
            ))}
          </div>
        </fieldset>
        <div className="kcal">
          <span className="kcal-num num">{shown.kcal}</span>
          <span className="kcal-unit">kcal／天</span>
        </div>
        <div className="macros">
          <Macro kind="protein" label="蛋白質" grams={shown.proteinG} />
          <Macro kind="carb" label="碳水" grams={shown.carbG} />
          <Macro kind="fat" label="脂肪" grams={shown.fatG} />
        </div>
        <div className="explain">
          {keepOverride ? (
            <p>目前使用你手動設定的目標。</p>
          ) : (
            <>
              <p>依你的身高、體重、年齡與活動量計算（Mifflin-St Jeor 公式）</p>
              {calc.clampedToFloor && <p>已調整到安全下限</p>}
            </>
          )}
        </div>
        <div className="field">
          <label htmlFor="goal-note">訓練目標（選填）</label>
          <textarea
            id="goal-note"
            rows={3}
            maxLength={200}
            placeholder="例如：三個月後深蹲 100 公斤"
            aria-describedby="goal-note-help"
            value={goalNote}
            onChange={(e) => setGoalNote(e.target.value)}
          />
          <div id="goal-note-help" className="field-help muted">
            <span>不影響熱量計算</span> <span>{goalNote.length}/200</span>
          </div>
        </div>
        {saveError && (
          <p className="error-text" role="alert">
            {saveError}
          </p>
        )}
        {keepOverride ? (
          <>
            <button
              type="button"
              disabled={saving}
              onClick={() => void keepTargets()}
            >
              保留目前目標
            </button>
            <button
              type="button"
              className="secondary"
              disabled={saving}
              onClick={() => void saveGoal()}
            >
              改回計算值（{calc.targets.kcal} kcal）
            </button>
          </>
        ) : (
          <button
            type="button"
            disabled={saving}
            onClick={() => void saveGoal()}
          >
            就用這個目標
          </button>
        )}
        <button
          type="button"
          className="secondary quiet"
          aria-expanded={manualOpen}
          onClick={toggleManual}
        >
          手動調整數字
        </button>
      </section>
      {manualOpen && (
        <section className="card stack">
          <TextField
            label="熱量（kcal）"
            inputMode="decimal"
            value={manual.kcal}
            error={manualErrors.kcal}
            onChange={(v) => setManual((m) => ({ ...m, kcal: v }))}
          />
          <TextField
            label="蛋白質（g）"
            inputMode="decimal"
            value={manual.proteinG}
            error={manualErrors.proteinG}
            onChange={(v) => setManual((m) => ({ ...m, proteinG: v }))}
          />
          <TextField
            label="碳水（g）"
            inputMode="decimal"
            value={manual.carbG}
            error={manualErrors.carbG}
            onChange={(v) => setManual((m) => ({ ...m, carbG: v }))}
          />
          <TextField
            label="脂肪（g）"
            inputMode="decimal"
            value={manual.fatG}
            error={manualErrors.fatG}
            onChange={(v) => setManual((m) => ({ ...m, fatG: v }))}
          />
          {showWarning && (
            <p className="error-text" role="status">
              低於建議的安全下限（{calc.floorKcal} kcal），請確認這是你想要的。
            </p>
          )}
          <button
            type="button"
            disabled={saving || manualTargets === null}
            onClick={() => void saveManual()}
          >
            儲存調整
          </button>
        </section>
      )}
    </main>
  );
}

function Chip(props: {
  name: string;
  label: string;
  checked: boolean;
  onSelect: () => void;
}) {
  return (
    <label className={props.checked ? "chip selected" : "chip"}>
      <input
        type="radio"
        name={props.name}
        checked={props.checked}
        onChange={props.onSelect}
      />
      {props.label}
    </label>
  );
}

function TextField(props: {
  label: string;
  inputMode: "decimal" | "numeric";
  value: string;
  error?: string | undefined;
  onChange: (value: string) => void;
}) {
  return (
    <div>
      <label className="field">
        <span>{props.label}</span>
        <input
          type="text"
          inputMode={props.inputMode}
          value={props.value}
          aria-invalid={props.error ? true : undefined}
          onChange={(e) => props.onChange(e.target.value)}
        />
      </label>
      {props.error && <p className="error-text">{props.error}</p>}
    </div>
  );
}

function Macro({
  kind,
  label,
  grams,
}: {
  kind: string;
  label: string;
  grams: number;
}) {
  return (
    <div className={`macro ${kind}`}>
      <span className="muted">{label}</span>
      <strong className="num">{grams} g</strong>
    </div>
  );
}

/** "步驟 n／2" plus a two-segment progress bar. */
function StepBar({ step }: { step: 1 | 2 }) {
  return (
    <div className="stepbar">
      <p className="step">步驟 {step}／2</p>
      <span className="stepbar-track" aria-hidden="true">
        <span className="on" />
        <span className={step === 2 ? "on" : undefined} />
      </span>
    </div>
  );
}
