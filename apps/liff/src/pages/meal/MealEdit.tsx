import { useEffect, useState } from "react";
import {
  MAX_MEAL_ITEMS,
  MEAL_TYPES,
  MEAL_TYPE_LABELS,
  defaultMealType,
  perUnit,
  sumNutrition,
  taipeiHour,
  type Food,
  type Meal,
  type MealDetail,
  type MealItem,
  type MealItemInput,
  type MealType,
  type Nutrition,
} from "@gac/shared";
import { ApiHttpError, apiFetch, failureMessage } from "../../api";
import { CommentThread } from "../../components/CommentThread";
import { Skeleton } from "../../components/Skeleton";
import { myRecordThread } from "../MyRecordComments";
import { ConfirmRow } from "../workout/ConfirmRow";
import { isAuthExpired } from "../workout/fields";
import { FoodSearch } from "./FoodSearch";
import { MealItemCard, lineTotals, type Line } from "./MealItemCard";

interface MealEditProps {
  commentFocus?: number | null;
  /** Existing meal to edit; otherwise a new meal for `today`. */
  id?: string | null;
  /** Meal type for a new meal; defaults from the Taipei hour. */
  type?: string | null;
  /** Taipei calendar date (`YYYY-MM-DD`). */
  today: string;
  onFatal: (err?: unknown) => void;
  /** After a save or delete; defaults to going back to the records page. */
  onDone?: () => void;
}

const NOT_FOUND = "找不到這一餐";

function dateLabel(date: string): string {
  return new Intl.DateTimeFormat("zh-TW", {
    timeZone: "Asia/Taipei",
    month: "numeric",
    day: "numeric",
    weekday: "short",
  }).format(new Date(`${date}T00:00:00+08:00`));
}

function isMealType(v: string | null | undefined): v is MealType {
  return MEAL_TYPES.some((t) => t === v);
}

let nextKey = 0;
const newKey = () => `line-${(nextKey += 1)}`;

const strings = (n: Nutrition): Line["per"] => ({
  kcal: String(n.kcal),
  proteinG: String(n.proteinG),
  carbG: String(n.carbG),
  fatG: String(n.fatG),
});

function lineFromItem(item: MealItem): Line {
  const totals = {
    kcal: item.kcal,
    proteinG: item.proteinG,
    carbG: item.carbG,
    fatG: item.fatG,
  };
  return {
    key: newKey(),
    id: item.id,
    aiConfidence: item.aiConfidence,
    name: item.name,
    unit: item.unit,
    quantity: String(item.quantity),
    per: strings(perUnit(totals, item.quantity, item.unit)),
    orig: { name: item.name, unit: item.unit, quantity: item.quantity, totals },
    perEdited: false,
  };
}

function lineFromFood(food: Food): Line {
  const p = food.per100g;
  return {
    key: newKey(),
    foodId: food.id,
    aiConfidence: null,
    name: food.name,
    unit: "g",
    quantity: "100",
    per: strings({
      kcal: p.kcal,
      proteinG: p.proteinG ?? 0,
      carbG: p.carbG ?? 0,
      fatG: p.fatG ?? 0,
    }),
    perEdited: false,
  };
}

function manualLine(): Line {
  return {
    key: newKey(),
    aiConfidence: null,
    name: "",
    unit: "份",
    quantity: "1",
    per: { kcal: "0", proteinG: "0", carbG: "0", fatG: "0" },
    perEdited: false,
  };
}

/** API shape: saved items by id, TFDA foods by foodId, manual items by neither. */
function itemInput(line: Line, totals: Nutrition): MealItemInput {
  const ref = line.id
    ? { id: line.id }
    : line.foodId
      ? { foodId: line.foodId }
      : {};
  return {
    ...ref,
    name: line.name.trim(),
    quantity: Number(line.quantity),
    unit: line.unit,
    ...totals,
  };
}

type Load = "loading" | "ready" | "missing" | "failed";

