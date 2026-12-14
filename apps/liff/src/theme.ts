import { fontFamily, minTouchTarget, radius, tokensCss } from "@gac/shared";

/** Design-token variables plus the few base rules the LIFF screens need. */
export function themeCss(): string {
  return `${tokensCss()}
body {
  margin: 0;
  background: var(--color-bg);
  color: var(--color-text);
  font-family: ${fontFamily.body};
  font-size: var(--font-size-body);
}
main {
  box-sizing: border-box;
  min-height: 100vh;
  padding: var(--space-6) var(--space-4);
}
.card {
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: ${radius.lg}px;
  padding: var(--space-6);
}
h1 {
  margin: 0 0 var(--space-3);
  font-family: var(--font-display);
  font-weight: 900;
  font-size: var(--font-size-title);
}
p { margin: 0 0 var(--space-4); line-height: 1.7; }
h2 {
  margin: 0 0 var(--space-3);
  font-size: var(--font-size-heading);
}
.card + .card, h1 + .card, .step + h1 { margin-top: var(--space-4); }
.step { margin: 0 0 var(--space-2); color: var(--color-text-muted); font-size: var(--font-size-caption); }
.muted { color: var(--color-text-muted); font-size: var(--font-size-caption); }
.stack { display: flex; flex-direction: column; gap: var(--space-4); }
.stack p { margin: 0; }
fieldset { margin: 0; padding: 0; border: 0; }
legend { padding: 0; margin-bottom: var(--space-2); font-weight: 700; }
.chips { display: flex; flex-wrap: wrap; gap: var(--space-2); }
.chips.column { flex-direction: column; }
.chip {
  display: flex;
  align-items: center;
  min-height: ${minTouchTarget}px;
  box-sizing: border-box;
  padding: 0 var(--space-4);
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-pill);
  background: var(--color-surface);
  cursor: pointer;
}
.chip.selected {
  background: var(--color-primary-soft);
  border-color: var(--color-primary);
  font-weight: 700;
}
.chip input { position: absolute; opacity: 0; pointer-events: none; }
.chip:has(input:focus-visible) { outline: 2px solid var(--color-primary); outline-offset: 2px; }
.profile-measures { display: grid; gap: var(--space-3); grid-template-columns: repeat(auto-fit, minmax(min(100%, 7rem),1fr)); }
.profile-measures :is(.field, input) { min-width: 0; }
button.profile-back { width: auto; padding: 0; }
.field { display: flex; flex-direction: column; gap: var(--space-2); font-weight: 700; }
::placeholder { color: var(--color-text-muted); opacity: 1; }
.field input, .field select {
  min-height: ${minTouchTarget}px;
  box-sizing: border-box;
  padding: 0 var(--space-4);
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-md);
  background: var(--color-bg);
  color: var(--color-text);
  font-family: inherit;
  font-size: var(--font-size-body);
}
.field textarea {
  box-sizing: border-box;
  padding: var(--space-3) var(--space-4);
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-md);
  background: var(--color-bg);
  color: var(--color-text);
  font-family: inherit;
  font-size: var(--font-size-body);
  font-weight: 400;
  resize: vertical;
}
.application-summary { margin: 0; }
.application-summary dt { color: var(--color-text-muted); font-size: var(--font-size-caption); }
.application-summary dd { margin: 0 0 var(--space-3); white-space: pre-wrap; }
.application-intro { white-space: pre-wrap; }
.kcal { text-align: center; }
.kcal-num {
  font-family: var(--font-display);
  font-weight: 900;
  font-size: var(--font-size-display);
  color: var(--color-primary);
}
.kcal-unit { margin-left: var(--space-2); color: var(--color-text-muted); }
.macros { display: grid; grid-template-columns: repeat(3, 1fr); gap: var(--space-2); }
.macro {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-1);
  padding: var(--space-3) var(--space-2);
  border-radius: var(--radius-sm);
  background: var(--color-surface-alt);
}
.explain {
  padding: var(--space-3) var(--space-4);
  border-radius: var(--radius-sm);
  background: var(--color-accent-soft);
  color: var(--color-on-accent-soft);
}
.explain p + p { margin-top: var(--space-2); font-weight: 700; }
.share-card { gap: var(--space-2); }
.share-card.confirming { gap: var(--space-4); }
.share-card h2 { margin: 0; color: var(--color-text-muted); font-size: var(--font-size-caption); }
.share-card .explain { line-height: 1.7; }
.share-card .explain p + p { margin-top: 0; font-weight: 400; }
.share-items { margin: var(--space-1) 0 var(--space-2); padding-left: var(--space-5); }
.share-card .share-stopped {
  align-self: flex-start;
  padding: var(--space-2) var(--space-4);
  border-radius: var(--radius-pill);
  background: var(--color-accent-soft);
  color: var(--color-on-accent-soft);
  font-weight: 700;
}
.field textarea {
  box-sizing: border-box;
  width: 100%;
  padding: var(--space-3) var(--space-4);
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-md);
  background: var(--color-bg);
  color: var(--color-text);
  font-family: inherit;
  font-size: var(--font-size-body);
  line-height: 1.7;
  resize: none;
}
.field-help { display: flex; justify-content: space-between; gap: var(--space-2); font-weight: 400; }
.error-text, .errors { color: var(--color-danger); }
.errors { margin: 0; padding-left: var(--space-5); }
button.secondary {
  background: transparent;
  color: var(--color-primary);
  border: 1px solid var(--color-primary);
}
button:disabled { opacity: 0.5; cursor: not-allowed; }
.list { padding: var(--space-4) var(--space-6); }
.list h2 { color: var(--color-text-muted); font-size: var(--font-size-caption); }
.list .row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  box-sizing: border-box;
  width: 100%;
  min-height: ${minTouchTarget}px;
  padding: 0;
  border-radius: 0;
  background: transparent;
  color: var(--color-text);
  font-weight: 400;
  text-align: left;
  text-decoration: none;
}
.badge {
  padding: var(--space-1) var(--space-2);
  border-radius: var(--radius-pill);
  background: var(--color-surface-alt);
  color: var(--color-text-muted);
  font-size: var(--font-size-caption);
}
.seg {
  display: flex;
  gap: var(--space-1);
  margin: 0 0 var(--space-4);
  padding: var(--space-1);
  border-radius: var(--radius-pill);
  background: var(--color-surface-alt);
}
.seg button {
  flex: 1;
  padding: 0 var(--space-2);
  background: transparent;
  color: var(--color-text-muted);
}
.seg button[aria-pressed="true"] {
  background: var(--color-surface);
  color: var(--color-text);
}
.metric-value { font-family: var(--font-display); font-weight: 900; font-size: var(--font-size-display); }
.metric-unit { margin-left: var(--space-1); color: var(--color-text-muted); }
.change { margin: 0; color: var(--color-accent); font-weight: 700; }
.chart { display: block; width: 100%; height: auto; }
.chart-range { display: flex; justify-content: space-between; }
.legend { display: flex; gap: var(--space-4); margin: 0; }
.legend span::before {
  content: "";
  display: inline-block;
  margin-right: var(--space-1);
  vertical-align: middle;
}
.legend .l-dot::before { width: 8px; height: 8px; border-radius: 50%; background: var(--color-chart-daily); }
.legend .l-line::before { width: 16px; height: 3px; background: var(--color-primary); }
.tiles { display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-4); margin-top: var(--space-4); }
button.tile {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-1);
  padding: var(--space-4);
  border: 1px solid var(--color-border);
  border-radius: ${radius.lg}px;
  background: var(--color-surface);
  color: var(--color-text);
  font-weight: 400;
  text-align: left;
}
button.tile[aria-pressed="true"] {
  border-color: var(--color-primary);
  background: var(--color-primary-soft);
}
button.tile strong { font-size: var(--font-size-heading); }
.tile.back { margin-top: var(--space-3); }
a.card.link { display: block; color: inherit; text-decoration: none; }
.card + a.card, a.card + .card, .tiles + .card, .card + p.muted, p.muted + .card { margin-top: var(--space-4); }
.workout { padding-bottom: calc(${minTouchTarget}px * 2 + var(--space-8) + env(safe-area-inset-bottom)); }
.workout-head { display: flex; align-items: baseline; justify-content: space-between; }
.workout-head h1 { margin: 0 0 var(--space-3); }
.elapsed { color: var(--color-text-muted); font-variant-numeric: tabular-nums; }
.exercise-card { display: flex; flex-direction: column; gap: var(--space-2); }
.exercise-card p { margin: 0; }
.exercise-name { margin: 0; font-family: var(--font-display); font-weight: 900; font-size: var(--font-size-title); }
.exercise-name small { font-family: var(--font-body); font-weight: 400; }
.exercise-card .badge { align-self: flex-start; }
.set-grid { display: flex; flex-direction: column; gap: var(--space-2); margin-top: var(--space-2); }
.set-row { display: grid; grid-template-columns: 0.8fr 1.3fr 0.9fr 0.9fr 1fr 3.25rem; gap: var(--space-1); align-items: center; }
.set-row.cardio-row { grid-template-columns: auto 1fr auto; gap: var(--space-2); }
.set-row > button.mini { width: 100%; padding: 0; }
.set-head { color: var(--color-text-muted); font-size: var(--font-size-caption); }
.done-mark { color: var(--color-accent); font-weight: 700; }
.set-no { font-weight: 700; }
.set-cell input {
  box-sizing: border-box;
  width: 100%;
  min-height: ${minTouchTarget}px;
  padding: 0 var(--space-1);
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
  color: var(--color-text);
  font-family: inherit;
  font-size: var(--font-size-body);
  text-align: center;
}
.set-cell input.primary-border { border-color: var(--color-primary); }
.set-editor { display: flex; flex-direction: column; gap: var(--space-2); }
.field-error { font-size: var(--font-size-caption); }
.editor-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }
button.mini { padding: 0 var(--space-3); font-size: var(--font-size-caption); }
button.text-button { background: transparent; color: var(--color-primary); }
.bottom-bar {
  position: fixed;
  right: 0;
  bottom: 0;
  left: 0;
  display: flex;
  gap: var(--space-3);
  padding: var(--space-3) var(--space-4);
  padding-bottom: calc(var(--space-3) + env(safe-area-inset-bottom));
  border-top: 1px solid var(--color-border);
  background: var(--color-surface);
}
.bottom-bar > button { flex: 1; }
.confirm-row { display: flex; flex-direction: column; gap: var(--space-2); }
.confirm-actions { display: flex; gap: var(--space-2); }
.confirm-actions > button { flex: 1; }
.bottom-bar > .confirm-row { flex: 1; }
.start-button { margin-top: var(--space-6); }
.exercise-head { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--space-2); }
.exercise-head .exercise-name { flex: 1; min-width: 0; }
.rep-adjust { display: flex; gap: var(--space-2); }
.rep-adjust button { flex: 1; padding-inline: var(--space-2); }
.set-hint { margin: 0; }
.card-links { display: flex; gap: var(--space-2); }
.card-links a { display: inline-flex; align-items: center; min-height: ${minTouchTarget}px; padding: 0 var(--space-2); }
.history-item h3 { margin: var(--space-3) 0 var(--space-1); font-size: var(--font-size-body); font-weight: 700; }
.history-item p { margin: 0; }
.finish-hero { padding: 0; overflow: hidden; }
.finish-head { padding: var(--space-5) var(--space-6); background: var(--color-primary-soft); color: var(--color-primary-strong); }
.finish-head h1 { margin: 0 0 var(--space-1); font-family: inherit; font-weight: 700; font-size: var(--font-size-caption); letter-spacing: 0.05em; }
.finish-head p { margin: 0; line-height: 1.2; }
.finish-value { font-family: var(--font-display); font-weight: 900; font-size: 40px; font-variant-numeric: tabular-nums; }
.finish-unit { margin-left: var(--space-2); font-weight: 700; }
.finish-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(64px, 1fr)); gap: var(--space-2); margin: 0; padding: var(--space-4) var(--space-6) var(--space-5); list-style: none; }
.finish-stats li { display: flex; flex-direction: column; align-items: center; gap: var(--space-1); padding: var(--space-3) var(--space-1); border-radius: var(--radius-sm); background: var(--color-surface-alt); }
.finish-stats strong { font-size: var(--font-size-heading); font-variant-numeric: tabular-nums; }
.finish-stats span { color: var(--color-text-muted); font-size: var(--font-size-caption); }
.finish-hero > .muted { margin: 0; padding: 0 var(--space-6) var(--space-5); }
.finish-prs { display: flex; flex-direction: column; gap: var(--space-2); margin: 0; padding: 0; list-style: none; }
.finish-prs li { display: flex; align-items: center; gap: var(--space-3); padding: var(--space-3) var(--space-4); border: 1px solid var(--color-accent); border-radius: var(--radius-sm); background: var(--color-accent-soft); color: var(--color-on-accent-soft); }
.finish-prs li > span:last-child { display: flex; flex-direction: column; min-width: 0; }
.finish-prs small { color: var(--color-text-muted); font-size: var(--font-size-caption); }
.pr-badge { flex-shrink: 0; padding: var(--space-1) var(--space-2); border-radius: var(--radius-pill); background: var(--color-accent); color: var(--color-surface); font-size: var(--font-size-caption); font-weight: 700; line-height: 1; }
.tips h2, .tips h3 { margin: 0; }
.tips h3 { font-size: var(--font-size-body); font-weight: 700; }
.tips ul { margin: 0; padding-left: var(--space-5); line-height: 1.7; }
.tips li + li { margin-top: var(--space-1); }
.rest-timer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  margin-bottom: var(--space-3);
  padding: var(--space-2) var(--space-4);
  flex-wrap: wrap;
  border: 1px solid var(--color-primary);
  border-radius: var(--radius-sm);
  background: var(--color-primary-soft);
}
@keyframes rest-flash {
  0%, 100% { background: var(--color-primary-soft); }
  50% { background: var(--color-primary); }
}
.rest-timer.ended { animation: rest-flash 1s ease-in-out 3; }
@media (prefers-reduced-motion: reduce) {
  .rest-timer.ended { animation: none; background: var(--color-primary); color: var(--color-on-primary); }
}
.rest-timer.ended .rest-label { color: var(--color-on-primary); }
.rest-timer.ended button.secondary { color: var(--color-on-primary); border-color: var(--color-on-primary); }
.rest-timer.compact { padding: var(--space-1) var(--space-4); flex-wrap: nowrap; }
.rest-pinned {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  z-index: 2;
  padding: var(--space-2) var(--space-4);
  padding-top: calc(var(--space-2) + env(safe-area-inset-top));
  background: var(--color-bg);
}
.rest-pinned:empty { display: none; }
.rest-pinned .rest-timer { margin-bottom: 0; }
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
.rest-label { font-variant-numeric: tabular-nums; }
.rest-actions { display: flex; gap: var(--space-2); }
.picker-list .row { align-items: flex-start; gap: var(--space-2); }
.illus { background: var(--color-surface-alt); border-radius: var(--radius-sm); flex-shrink: 0; }
.illus-photo { object-fit: cover; border-radius: var(--radius-sm); flex-shrink: 0; }
.row-name { flex: 1; min-width: 0; }
.row-tag {
  flex-shrink: 0;
  white-space: nowrap;
  height: 28px;
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
}
.picker-list { margin-top: var(--space-4); }
.template-row { display: flex; flex-direction: column; gap: var(--space-2); }
.bar-row { display: grid; grid-template-columns: 4em 1fr auto; gap: var(--space-2); align-items: center; }
.bar-track { height: 8px; border-radius: var(--radius-pill); background: var(--color-surface-alt); box-shadow: inset 0 0 0 1px var(--color-border-strong); }
.bar-fill { display: block; height: 100%; border-radius: var(--radius-pill); background: var(--color-accent); }
.picker-chips { margin-top: var(--space-3); }
.picker-actions { margin-top: var(--space-4); }
.picker-photo { margin-top: var(--space-3); margin-bottom: var(--space-3); }
.chip[aria-pressed="true"] { background: var(--color-primary-soft); border-color: var(--color-primary); font-weight: 700; }
button.chip { color: var(--color-text); font-weight: 400; }
.meal-page { padding-bottom: calc(220px + env(safe-area-inset-bottom)); }
.meal-page .chips { margin-bottom: var(--space-4); }
.meal-photo { display: block; width: 100%; max-height: 240px; object-fit: cover; border-radius: ${radius.lg}px; margin-bottom: var(--space-4); }
.meal-items:not(:empty) { margin-bottom: var(--space-4); }
.meal-item { display: flex; flex-direction: column; gap: var(--space-3); padding: var(--space-4); }
.meal-item + .meal-item { margin-top: 0; }
.meal-item-head { display: flex; flex-direction: column; gap: var(--space-1); }
.ai-tag { margin-left: var(--space-2); padding: 0 var(--space-2); border-radius: var(--radius-pill); background: var(--color-primary-soft); color: var(--color-text); font-size: var(--font-size-caption); font-weight: 400; white-space: nowrap; }
.meal-item-controls { display: flex; align-items: center; gap: var(--space-2); }
.step-btn { min-width: ${minTouchTarget}px; padding: 0; }
.grams-input {
  box-sizing: border-box;
  flex: 1;
  min-width: 0;
  min-height: ${minTouchTarget}px;
  padding: 0 var(--space-2);
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
  color: var(--color-text);
  font-family: inherit;
  font-size: var(--font-size-body);
  text-align: center;
}
.food-row { gap: var(--space-2); }
.food-kcal { flex-shrink: 0; }
.food-source { margin: 0; }
.meal-bar { flex-direction: column; gap: var(--space-2); }
.meal-list .meal-row:has(+ .comment-new-tag) { border-bottom: 0; }
.meal-list .row.comment-new-tag { justify-content: flex-start; gap: var(--space-1); color: var(--color-primary); min-height: ${minTouchTarget}px; }
.meal-list .meal-row { flex-wrap: wrap; overflow-wrap: anywhere; }
@media (max-height: 480px) {
  .meal-page .meal-bar { position: static; margin-top: var(--space-4); }
  main.meal-page { padding-bottom: env(safe-area-inset-bottom); }
}
.meal-comments :is(.comment-end, .comment-new-divider) { scroll-margin-bottom: calc(180px + env(safe-area-inset-bottom)); }
.meal-bar p { margin: 0; }
.meal-total { text-align: center; }
.meal-kcal { margin: 0 0 var(--space-2); }
.meal-list { padding: var(--space-2) 0 0; }
.meal-row { gap: var(--space-2); color: inherit; }
.meal-type { flex-shrink: 0; width: 3em; font-weight: 700; }
.meal-row-kcal, .meal-add { flex-shrink: 0; color: var(--color-text-muted); }
.meal-add { color: var(--color-primary); font-weight: 700; }
.splash {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-3);
  text-align: center;
}
.splash .splash-name {
  margin: var(--space-2) 0 0;
  font-family: var(--font-display);
  font-weight: 900;
  font-size: var(--font-size-title);
}
.splash p { margin: 0; }
.splash-logo { animation: splash-breathe 2.4s ease-in-out infinite; }
@keyframes splash-breathe {
  0%, 100% { transform: scale(1); }
  50% { transform: scale(1.05); }
}
.skeleton-stack { display: flex; flex-direction: column; gap: var(--space-3); }
.skeleton-stack > .card + .card { margin-top: 0; }
.skeleton-tiles { display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-4); }
.skeleton {
  position: relative;
  display: block;
  overflow: hidden;
  max-width: 100%;
  border-radius: var(--radius-sm);
  background: var(--color-surface-alt);
}
.skeleton.pill { border-radius: var(--radius-pill); }
.skeleton::after {
  content: "";
  position: absolute;
  inset: 0;
  background: linear-gradient(90deg, transparent, var(--color-surface), transparent);
  opacity: 0.6;
  transform: translateX(-100%);
  animation: skeleton-shimmer 1.4s ease-in-out infinite;
}
@keyframes skeleton-shimmer { to { transform: translateX(100%); } }
@media (prefers-reduced-motion: reduce) {
  .splash-logo, .skeleton::after { animation: none; }
  .skeleton::after { display: none; }
  .per-chevron { transition: none; }
}
button {
  min-height: ${minTouchTarget}px;
  padding: 0 var(--space-6);
  border: 0;
  border-radius: var(--radius-pill);
  background: var(--color-primary);
  color: var(--color-on-primary);
  font-family: inherit;
  font-size: var(--font-size-body);
  font-weight: 700;
  cursor: pointer;
  transition: transform 120ms ease-out, background-color 150ms ease-out, opacity 150ms ease-out;
}
button:active:not(:disabled), a.pill-link:active { transform: scale(0.97); }
button:focus-visible, a:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
@media (prefers-reduced-motion: reduce) {
  button, a.pill-link { transition: none; }
  button:active:not(:disabled), a.pill-link:active { transform: none; }
}

/* ---- Refresh: shared pieces (icons, card headers, numbers) ---- */
:root { --shadow-card: 0 1px 2px rgba(43, 36, 32, 0.04), 0 6px 20px rgba(43, 36, 32, 0.06); }
@media (prefers-color-scheme: dark) { :root { --shadow-card: none; } }
.card { box-shadow: var(--shadow-card); }
.icon { flex-shrink: 0; vertical-align: middle; }
.num { font-variant-numeric: tabular-nums; }
main > h1 { margin-bottom: var(--space-4); }
.card-head { display: flex; align-items: center; gap: var(--space-3); margin-bottom: var(--space-4); }
.card-head h2 { flex: 1; margin: 0; }
.card-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border-radius: 12px;
  background: var(--color-primary-soft);
  color: var(--color-primary-strong);
  flex-shrink: 0;
}
.card-chevron { color: var(--color-text-muted); }
a.card.link:active { transform: scale(0.99); }
.card-links { gap: var(--space-3); margin-top: var(--space-4); }
.card-links a.pill-link {
  flex: 1;
  justify-content: center;
  gap: var(--space-1);
  padding: 0 var(--space-4);
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-pill);
  color: var(--color-text);
  font-weight: 700;
  text-decoration: none;
  transition: transform 120ms ease-out;
}
.card-links a.pill-link.primary { border-color: transparent; background: var(--color-primary); color: var(--color-on-primary); }
.icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: ${minTouchTarget}px;
  min-width: ${minTouchTarget}px;
  padding: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--color-text-muted);
}
.icon-btn.danger { color: var(--color-danger); }

/* Records */
.records {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-content: start;
  gap: var(--space-4);
  max-width: 66rem;
  margin-inline: auto;
  padding: clamp(20px, 4vw, 48px) clamp(16px, 3vw, 32px);
}
.records > h1 { margin: 0; font-size: clamp(1.75rem, 4vw, 2.5rem); }
main.records > .card { margin: 0; min-width: 0; padding: clamp(16px, 3vw, 32px); }
.records-training {
  background: var(--color-primary-soft);
  border-top: 4px solid var(--color-primary);
}
.records-training .card-head { flex-wrap: wrap; }
.records-training .card-icon { background: var(--color-primary); color: var(--color-on-primary); }
.records-training .week-range, .records .weight-date {
  color: var(--color-text-muted);
  font-size: var(--font-size-caption);
}
.records-training .stat { padding: var(--space-2) 0; background: transparent; }
.records-training .stat + .stat {
  padding-inline-start: var(--space-5);
  border-inline-start: 1px solid var(--color-border-strong);
  border-radius: 0;
}
.records-training .stat-value { font-size: clamp(2rem, 5vw, 3rem); }
.records-training .card-links { flex-wrap: wrap; }
.records-training .card-links a { flex: 1 1 6rem; }
.records-training .pill-link:not(.primary) { background: var(--color-surface); }
.records .weight-row { flex-wrap: wrap; align-items: center; }
.records .weight-date { margin-bottom: var(--space-2); }
.records .today-kcal { flex-wrap: wrap; }
.records .today-side { flex: 1 1 9rem; }
.records .meal-row { flex-wrap: wrap; padding-block: var(--space-2); }
.records .row-name { overflow-wrap: anywhere; }
.records a:focus-visible { outline: 3px solid var(--color-primary); outline-offset: 3px; }
.records .meal-row:active { background: var(--color-surface-alt); }
@media (hover: hover) {
  .records .meal-row:hover { background: var(--color-surface-alt); }
  .records-body:hover, .records-training .pill-link:hover { box-shadow: 0 0 0 2px var(--color-primary); }
}
@media (min-width: 48rem) {
  .records { grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr); gap: var(--space-6); }
  .records > h1 { grid-column: 1 / -1; }
  .records > .today-actions { grid-column: 1 / -1; }
  .records-training { grid-column: 1; }
  .records > section[aria-label="飲食"] { grid-column: 2; grid-row: span 2; }
  .records-body { grid-column: 1; }
}
@media (prefers-reduced-motion: reduce) {
  .records a.card.link:active, .records .card-links a.pill-link:active { transform: none; }
}
.records .today-actions { padding: var(--space-4); overflow-wrap: anywhere; }
.today-actions .row { color: var(--color-primary); font-weight: 700; }
.records .metric-value { line-height: 1; }
.weight-row { display: flex; align-items: flex-end; justify-content: space-between; gap: var(--space-4); }
.weight-row p { margin: 0; }
.change { align-self: flex-start; font-weight: 700; }
.weight-value { margin-bottom: var(--space-2) !important; }
.change { display: inline-flex; align-items: center; gap: var(--space-1); font-size: var(--font-size-caption); color: var(--color-text-muted); }
.change.down, .change.up {
  padding: 2px var(--space-2);
  border-radius: var(--radius-pill);
  background: var(--color-accent-soft);
  color: var(--color-on-accent-soft);
}
.sparkline { flex-shrink: 0; }
.sparkline path { fill: none; stroke: var(--color-primary); stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round; }
.stat-pair { display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-3); }
.stat {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  margin: 0;
  padding: var(--space-3) var(--space-4);
  border-radius: var(--radius-md);
  background: var(--color-surface-alt);
}
.stat-label { color: var(--color-text-muted); font-size: var(--font-size-caption); }
.stat-value { font-family: var(--font-display); font-weight: 900; font-size: 28px; line-height: 1.1; }
.stat-value small { margin-left: var(--space-1); font-family: var(--font-body); font-weight: 400; font-size: var(--font-size-caption); color: var(--color-text-muted); }

/* Today's intake: ring + macro bars */
.ring { position: relative; flex-shrink: 0; }
.ring svg { display: block; }
.ring-track { fill: none; stroke: var(--color-surface-alt); }
.ring-fill { fill: none; stroke: var(--color-primary); stroke-linecap: round; transition: stroke-dashoffset 600ms ease-out; }
@media (prefers-reduced-motion: reduce) { .ring-fill { transition: none; } }
.ring-center { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; }
.ring-value { font-family: var(--font-display); font-weight: 900; font-size: 28px; line-height: 1; }
.ring-unit { margin-top: var(--space-1); color: var(--color-text-muted); font-size: 12px; }
.today-kcal { display: flex; align-items: center; gap: var(--space-5); }
.today-side { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: var(--space-3); }
.kcal-left { margin: 0; font-size: var(--font-size-caption); color: var(--color-text-muted); }
.kcal-left strong { color: var(--color-text); font-size: var(--font-size-heading); }
.macro-bars { display: flex; flex-direction: column; gap: var(--space-2); margin: 0; padding: 0; list-style: none; }
.macro-bar { display: grid; grid-template-columns: auto 1fr; gap: 2px var(--space-2); font-size: var(--font-size-caption); }
.macro-bar-num { text-align: right; font-weight: 700; }
.macro-bar .bar-track { grid-column: 1 / -1; height: 6px; }
.macro-bar.protein .bar-fill { background: var(--color-primary); }
.macro-bar.carb .bar-fill { background: var(--color-accent); }
.macro-bar.fat .bar-fill { background: var(--color-text-muted); }
.meal-list { margin-top: var(--space-4); padding: 0; border-top: 1px solid var(--color-border); }
.meal-list .row { border-bottom: 1px solid var(--color-border); min-height: 52px; }
.meal-list .row:last-child { border-bottom: 0; }
.meal-row-kcal { display: inline-flex; align-items: center; gap: 2px; }
.meal-type { color: var(--color-text-muted); font-weight: 700; }
.meal-add {
  display: inline-flex;
  align-items: center;
  padding: var(--space-1) var(--space-3);
  border-radius: var(--radius-pill);
  background: var(--color-primary-soft);
  color: var(--color-primary-strong);
}

/* Active workout */
.workout-head { align-items: center; gap: var(--space-3); }
.workout-head h1 { margin: 0; min-width: 0; }
.elapsed {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  flex-shrink: 0;
  padding: var(--space-1) var(--space-3);
  border-radius: var(--radius-pill);
  background: var(--color-surface-alt);
  color: var(--color-text);
  font-size: var(--font-size-caption);
  font-weight: 700;
}
button.discard-button {
  min-height: 36px;
  margin: var(--space-1) 0 var(--space-2);
  padding: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-caption);
  font-weight: 400;
  text-decoration: underline;
  text-underline-offset: 3px;
}
.workout > .card + .card, .workout > .exercise-card { margin-top: var(--space-4); }
.exercise-card { gap: var(--space-3); }
.exercise-head { align-items: center; gap: var(--space-3); }
.exercise-title { flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: flex-start; gap: var(--space-1); }
.exercise-title .exercise-name { line-height: 1.25; }
.exercise-name small { display: block; margin-top: 2px; font-size: var(--font-size-caption); }
.exercise-head .icon-btn { margin-right: calc(var(--space-2) * -1); }
.last-time { margin: 0; }
.explain.hint { display: flex; align-items: flex-start; gap: var(--space-2); margin: 0; }
.explain.hint .icon { margin-top: 3px; }
.set-row { grid-template-columns: 2.6rem 1.3fr 0.9fr 0.9fr 1fr ${minTouchTarget}px; }
.set-head { padding: 0 var(--space-2); }
.set-row.done {
  min-height: ${minTouchTarget}px;
  padding: 0 0 0 var(--space-2);
  border-radius: var(--radius-sm);
  background: var(--color-accent-soft);
  font-variant-numeric: tabular-nums;
}
.set-row.done .icon-btn { color: var(--color-on-accent-soft); }
.set-row.done .done-mark { color: var(--color-on-accent-soft); }
.set-row.active { padding: 0 var(--space-2); }
.set-row.cardio-row { grid-template-columns: auto 1fr auto; }
.cardio { display: flex; flex-direction: column; gap: var(--space-2); }
button.add-set {
  min-height: ${minTouchTarget}px;
  border: 1.5px dashed var(--color-border-strong);
  background: transparent;
  color: var(--color-primary);
}
.set-editor .editor-actions > button { flex: 1; }
.bottom-bar { box-shadow: 0 -4px 16px rgba(43, 36, 32, 0.06); }

/* Rest timer */
.rest-timer { padding: var(--space-3) var(--space-4); border-radius: var(--radius-md); }
.rest-label { font-size: var(--font-size-heading); }
.rest-actions button.mini { display: inline-flex; align-items: center; gap: 2px; }
.rest-actions button.icon-mini { width: ${minTouchTarget}px; padding: 0; justify-content: center; }

/* Meal edit */
.meal-types { margin-bottom: var(--space-4); }
.meal-types button { min-height: 40px; }
.meal-types button[aria-pressed="true"] { box-shadow: 0 1px 3px rgba(43, 36, 32, 0.12); color: var(--color-primary-strong); }
.meal-item-head { flex-direction: row; align-items: center; justify-content: space-between; gap: var(--space-2); }
.meal-item-head .icon-btn { flex-shrink: 0; margin-right: calc(var(--space-2) * -1); }
.meal-name-input {
  box-sizing: border-box;
  flex: 1;
  min-width: 0;
  min-height: ${minTouchTarget}px;
  padding: 0 var(--space-3);
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
  color: var(--color-text);
  font-family: inherit;
  font-size: var(--font-size-body);
  font-weight: 700;
}
.meal-name-input[aria-invalid="true"] { border-color: var(--color-danger); }
.meal-item-head .ai-tag { flex-shrink: 0; margin-left: 0; }
.meal-item-row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
.meal-item-row .meal-item-controls { flex: 0 1 140px; min-width: 128px; }
.meal-item-controls {
  gap: 0;
  padding: 2px;
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-pill);
  background: var(--color-bg);
}
.meal-item-controls:has([aria-invalid="true"]) { border-color: var(--color-danger); }
.meal-item-controls .step-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: ${minTouchTarget}px;
  border-radius: 50%;
  background: var(--color-primary-soft);
  color: var(--color-primary-strong);
}
.meal-item-controls .grams-input {
  border: 0;
  background: transparent;
  font-weight: 700;
  font-size: var(--font-size-heading);
  font-variant-numeric: tabular-nums;
  text-align: right;
}
.meal-item-controls .grams-input:focus-visible { outline: none; }
.meal-item-controls:focus-within { border-color: var(--color-primary); }
.meal-item-row .grams-input { text-align: center; font-size: var(--font-size-body); }
.unit-select {
  min-height: ${minTouchTarget}px;
  padding: 0 var(--space-3);
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-pill);
  background: var(--color-bg);
  color: var(--color-text);
  font-family: inherit;
  font-size: var(--font-size-body);
}
.meal-subtotal { margin-left: auto; font-weight: 700; white-space: nowrap; }
.meal-per-row { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); }
.meal-per-row .muted { min-width: 0; }
button.meal-per-toggle { display: inline-flex; flex-shrink: 0; align-items: center; gap: 2px; padding: 0 var(--space-2); }
.per-chevron { transition: transform 150ms ease-out; }
.per-chevron.open { transform: rotate(90deg); }
.meal-per-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-2) var(--space-3); }
.meal-per-field { display: flex; flex-direction: column; gap: var(--space-1); color: var(--color-text-muted); font-size: var(--font-size-caption); }
.meal-per-field input {
  box-sizing: border-box;
  width: 100%;
  min-height: ${minTouchTarget}px;
  padding: 0 var(--space-3);
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-sm);
  background: var(--color-bg);
  color: var(--color-text);
  font-family: inherit;
  font-size: var(--font-size-body);
  text-align: right;
}
button.manual-add { align-self: flex-start; padding: 0; }
.meal-total-row { display: flex; flex-direction: column; align-items: center; gap: 2px; }
.meal-total { margin: 0; }
.meal-total strong { font-family: var(--font-display); font-weight: 900; font-size: var(--font-size-title); }
.meal-total-macros { margin: 0; }
.meal-bar > button { flex: none; width: 100%; }
button.danger-text { color: var(--color-danger); }

/* Shared: list rows with icons, quiet buttons, danger */
.list h2 { margin-bottom: var(--space-1); }
.list .row { gap: var(--space-3); min-height: 52px; border-bottom: 1px solid var(--color-border); }
.list .row:last-of-type { border-bottom: 0; }
.list .row:disabled { opacity: 0.55; }
.row-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: 10px;
  background: var(--color-surface-alt);
  color: var(--color-text);
  flex-shrink: 0;
}
.row-chevron { color: var(--color-text-muted); }
.list .row.danger-row { color: var(--color-danger); }
.danger-row .row-icon { color: var(--color-danger); }
.settings > .card + .card { margin-top: var(--space-4); }
button.danger { background: var(--color-danger); color: var(--color-on-primary); }
button.secondary.quiet { border-color: var(--color-border-strong); color: var(--color-text); }
button.block { width: 100%; }

/* Body metrics */
.body-page .body-main .card-head { margin-bottom: 0; }
.body-page .metric-value { line-height: 1; }
.body-page .stack > .change { margin-top: calc(var(--space-2) * -1); }
.tiles button.tile { gap: var(--space-2); box-shadow: var(--shadow-card); }
.tile-change { color: var(--color-text-muted); font-size: var(--font-size-caption); font-variant-numeric: tabular-nums; }
.body-tip { margin: var(--space-4) 0; text-align: center; }

/* Workout history */
.history > .card + .card { margin-top: var(--space-4); }
.history > button.secondary { width: 100%; margin-top: var(--space-4); }
.history-card .card-head { margin-bottom: var(--space-1); }
.history-stats { margin: 0 0 var(--space-3) calc(36px + var(--space-3)); }
.history-item { padding-top: var(--space-3); border-top: 1px solid var(--color-border); }
.history-item + .history-item { margin-top: var(--space-3); }
.history-item h3 { margin: 0 0 var(--space-2); }
.history-sets { display: flex; flex-direction: column; gap: var(--space-1); }
.history-sets p { color: var(--color-text-muted); font-size: 15px; }

/* Profile */
.stepbar { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); margin-bottom: var(--space-2); }
.stepbar .step { margin: 0; }
.stepbar-track { display: flex; gap: var(--space-1); width: 96px; }
.stepbar-track span { flex: 1; height: 6px; border-radius: var(--radius-pill); background: var(--color-surface-alt); }
.stepbar-track span.on { background: var(--color-primary); }
.profile > h1 { margin-bottom: var(--space-4); }
.chips.split { display: grid; grid-template-columns: repeat(auto-fit, minmax(0, 1fr)); }
.chips.split .chip { justify-content: center; }
.chip { transition: background-color 150ms ease-out, border-color 150ms ease-out; }
.chip.selected { color: var(--color-primary-strong); border-width: 1.5px; }
.chips.column .chip { gap: var(--space-3); min-height: 52px; border-radius: var(--radius-md); }
.chips.column .chip::before {
  content: "";
  width: 18px;
  height: 18px;
  box-sizing: border-box;
  border: 2px solid var(--color-border-strong);
  border-radius: 50%;
  flex-shrink: 0;
}
.chips.column .chip.selected::before { border: 5px solid var(--color-primary); }
.profile .kcal { padding: var(--space-2) 0; }
.profile .kcal-num { line-height: 1; }
.macro { border-top: 3px solid transparent; }
.macro.protein { border-top-color: var(--color-primary); }
.macro.carb { border-top-color: var(--color-accent); }
.macro.fat { border-top-color: var(--color-text-muted); }

/* Workout home */
.workout-home { padding-bottom: calc(${minTouchTarget}px + var(--space-8) + env(safe-area-inset-bottom)); }
.workout-home > .card + .card { margin-top: var(--space-4); }
.workout-home .bottom-bar { flex-direction: column; gap: var(--space-2); }
.workout-home .bottom-bar .error-text { margin: 0; text-align: center; }
.workout-home .start-button { display: inline-flex; align-items: center; justify-content: center; gap: var(--space-1); margin-top: 0; }
.muscle-bars { display: flex; flex-direction: column; gap: var(--space-2); margin-top: var(--space-4); }
.muscle-bars .bar-row { min-height: 28px; }
button.more-button { align-self: flex-start; min-height: ${minTouchTarget}px; padding: 0; font-weight: 700; }
.template-list { padding: 0; }
.template-row { flex-direction: row; align-items: center; gap: var(--space-2); border-bottom: 1px solid var(--color-border); }
.template-row:last-child { border-bottom: 0; }
.template-row.confirming { padding: var(--space-3) 0; }
.template-row.confirming .confirm-row { flex: 1; }
.list .template-row .row { border-bottom: 0; }
.template-row .row-name { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.template-row .row-name .muted { font-size: var(--font-size-caption); }
.template-go { display: inline-flex; align-items: center; gap: 2px; flex-shrink: 0; color: var(--color-primary); font-weight: 700; }
.list .template-row .row.template-start { flex: 1; min-width: 0; flex-wrap: wrap; padding-block: var(--space-3); }
.template-start .row-name { flex: 1 1 9rem; overflow-wrap: anywhere; }
.template-start .template-go { padding: var(--space-2) var(--space-3); min-height: ${minTouchTarget}px; border-radius: var(--radius-pill); background: var(--color-primary); color: var(--color-on-primary); }
.template-row .icon-btn { flex-shrink: 0; }

/* Back link to the parent page */
a.back-link {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  min-height: ${minTouchTarget}px;
  margin: calc(var(--space-3) * -1) 0 0 calc(var(--space-1) * -1);
  color: var(--color-text-muted);
  font-size: var(--font-size-caption);
  font-weight: 700;
  text-decoration: none;
}
a.back-link + h1 { margin-top: 0; }

/* Body metric side tiles */
.tile-head { display: flex; align-items: center; justify-content: space-between; width: 100%; }
.tile-head .icon { color: var(--color-text-muted); }
.tile-empty { display: inline-flex; align-items: center; gap: var(--space-1); color: var(--color-primary); font-weight: 700; }

/* Active workout polish */
.set-row.done .empty { color: var(--color-text-muted); }
.rest-auto { color: var(--color-text-muted); font-size: var(--font-size-caption); text-align: center; }
.discard-zone { display: flex; flex-direction: column; align-items: center; margin-top: var(--space-8); }
.discard-zone .confirm-row { align-self: stretch; }
.discard-zone button.discard-button { min-height: ${minTouchTarget}px; margin: 0; }
.draft-badge { margin-right: var(--space-1); }

/* Coach pages */
main.with-tab-bar { padding-bottom: calc(72px + var(--space-6) + env(safe-area-inset-bottom, 16px)); }
.tab-bar {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  background: var(--color-surface);
  border-top: 1px solid var(--color-border);
  padding-bottom: env(safe-area-inset-bottom, 16px);
}
.tab-bar button {
  min-height: 56px;
  padding: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: var(--color-text-muted);
  font-weight: 400;
}
.tab-bar button[aria-current="page"] { color: var(--color-primary); font-weight: 700; }
.invite-card { align-items: stretch; }
.qr {
  align-self: center;
  box-sizing: border-box;
  width: 160px;
  height: 160px;
  padding: var(--space-2);
  background: #fff;
  border-radius: var(--radius-sm);
}
.invite-link { overflow-wrap: anywhere; user-select: all; }
.student-row { gap: var(--space-3); }
.student-row + .student-row, .list .confirm-row + .student-row, .student-row + .confirm-row {
  border-top: 1px solid var(--color-border);
}
.list .confirm-row { padding: var(--space-3) 0; }
button.text-danger { background: transparent; color: var(--color-danger); padding: 0 var(--space-2); font-weight: 400; }
.switch-row { display: flex; align-items: center; justify-content: space-between; gap: var(--space-4); min-height: ${minTouchTarget}px; }
.switch-row label { flex: 1; min-height: ${minTouchTarget}px; display: flex; align-items: center; }
.switch-row input[type="checkbox"] {
  appearance: none;
  position: relative;
  flex-shrink: 0;
  box-sizing: border-box;
  width: 44px;
  height: 26px;
  margin: 9px 0;
  border: 2px solid var(--color-border-strong);
  border-radius: 13px;
  background: var(--color-surface-alt);
  cursor: pointer;
  transition: background-color 150ms ease-out, border-color 150ms ease-out;
}
.switch-row input[type="checkbox"]::before {
  content: "";
  position: absolute;
  top: 2px;
  left: 2px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--color-text-muted);
  transition: transform 150ms ease-out, background-color 150ms ease-out;
}
.switch-row input[type="checkbox"]:checked { background: var(--color-primary); border-color: var(--color-primary); }
.switch-row input[type="checkbox"]:checked::before { background: var(--color-surface); transform: translateX(18px); }
.switch-row input[type="checkbox"]:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
.switch-row input[type="checkbox"]:disabled { opacity: 0.5; cursor: not-allowed; }
@media (prefers-reduced-motion: reduce) {
  .switch-row input[type="checkbox"], .switch-row input[type="checkbox"]::before { transition: none; }
}
/* Coach availability editors */
.week-rules, .exception-list { list-style: none; margin: 0; padding: 0; }
.week-row { display: grid; grid-template-columns: 3em minmax(0, 1fr); align-items: start; gap: var(--space-3); padding: var(--space-3) 0; }
.week-row + .week-row, .exception-row + .exception-row { border-top: 1px solid var(--color-border); }
.week-name { min-height: ${minTouchTarget}px; display: flex; align-items: center; font-weight: 700; }
.week-segments { min-width: 0; display: flex; flex-direction: column; align-items: stretch; gap: var(--space-2); }
.week-segments .segment { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr) ${minTouchTarget}px; align-items: center; gap: var(--space-2); }
.week-segments .segment select { width: 100%; min-width: 0; }
.segment { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
.segment select {
  min-height: ${minTouchTarget}px;
  width: 92px;
  box-sizing: border-box;
  padding: 0 var(--space-2);
  border: 1px solid var(--color-border-strong);
  border-radius: var(--radius-md);
  background: var(--color-bg);
  color: var(--color-text);
  font-family: inherit;
  font-size: var(--font-size-body);
}
.week-segments button.text-button { align-self: flex-start; min-height: ${minTouchTarget}px; padding: 0 var(--space-2); }
.exception-row { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); min-height: ${minTouchTarget}px; }
.conflicts-card {
  padding: var(--space-4);
  border: 1px solid var(--color-primary);
  border-radius: var(--radius-md);
  background: var(--color-primary-soft);
}
.conflicts-card ul { margin: var(--space-2) 0; padding-left: var(--space-5); }
.conflicts-card p { margin: 0; }
/* Student bookings */
.bookings-page { display: flex; flex-direction: column; gap: var(--space-4); }
.segmented {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--space-1);
  padding: var(--space-1);
  border-radius: var(--radius-pill);
  background: var(--color-surface-alt);
}
.segmented button {
  min-height: ${minTouchTarget - 8}px;
  border: 0;
  border-radius: var(--radius-pill);
  background: transparent;
  color: var(--color-text-muted);
  font-weight: 400;
}
.segmented button[aria-pressed="false"], .segmented button[aria-pressed="false"]:hover, .segmented button[aria-pressed="false"]:active, .segmented button[aria-pressed="false"]:focus {
  background: transparent;
  color: var(--color-text-muted);
}
.segmented button[aria-pressed="true"], .segmented button[aria-pressed="true"]:hover, .segmented button[aria-pressed="true"]:active, .segmented button[aria-pressed="true"]:focus {
  background: var(--color-surface);
  color: var(--color-text);
  font-weight: 700;
}
.status-pill {
  align-self: flex-start;
  margin: 0;
  padding: var(--space-2) var(--space-4);
  border-radius: var(--radius-pill);
  background: var(--color-accent-soft);
  color: var(--color-on-accent-soft);
  font-weight: 700;
}
.changes-card {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  border: 0;
  background: var(--color-primary-soft);
  color: var(--color-text);
}
.changes-card h2 { margin: 0; color: var(--color-primary-strong); font-size: 13px; font-weight: 700; }
.changes-card ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--space-1); }
.changes-card li { overflow-wrap: anywhere; line-height: 1.5; }
.changes-card .change-time { white-space: nowrap; }
.changes-card strong { font-weight: 700; }
.section-label { margin: 0; color: var(--color-text-muted); font-size: var(--font-size-caption); font-weight: 700; }
.lesson-list { list-style: none; margin: 0; padding: 0; }
.lesson-row { position: relative; display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3); min-height: 56px; padding: var(--space-3) var(--space-4); }
.lesson-row + .lesson-row { border-top: 1px solid var(--color-border); }
.lesson-bar { align-self: stretch; flex: 0 0 8px; border-radius: var(--radius-pill); background: var(--color-accent); }
.lesson-text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.lesson-cancel { min-height: ${minTouchTarget}px; }
.lesson-confirm { flex: 1 0 100%; }
.invite-block { border: 1px solid var(--color-primary); border-radius: ${radius.lg}px; background: var(--color-primary-soft); padding: var(--space-3) 0; }
.invite-title { margin: 0; padding: 0 var(--space-4) var(--space-2); font-size: var(--font-size-body); color: var(--color-primary); }
.invite-error { margin: 0; padding: 0 var(--space-4) var(--space-2); }
.invite-row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3); padding: var(--space-3) var(--space-4); }
.invite-row + .invite-row { border-top: 1px solid var(--color-border); }
.invite-actions { display: flex; gap: var(--space-2); }
.invite-actions > button { min-height: ${minTouchTarget}px; }
.history-details { padding: var(--space-2) 0; }
.history-details summary { min-height: ${minTouchTarget}px; display: flex; align-items: center; padding: 0 var(--space-4); font-weight: 700; cursor: pointer; }
.history-row { color: var(--color-text-muted); }
.schedule-page { display: flex; flex-direction: column; gap: var(--space-4); }
main.with-tab-bar:has(.schedule-fab) { padding-bottom: calc(72px + 52px + var(--space-8) + env(safe-area-inset-bottom, 16px)); }
.schedule-day { display: flex; flex-direction: column; gap: var(--space-2); }
.schedule-day h2 { margin: 0; color: var(--color-text-muted); font-size: var(--font-size-caption); font-weight: 700; }
.schedule-list { list-style: none; margin: 0; padding: 0; }
.schedule-item + .schedule-item::before { content: ""; display: block; height: 1px; margin: 0 var(--space-4); background: var(--color-border); }
.schedule-row, .schedule-row:hover, .schedule-row:active, .schedule-row:focus {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  width: 100%;
  min-height: ${minTouchTarget}px;
  padding: var(--space-2) var(--space-4);
  margin: 0;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: var(--color-text);
  font-weight: 400;
  text-align: left;
}
.schedule-time { flex: 0 0 52px; font-weight: 700; }
.schedule-name { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.schedule-badge { flex: none; padding: 2px 10px; border-radius: var(--radius-pill); font-size: 12px; font-weight: 700; }
.schedule-badge.confirmed { background: var(--color-accent-soft); color: var(--color-on-accent-soft); }
.schedule-badge.pending { border: 1px dashed var(--color-primary); background: transparent; color: var(--color-primary-strong); }
.schedule-item .confirm-row { margin: 0 var(--space-4) var(--space-3); }
.schedule-fab {
  position: fixed;
  right: 16px;
  bottom: calc(72px + 16px + env(safe-area-inset-bottom, 16px));
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  min-height: 52px;
  padding: 0 20px;
  border-radius: var(--radius-pill);
  box-shadow: 0 4px 12px rgba(43, 36, 32, 0.18);
}
.schedule-fab svg { width: 18px; height: 18px; }
.slot-day { display: flex; flex-direction: column; gap: var(--space-2); }
.slot-day h2 { margin: 0; font-size: var(--font-size-body); }
.slot-day + .slot-day { margin-top: var(--space-3); }
/* Coach: student list and student detail */
.student-row .muted { flex-shrink: 0; }
button.student-open {
  flex: 1;
  min-width: 0;
  min-height: ${minTouchTarget}px;
  padding: 0;
  border-radius: 0;
  background: transparent;
  color: var(--color-text);
  font-weight: 700;
  text-align: left;
  overflow-wrap: anywhere;
}
.share-badge {
  flex: none;
  padding: 2px 10px;
  border-radius: var(--radius-pill);
  background: var(--color-surface-alt);
  color: var(--color-text-muted);
  font-size: 12px;
  font-weight: 700;
}
.share-badge.shared { background: var(--color-accent-soft); color: var(--color-on-accent-soft); }
.detail-head { display: flex; align-items: center; gap: var(--space-2); margin: 0 0 var(--space-4) calc(var(--space-2) * -1); }
.detail-head h1 { margin: 0; min-width: 0; overflow-wrap: anywhere; }
.detail-back { color: var(--color-text); }
.detail-tabs button { font-weight: 400; }
.detail-tabs button[aria-selected="true"] { background: var(--color-surface); color: var(--color-text); font-weight: 700; }
.last-activity { margin: 0 0 var(--space-4); }
.goal-pill {
  align-self: flex-start;
  padding: var(--space-1) var(--space-3);
  border-radius: var(--radius-pill);
  background: var(--color-accent-soft);
  color: var(--color-on-accent-soft);
  font-weight: 700;
}
.fact-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--space-3); margin: 0; }
.fact-grid > div { min-width: 0; }
.fact-grid .span-2 { grid-column: span 2; }
.fact-grid dt { color: var(--color-text-muted); font-size: var(--font-size-caption); }
.fact-grid dd { margin: var(--space-1) 0 0; font-weight: 700; overflow-wrap: anywhere; }
.target-tiles { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--space-2); }
.stack p.target-tile {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-1);
  margin: 0;
  padding: var(--space-3) var(--space-1);
  border-radius: var(--radius-sm);
  background: var(--color-surface-alt);
  text-align: center;
}
.target-tile strong { font-family: var(--font-display); font-size: var(--font-size-heading); }
.stack > .seg { margin: 0; }
.not-shared { align-items: center; text-align: center; }
.not-shared h2 { margin: 0; }
.not-shared-icon { width: 48px; height: 48px; border-radius: 50%; }
.remove-student { margin-top: var(--space-8); }
.remove-student > .muted { margin: var(--space-2) 0 0; text-align: center; }
button.danger-outline { background: transparent; color: var(--color-danger); border: 1px solid var(--color-danger); }
.date-stepper { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); margin-bottom: var(--space-4); }
.date-stepper .icon-btn { color: var(--color-text); }
.date-stepper-label { font-weight: 700; }
.day-kcal { margin: 0; }
.coach-meal-head { display: flex; align-items: baseline; justify-content: space-between; gap: var(--space-3); }
.coach-meal-head h2 { margin: 0; }
.coach-meal-photo { display: block; }
.coach-meal-photo .meal-photo { margin-bottom: 0; }
.coach-meal-items { display: flex; flex-direction: column; gap: var(--space-1); margin: 0; padding: 0; list-style: none; }
/* Coach programs (PR 16.3) */
.detail-tabs button { display: inline-flex; align-items: center; justify-content: center; gap: var(--space-1); }
.not-shared > button.secondary { align-self: center; }
.program-notice {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin: 0 0 var(--space-4);
  padding: var(--space-3) var(--space-4);
  border-radius: var(--radius-md);
  background: var(--color-accent-soft);
  color: var(--color-on-accent-soft);
  font-size: var(--font-size-caption);
  font-weight: 700;
}
.program-count.full { background: var(--color-primary-soft); color: var(--color-primary-strong); font-weight: 700; }
.program-list { display: flex; flex-direction: column; margin-bottom: var(--space-4); }
.program-row { display: flex; align-items: center; gap: var(--space-2); min-height: 64px; border-bottom: 1px solid var(--color-border); }
.program-row:last-child { border-bottom: 0; }
.program-row.confirming { padding: var(--space-3) 0; }
.program-row.confirming .confirm-row { flex: 1; }
.program-row .row-name { display: flex; flex-direction: column; gap: 2px; min-width: 0; overflow-wrap: anywhere; }
.program-row button.text-button { padding: 0 var(--space-3); font-weight: 700; }
.student-programs > .error-text { margin: 0 0 var(--space-3); }
button.program-add, button.program-add-exercise { display: inline-flex; align-items: center; justify-content: center; gap: var(--space-2); }
.student-programs > p { margin: var(--space-3) 0 0; }
.program-limit-hint { color: var(--color-text); font-size: var(--font-size-caption); font-weight: 700; }
.program-editor, .program-picker { padding-bottom: calc(${minTouchTarget}px * 3 + var(--space-8) + env(safe-area-inset-bottom)); }
.program-editor-title { display: flex; flex-direction: column; min-width: 0; }
.program-editor-title h1 { margin: 0; min-width: 0; overflow-wrap: anywhere; }
.program-name-foot { display: flex; align-items: flex-start; gap: var(--space-2); font-weight: 400; }
.program-name-count { margin-left: auto; }
.field-error { display: inline-flex; align-items: center; gap: var(--space-1); font-weight: 700; }
.field input[aria-invalid="true"] { border: 2px solid var(--color-danger); }
.program-items-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: var(--space-2); }
.program-items-head h2 { margin: 0; }
.program-item-list { margin: 0 0 var(--space-4); padding: 0; list-style: none; }
.program-item { display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-3) 0; border-bottom: 1px solid var(--color-border); }
.program-item:last-child { border-bottom: 0; }
.program-item-head { display: flex; align-items: center; gap: var(--space-2); }
.program-item-head strong { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.program-item-no { width: 20px; color: var(--color-text-muted); font-size: var(--font-size-caption); font-variant-numeric: tabular-nums; }
.program-item-fields { display: flex; align-items: flex-start; gap: var(--space-3); padding-left: 28px; }
.program-number { flex: 1; min-width: 0; gap: var(--space-1); font-size: var(--font-size-caption); font-weight: 400; color: var(--color-text-muted); }
.program-number input { text-align: center; color: var(--color-text); }
.program-item-fields > button { margin-top: calc(var(--font-size-caption) * 1.5 + var(--space-1)); flex-shrink: 0; padding: 0 var(--space-3); font-weight: 700; }
.bottom-bar.program-editor-bar, .bottom-bar.program-picker-bar { z-index: 3; flex-direction: column; gap: var(--space-2); }
.program-editor-bar .error-text { margin: 0; }
.program-editor-actions { display: flex; gap: var(--space-3); }
.program-editor-actions > button:first-child { flex: 1; }
.program-editor-actions > button:last-child { flex: 2; }
.program-editor-bar .confirm-actions > button.secondary { color: var(--color-text); border-color: var(--color-border-strong); }
.program-picker-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: var(--space-3); }
.program-picker-head h1 { margin: 0; }
.program-search { display: flex; align-items: center; gap: var(--space-2); min-height: ${minTouchTarget}px; padding: 0 var(--space-4); border: 1px solid var(--color-border-strong); border-radius: var(--radius-md); background: var(--color-surface); color: var(--color-text-muted); }
.program-search input { flex: 1; min-width: 0; min-height: ${minTouchTarget - 2}px; border: 0; background: transparent; color: var(--color-text); font: inherit; outline: none; }
.program-search:focus-within { outline: 2px solid var(--color-primary); outline-offset: 2px; }
.program-muscles { margin: var(--space-3) 0 var(--space-4); }
.program-picker-list { margin: 0; padding: var(--space-1) var(--space-5); list-style: none; }
.program-picker-list li + li { border-top: 1px solid var(--color-border); }
button.program-pick-row { display: flex; align-items: center; gap: var(--space-3); width: 100%; min-height: 60px; padding: 0; border: 0; border-radius: 0; background: transparent; color: var(--color-text); text-align: left; font-weight: 400; }
.program-pick-row .row-name { display: flex; flex-direction: column; gap: 2px; }
button.program-pick-row:disabled { opacity: 1; cursor: default; color: var(--color-text-muted); }
button.program-pick-row:disabled .pick-tag { opacity: 0.5; }
.pick-tag { display: inline-flex; align-items: center; gap: var(--space-1); flex-shrink: 0; padding: var(--space-1) var(--space-2); border: 1px solid var(--color-border-strong); border-radius: var(--radius-pill); color: var(--color-primary); font-size: var(--font-size-caption); font-weight: 700; }
.pick-tag.picked { border-color: transparent; background: var(--color-accent-soft); color: var(--color-on-accent-soft); }
.program-picker-empty { margin: 0; }
.assigned-tag { display: inline-flex; align-items: center; gap: var(--space-1); padding: 2px var(--space-2); border-radius: var(--radius-pill); background: var(--color-accent-soft); color: var(--color-on-accent-soft); font-size: var(--font-size-caption); font-weight: 700; }
.template-meta { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-1) var(--space-2); }
.list .template-row .row.template-start:has(.template-meta) { padding: var(--space-3) 0; }
/* Comments (PR 16.4) */
.comment-dot { flex: none; width: 8px; height: 8px; border-radius: 50%; background: var(--color-primary); }
.student-who { display: flex; flex: 1; flex-direction: column; min-width: 0; }
.student-who button.student-open { flex: none; }
.comment-new-line { display: inline-flex; align-items: center; gap: var(--space-1); margin-top: calc(var(--space-2) * -1); padding-bottom: var(--space-2); color: var(--color-primary); font-size: var(--font-size-caption); font-weight: 700; }
button.comment-toggle { display: inline-flex; align-items: center; align-self: flex-start; gap: var(--space-2); margin-left: calc(var(--space-3) * -1); padding: 0 var(--space-3); background: transparent; color: var(--color-primary); }
.history-card .record-comments { margin-top: var(--space-3); }
.record-comments-panel { margin-top: var(--space-2); padding-top: var(--space-4); border-top: 1px solid var(--color-border); }
.comment-thread { display: flex; flex-direction: column; gap: var(--space-4); }
.comment-log { display: flex; flex-direction: column; gap: var(--space-3); }
.comment-log p { margin: 0; }
button.comment-earlier { align-self: center; padding: 0 var(--space-3); font-size: var(--font-size-caption); }
.comment-day { display: flex; justify-content: center; }
.comment-day span { padding: 2px var(--space-3); border-radius: var(--radius-pill); background: var(--color-surface-alt); color: var(--color-text-muted); font-size: var(--font-size-caption); }
.comment-new-divider { display: flex; align-items: center; gap: var(--space-2); color: var(--color-primary); font-size: var(--font-size-caption); font-weight: 700; }
.comment-new-divider::before, .comment-new-divider::after { content: ""; flex: 1; height: 1px; background: var(--color-primary); }
.comment { display: flex; flex-direction: column; align-items: flex-start; max-width: 85%; }
.comment.mine { align-self: flex-end; align-items: flex-end; }
.comment.pending { opacity: 0.6; }
.comment .comment-meta { display: flex; gap: var(--space-2); margin-bottom: var(--space-1); color: var(--color-text-muted); font-size: var(--font-size-caption); }
.comment-who { color: var(--color-text); font-weight: 700; }
.comment-bubble { padding: var(--space-2) var(--space-3); border-radius: var(--radius-md); background: var(--color-surface-alt); line-height: 1.6; white-space: pre-wrap; overflow-wrap: anywhere; }
.comment.mine .comment-bubble { background: var(--color-primary-soft); }
button.comment-delete { margin-top: var(--space-2); padding: 0 var(--space-3); font-size: var(--font-size-caption); }
.comment .confirm-row { margin-top: var(--space-2); }
.comment-empty .muted { margin: 0; }
.comment-toast { align-self: center; margin: 0; padding: var(--space-1) var(--space-4); border-radius: var(--radius-pill); background: var(--color-surface-alt); color: var(--color-text-muted); font-size: var(--font-size-caption); animation: comment-toast-in 150ms ease-out; }
/* Kept in the page while empty so the live region is ready to announce. */
.comment-toast:empty { padding: 0; animation: none; }
@keyframes comment-toast-in { from { opacity: 0; } to { opacity: 1; } }
@media (prefers-reduced-motion: reduce) { .comment-toast { animation: none; } }
.comment-empty-notes { display: flex; align-items: center; gap: var(--space-3); color: var(--color-text-muted); line-height: 1.7; }
.comment-composer { display: flex; flex-direction: column; gap: var(--space-2); }
.comment-composer label { font-weight: 700; }
.comment-composer p { margin: 0; }
.comment-field-row { display: flex; align-items: flex-end; gap: var(--space-2); }
.comment-field-row textarea { flex: 1; box-sizing: border-box; min-width: 0; min-height: ${minTouchTarget}px; padding: var(--space-2) var(--space-3); border: 1px solid var(--color-border-strong); border-radius: var(--radius-md); background: var(--color-bg); color: var(--color-text); font: inherit; line-height: 1.6; resize: none; }
.comment-field-row textarea[aria-invalid="true"] { border: 2px solid var(--color-danger); }
.comment-field-row > button { flex: none; padding: 0 var(--space-4); }
.comment-count { color: var(--color-text-muted); font-size: var(--font-size-caption); text-align: right; }
.comment-count.over { color: var(--color-danger); font-weight: 700; }
.comment-error { display: flex; align-items: flex-start; gap: var(--space-1); }
.comment-error .icon { flex-shrink: 0; margin-top: 3px; }
.comment-closed { display: flex; align-items: flex-start; gap: var(--space-2); padding: var(--space-3); border-radius: var(--radius-md); background: var(--color-surface-alt); color: var(--color-text-muted); }
.comment-closed .icon { flex-shrink: 0; margin-top: 3px; }
/* The coach's notes tab: the composer covers the tab bar, the page keeps room for it. */
.bottom-bar.comment-bar { z-index: 3; flex-direction: column; gap: var(--space-2); }
/* Scrolling on open stops above the pinned composer, not under it. */
.composer-bottom .comment-new-divider, .composer-bottom .comment-end { scroll-margin-bottom: calc(${minTouchTarget}px * 2 + var(--space-8) + env(safe-area-inset-bottom)); }
main.with-tab-bar:has([role="tabpanel"]:not([hidden]) .comment-bar) { padding-bottom: calc(${minTouchTarget}px * 2 + var(--space-8) + env(safe-area-inset-bottom)); }
.comment-closed p { margin: 0; line-height: 1.6; }
.comment-closed a { display: inline-flex; align-items: center; min-height: ${minTouchTarget}px; color: var(--color-primary); font-weight: 700; }
/* Student side: the bookings entry, the 「教練留言」 page, meals. */
.comment-count-badge { display: inline-flex; flex: none; align-items: center; justify-content: center; min-width: 22px; height: 22px; padding: 0 var(--space-1); box-sizing: border-box; border-radius: var(--radius-pill); background: var(--color-primary); color: var(--color-on-primary); font-size: var(--font-size-caption); font-weight: 700; }
.comments-entry { margin-bottom: var(--space-4); padding-top: 0; padding-bottom: 0; }
.coach-comments .section-label { margin: var(--space-6) 0 var(--space-2); }
.coach-comments h1 + .section-label { margin-top: 0; }
.comment-rows > .muted { margin: var(--space-2) 0; }
.comment-row + .comment-row { border-top: 1px solid var(--color-border); }
.list .comment-row .row { border-bottom: 0; }
.comment-row-name { display: flex; flex-direction: column; gap: 2px; }
.comment-row-name .muted { font-size: var(--font-size-caption); }
.comment-row-panel { padding: var(--space-2) 0 var(--space-4); }
.comment-new-tag { display: inline-flex; align-items: center; gap: 2px; color: var(--color-primary); font-size: var(--font-size-caption); font-weight: 700; }
.meal-comments { margin-top: var(--space-4); }
.meal-comments h2 { margin: 0 0 var(--space-4); }
`;
}
