import { describe, expect, it } from "vitest";
import { themeCss } from "./theme";

/** Returns the declarations of the first rule whose selector is exactly `selector`. */
function rule(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = css.match(new RegExp(`(?:^|\\n)${escaped} \\{([^}]*)\\}`));
  if (!match) throw new Error(`rule not found: ${selector}`);
  return match[1]!;
}

describe("themeCss control borders", () => {
  const css = themeCss();
  it("uses the shared numeral face and touch targets", () => {
    for (const name of [
      ".finish-value",
      ".stat-value",
      ".metric-value",
      ".ring-value",
    ])
      expect(rule(css, name)).toContain("var(--font-numeric)");
    for (const name of ["button.discard-button", ".meal-types button"])
      expect(rule(css, name)).toContain("min-height: 44px");
  });

  it("outlines bar tracks with the 3:1 border so the empty part is visible", () => {
    expect(rule(css, ".bar-track")).toContain(
      "inset 0 0 0 1px var(--color-border-strong)",
    );
  });

  it("uses the strong border for the add-set and pill-link buttons", () => {
    expect(rule(css, "button.add-set")).toContain(
      "dashed var(--color-border-strong)",
    );
    expect(rule(css, ".card-links a.pill-link")).toContain(
      "solid var(--color-border-strong)",
    );
  });
});

describe("themeCss comment threads", () => {
  it("keeps the open-scroll target above the pinned composer", () => {
    const decl = rule(
      themeCss(),
      ".composer-bottom .comment-new-divider, .composer-bottom .comment-end",
    );
    expect(decl).toContain("scroll-margin-bottom");
    expect(decl).toContain("env(safe-area-inset-bottom)");
  });
});