export function MealEdit({
  id = null,
  commentFocus = null,
  type = null,
  today,
  onFatal,
  onDone = () => window.location.assign("/records"),
}: MealEditProps) {
  const editing = id !== null && id !== "";
  const [load, setLoad] = useState<Load>(editing ? "loading" : "ready");
  const [loadError, setLoadError] = useState<unknown>(null);
  const [date, setDate] = useState(today);
  const [mealType, setMealType] = useState<MealType>(() =>
    isMealType(type) ? type : defaultMealType(taipeiHour(new Date())),
  );
  const [draft, setDraft] = useState(false);
  const [lines, setLines] = useState<Line[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // Signed url; expires, so a load failure just hides the photo.
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!editing) return;
    let live = true;
    apiFetch<MealDetail>(`/meals/${encodeURIComponent(id)}`)
      .then((meal) => {
        if (!live) return;
        setDate(meal.eatenOn);
        setMealType(meal.mealType);
        setDraft(meal.status === "draft");
        setLines(meal.items.map(lineFromItem));
        setPhotoUrl(meal.photoUrl ?? null);
        setLoad("ready");
      })
      .catch((err: unknown) => {
        if (!live) return;
        if (isAuthExpired(err)) onFatal();
        else if (err instanceof ApiHttpError && err.status === 404)
          setLoad("missing");
        else {
          setLoadError(err);
          setLoad("failed");
        }
      });
    return () => {
      live = false;
    };
  }, [editing, id, onFatal]);

  if (load === "loading") {
    return (
      <main>
        <h1>修改這一餐</h1>
        <Skeleton layout="rows" />
      </main>
    );
  }
  if (load === "missing" || load === "failed") {
    return (
      <main>
        <section className="card stack">
          <p>
            {load === "missing"
              ? NOT_FOUND
              : failureMessage(loadError, "載入失敗，請稍後再試。")}
          </p>
          <a href="/records">回到我的紀錄</a>
        </section>
      </main>
    );
  }

  const append = (line: Line) => {
    if (lines.length >= MAX_MEAL_ITEMS) {
      setError(`一餐最多 ${MAX_MEAL_ITEMS} 個品項`);
      return;
    }
    setError(null);
    setLines((ls) => [...ls, line]);
  };

  const totals = lines.map(lineTotals);
  const allValid = lines.length > 0 && totals.every((t) => t !== null);
  const total = sumNutrition(totals.filter((t) => t !== null));

  const fail = (err: unknown, fallback: string) => {
    if (isAuthExpired(err)) onFatal();
    else if (err instanceof ApiHttpError && err.status === 404)
      setLoad("missing");
    else setError(failureMessage(err, fallback));
  };

  const save = async () => {
    if (!allValid || busy) return;
    setBusy(true);
    setError(null);
    const items = lines.map((l, i) => itemInput(l, totals[i] as Nutrition));
    try {
      if (editing) {
        await apiFetch<Meal>(`/meals/${encodeURIComponent(id)}`, {
          method: "PUT",
          body: JSON.stringify({ mealType, items }),
        });
      } else {
        await apiFetch<Meal>("/meals", {
          method: "POST",
          body: JSON.stringify({ eatenOn: date, mealType, items }),
        });
      }
      onDone();
    } catch (err) {
      fail(err, "儲存失敗，請稍後再試。");
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!editing || busy) return;
    setBusy(true);
    setError(null);
    try {
      await apiFetch<void>(`/meals/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      onDone();
    } catch (err) {
      setConfirmDelete(false);
      fail(err, "刪除失敗，請稍後再試。");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="meal-page">
      <p className="step">{dateLabel(date)}</p>
      <div className="meal-heading">
        <h1>{editing ? "修改這一餐" : "記錄一餐"}</h1>
        {editing && (
          <details>
            <summary>更多</summary>
            <button
              type="button"
              className="text-button danger-text"
              disabled={busy}
              onClick={(e) => {
                e.currentTarget.closest("details")?.removeAttribute("open");
                setConfirmDelete(true);
              }}
            >
              刪除這一餐
            </button>
          </details>
        )}
      </div>
      {photoUrl !== null && (
        <img
          className="meal-photo"
          src={photoUrl}
          alt="這一餐的照片"
          onError={() => setPhotoUrl(null)}
        />
      )}
      {draft && (
        <p className="muted">AI 估計的草稿，按「儲存並確認」就會記錄</p>
      )}
      <div className="seg meal-types" role="group" aria-label="餐別">
        {MEAL_TYPES.map((t) => (
          <button
            key={t}
            type="button"
            aria-pressed={mealType === t}
            onClick={() => setMealType(t)}
          >
            {MEAL_TYPE_LABELS[t]}
          </button>
        ))}
      </div>
      <div className="stack meal-items">
        {lines.length === 0 && (
          <p className="muted">還沒有品項，先搜尋食物。</p>
        )}
        {lines.map((line) => (
          <MealItemCard
            key={line.key}
            line={line}
            onChange={(next) =>
              setLines((ls) => ls.map((l) => (l.key === line.key ? next : l)))
            }
            onRemove={() =>
              setLines((ls) => ls.filter((l) => l.key !== line.key))
            }
          />
        ))}
      </div>
      <FoodSearch
        onPick={(food) => append(lineFromFood(food))}
        onManual={() => append(manualLine())}
        onFatal={onFatal}
      />
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {editing && !draft && (
        <section className="card meal-comments" aria-labelledby="meal-comments">
          <h2 id="meal-comments">留言</h2>
          <CommentThread
            {...myRecordThread("meal", id, onFatal)}
            scrollOnOpen={commentFocus !== null}
            unread={commentFocus ?? 0}
            collapse
            label="這一餐的留言"
            composerLabel="回覆這一餐"
          />
        </section>
      )}
      <div className="bottom-bar meal-bar">
        <div className="meal-total-row">
          <p className="meal-total">
            合計 <strong className="num">{total.kcal}</strong> kcal
          </p>
          <p className="meal-total-macros muted num">
            蛋白質 {total.proteinG} g · 碳水 {total.carbG} g · 脂肪 {total.fatG}{" "}
            g
          </p>
        </div>
        {confirmDelete ? (
          <ConfirmRow
            label="刪除這一餐"
            message="確定要刪除這一餐嗎？"
            confirmLabel="確定刪除"
            busy={busy}
            onConfirm={() => void remove()}
            onCancel={() => setConfirmDelete(false)}
          />
        ) : (
          <>
            <button
              type="button"
              disabled={!allValid || busy}
              onClick={() => void save()}
            >
              儲存並確認
            </button>
          </>
        )}
      </div>
    </main>
  );
}
