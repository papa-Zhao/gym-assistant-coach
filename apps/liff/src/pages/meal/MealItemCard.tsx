import { useState } from "react";
import {
  ITEM_LIMITS,
  MEAL_UNITS,
  QUANTITY_LIMITS,
  isValidQuantity,
  quantityStep,
  totalFor,
  unitBasis,
  type MealUnit,
  type Nutrition,
} from "@gac/shared";
import { Icon } from "../../components/Icon";

type PerField = keyof Nutrition;

/** One item being edited; numbers stay strings while the user types. */
export interface Line {
  key: string;
  /** Saved item id (edit mode). */
  id?: string;
  /** TFDA food a newly added line came from. */
  foodId?: string;
  aiConfidence: number | null;
  name: string;
  unit: MealUnit;
  quantity: string;
  /** Nutrition per unit (per 100 for g / ml). */
  per: Record<PerField, string>;
  /** Saved values; totals scale from these until `perEdited`. */
  orig?: { name: string; unit: MealUnit; quantity: number; totals: Nutrition };
  /** Per-unit values (or the unit) were changed by the user. */
  perEdited: boolean;
}

interface MealItemCardProps {
  line: Line;
  onChange: (next: Line) => void;
  onRemove: () => void;
}

const QUANTITY_ERROR = `份數要在 ${QUANTITY_LIMITS.min}–${QUANTITY_LIMITS.max} 之間，最多小數 2 位`;
const KCAL_ERROR = `熱量要是 0–${ITEM_LIMITS.kcalMax} 的整數`;
const MACRO_ERROR = `蛋白質、碳水、脂肪要在 0–${ITEM_LIMITS.macroMax} 之間，最多小數 1 位`;
const NAME_ERROR = "請輸入名稱";

const MACROS = [
  ["proteinG", "蛋白質"],
  ["carbG", "碳水"],
  ["fatG", "脂肪"],
] as const;

function quantityOf(line: Line): number | null {
  const n = Number(line.quantity);
  return line.quantity.trim() !== "" && isValidQuantity(n) ? n : null;
}

function decimalsOk(n: number, places: number): boolean {
  const f = 10 ** places;
  return Math.abs(n * f - Math.round(n * f)) < 1e-9;
}

function inRange(raw: string, max: number, places: number): number | null {
  const n = Number(raw);
  if (raw.trim() === "" || !Number.isFinite(n)) return null;
  return n >= 0 && n <= max && decimalsOk(n, places) ? n : null;
}

function perOf(line: Line): Nutrition | null {
  const kcal = inRange(line.per.kcal, ITEM_LIMITS.kcalMax, 0);
  const proteinG = inRange(line.per.proteinG, ITEM_LIMITS.macroMax, 1);
  const carbG = inRange(line.per.carbG, ITEM_LIMITS.macroMax, 1);
  const fatG = inRange(line.per.fatG, ITEM_LIMITS.macroMax, 1);
  if (kcal === null || proteinG === null || carbG === null || fatG === null)
    return null;
  return { kcal, proteinG, carbG, fatG };
}

/** Unedited saved items scale their original totals so rounded per-unit values never drift. */
function rawTotals(line: Line): Nutrition | null {
  const q = quantityOf(line);
  if (q === null) return null;
  if (line.orig && !line.perEdited)
    return totalFor(line.orig.totals, q / line.orig.quantity, "份");
  const per = perOf(line);
  return per === null ? null : totalFor(per, q, line.unit);
}

/** Validation messages for a line, in display order, without duplicates. */
export function lineErrors(line: Line): string[] {
  const errors = new Set<string>();
  if (line.name.trim() === "") errors.add(NAME_ERROR);
  if (quantityOf(line) === null) errors.add(QUANTITY_ERROR);
  if (!line.orig || line.perEdited) {
    if (inRange(line.per.kcal, ITEM_LIMITS.kcalMax, 0) === null)
      errors.add(KCAL_ERROR);
    if (
      MACROS.some(
        ([f]) => inRange(line.per[f], ITEM_LIMITS.macroMax, 1) === null,
      )
    )
      errors.add(MACRO_ERROR);
  }
  // Valid per-unit values can still add up to a row total over the limits.
  const t = rawTotals(line);
  if (t !== null && t.kcal > ITEM_LIMITS.kcalMax) errors.add(KCAL_ERROR);
  if (t !== null && MACROS.some(([f]) => t[f] > ITEM_LIMITS.macroMax))
    errors.add(MACRO_ERROR);
  return [...errors];
}

/** Row totals sent to the API and shown as the subtotal; null while invalid. */
export function lineTotals(line: Line): Nutrition | null {
  return lineErrors(line).length > 0 ? null : rawTotals(line);
}

