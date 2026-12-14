import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TrendChart } from "./TrendChart";

describe("TrendChart", () => {
  it("single point renders one dot and no line error", () => {
    const pts = [{ date: "2026-10-19", value: 72.4 }];
    const { container } = render(
      <TrendChart
        points={pts}
        average={pts}
        label="體重"
        unit="kg"
        days={30}
      />,
    );
    expect(container.querySelectorAll("circle")).toHaveLength(1);
    expect(container.querySelector("polyline")).toBeNull();
    const cy = container.querySelector("circle")?.getAttribute("cy");
    expect(cy).toBe("80");
  });

  it("aria-label summarizes first and last value", () => {
    const pts = [
      { date: "2026-10-01", value: 73.6 },
      { date: "2026-10-10", value: 73 },
      { date: "2026-10-19", value: 72.4 },
    ];
    const { container } = render(
      <TrendChart
        points={pts}
        average={pts}
        label="體重"
        unit="kg"
        days={30}
      />,
    );
    expect(
      screen.getByRole("img", { name: "體重 30 天趨勢：從 73.6 到 72.4 kg" }),
    ).toBeInTheDocument();
    expect(container.querySelectorAll("circle")).toHaveLength(3);
    for (const dot of container.querySelectorAll("circle"))
      expect(dot).toHaveAttribute("fill", "var(--color-chart-daily)");
    expect(container.querySelector("polyline")).toHaveAttribute(
      "stroke",
      "var(--color-primary)",
    );
  });

  it("labels the highest and lowest daily values when asked", () => {
    const pts = [
      { date: "2026-10-01", value: 73.6 },
      { date: "2026-10-10", value: 74.1 },
      { date: "2026-10-19", value: 72.4 },
    ];
    const { container } = render(
      <TrendChart
        points={pts}
        average={pts}
        label="體重"
        unit="kg"
        markExtremes
      />,
    );
    const labels = [...container.querySelectorAll("text")].map(
      (t) => t.textContent,
    );
    expect(labels).toEqual(["最高 74.1", "最低 72.4"]);
  });

  it("draws no labels by default or for a flat series", () => {
    const pts = [
      { date: "2026-10-01", value: 72 },
      { date: "2026-10-10", value: 72 },
    ];
    const { container } = render(
      <TrendChart
        points={pts}
        average={pts}
        label="體重"
        unit="kg"
        markExtremes
      />,
    );
    expect(container.querySelectorAll("text")).toHaveLength(0);
  });
});