/** "每顆" for count units, "每 100 g" for g / ml. */
function basisLabel(unit: MealUnit): string {
  return unitBasis(unit) === 100 ? `每 100 ${unit}` : `每${unit}`;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function MealItemCard({ line, onChange, onRemove }: MealItemCardProps) {
  const [expanded, setExpanded] = useState(!line.id);
  const [open, setOpen] = useState(false);
  const label = line.name.trim() || "新品項";
  const basis = basisLabel(line.unit);
  const step = quantityStep(line.unit);
  const q = quantityOf(line);
  const total = lineTotals(line);
  const errors = lineErrors(line);
  const per = perOf(line);
  const aiShown =
    line.aiConfidence !== null &&
    !line.perEdited &&
    line.name.trim() === (line.orig?.name ?? line.name).trim();

  const bump = (dir: 1 | -1) => {
    if (q === null) return;
    const next = Math.min(
      QUANTITY_LIMITS.max,
      Math.max(QUANTITY_LIMITS.min, round2(q + dir * step)),
    );
    onChange({ ...line, quantity: String(next) });
  };
  const setPer = (field: PerField, value: string) =>
    onChange({
      ...line,
      per: { ...line.per, [field]: value },
      perEdited: true,
    });

  const show = expanded || errors.length > 0;
  return (
    <section className="card meal-item">
      <button
        type="button"
        className="item-summary"
        aria-expanded={show}
        aria-label={`${show ? "收合" : "展開"} ${label}，${line.quantity} ${line.unit}，${total?.kcal ?? "—"} kcal`}
        disabled={errors.length > 0}
        onClick={() => setExpanded(!show)}
      >
        <span>
          {label}
          {!show && aiShown && <span className="ai-tag">AI 估計</span>}
        </span>
        <span className="num">
          {line.quantity} {line.unit}
        </span>
        <span className="num">{total?.kcal ?? "—"} kcal</span>
        <Icon
          name="chevronRight"
          className={show ? "per-chevron open" : "per-chevron"}
          size={16}
        />
      </button>
      {show && (
        <>
          <div className="meal-item-head">
            <input
              className="meal-name-input"
              type="text"
              aria-label={`${label} 名稱`}
              placeholder="品項名稱"
              maxLength={ITEM_LIMITS.nameMax}
              // Only manual lines mount empty and unsaved; focus them once.
              autoFocus={!line.id && !line.foodId && line.name === ""}
              aria-invalid={line.name.trim() === ""}
              value={line.name}
              onChange={(e) => onChange({ ...line, name: e.target.value })}
            />
            {aiShown && <span className="ai-tag">AI 估計</span>}
            <button
              type="button"
              className="icon-btn"
              aria-label={`刪除 ${label}`}
              onClick={onRemove}
            >
              <Icon name="trash" />
            </button>
          </div>
          <div className="meal-item-row">
            <div className="meal-item-controls">
              <button
                type="button"
                className="step-btn"
                aria-label={`${label} 減少 ${step} ${line.unit}`}
                disabled={q === null || q <= QUANTITY_LIMITS.min}
                onClick={() => bump(-1)}
              >
                <Icon name="minus" />
              </button>
              <input
                className="grams-input"
                type="text"
                inputMode="decimal"
                aria-label={`${label} 份數`}
                aria-invalid={q === null}
                onFocus={(e) => e.currentTarget.select()}
                value={line.quantity}
                onChange={(e) =>
                  onChange({ ...line, quantity: e.target.value })
                }
              />
              <button
                type="button"
                className="step-btn"
                aria-label={`${label} 增加 ${step} ${line.unit}`}
                disabled={q === null || q >= QUANTITY_LIMITS.max}
                onClick={() => bump(1)}
              >
                <Icon name="plus" />
              </button>
            </div>
            <select
              className="unit-select"
              aria-label={`${label} 單位`}
              value={line.unit}
              onChange={(e) =>
                // Relabel only: no conversion between units.
                onChange({
                  ...line,
                  unit: e.target.value as MealUnit,
                  perEdited: true,
                })
              }
            >
              {MEAL_UNITS.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
            <span className="meal-subtotal num">
              小計 {total ? `${total.kcal} kcal` : "—"}
            </span>
          </div>
          <div className="meal-quantities">
            {(step === 10 ? [50, 100, 150] : [0.5, 1, 2]).map((amount) => (
              <button
                type="button"
                key={amount}
                className="secondary quiet"
                aria-label={`${label} 設為 ${amount} ${line.unit}`}
                aria-pressed={amount === q}
                onClick={() => onChange({ ...line, quantity: String(amount) })}
              >
                {amount} {line.unit}
              </button>
            ))}
          </div>
          <div className="meal-per-row">
            <span className="muted num">
              {per
                ? `${basis} ${per.kcal} kcal · 蛋白質 ${per.proteinG} g`
                : `${basis} —`}
            </span>
            <button
              type="button"
              className="text-button mini meal-per-toggle"
              disabled={
                errors.includes(KCAL_ERROR) || errors.includes(MACRO_ERROR)
              }
              aria-expanded={open}
              aria-label={`修改 ${label} 營養`}
              onClick={() => setOpen((o) => !o)}
            >
              <Icon
                name="chevronRight"
                size={16}
                className={open ? "per-chevron open" : "per-chevron"}
              />
              {open ? "收合營養" : "修改營養"}
            </button>
          </div>
          {open && (
            <div className="meal-per-fields">
              <label className="meal-per-field">
                <span>熱量 kcal</span>
                <input
                  type="text"
                  inputMode="numeric"
                  aria-label={`${label} ${basis} 熱量`}
                  value={line.per.kcal}
                  onChange={(e) => setPer("kcal", e.target.value)}
                />
              </label>
              {MACROS.map(([field, name]) => (
                <label key={field} className="meal-per-field">
                  <span>{name} g</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    aria-label={`${label} ${basis} ${name}`}
                    value={line.per[field]}
                    onChange={(e) => setPer(field, e.target.value)}
                  />
                </label>
              ))}
            </div>
          )}
          {errors.map((msg) => (
            <p key={msg} className="error-text field-error" role="alert">
              {msg}
            </p>
          ))}
        </>
      )}{" "}
    </section>
  );
}
