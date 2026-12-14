import { fireEvent, screen, render, waitFor } from "@testing-library/react";
import { it, expect, vi } from "vitest";
import { BENCH, fakeApi } from "./workout/testHelpers";
import { Records } from "./Records";
const date = "2026-10-10";
function open() {
  const calls = fakeApi(({ path, method }) => {
    if (path === "/exercises") return [BENCH];
    if (path.startsWith("/workouts/history"))
      return method === "POST"
        ? { id: "done" }
        : { entries: [], comments: {}, nextBefore: null };
    if (path.startsWith("/body-metrics"))
      return { points: [{ weightKg: 70, date }] };
    if (path.startsWith("/meals"))
      return { date, meals: [], consumed: { kcal: 0 }, comments: {} };
    throw Error(path);
  });
  render(<Records initialDate={date} today="2026-10-12" onFatal={vi.fn()} />);
  return calls;
}
it("updates only changed values on the selected day", async () => {
  const calls = open();
  fireEvent.change(await screen.findByLabelText("腰圍（cm）"), {
    target: { value: "85" },
  });
  fireEvent.click(screen.getByText("儲存身體數據"));
  await screen.findByText(/已儲存 2026/);
  expect(calls.find((c) => c.method === "PUT")).toEqual({
    method: "PUT",
    path: "/body-metrics/" + date,
    body: { waistCm: 85 },
  });
  expect(
    calls.every((c) => !c.path.includes("active") && !c.path.includes("week")),
  ).toBe(true);
});
it("duplicates a set and posts a finished session to history", async () => {
  const calls = open();
  fireEvent.click(await screen.findByText("補登訓練"));
  await screen.findByText(BENCH.nameZh);
  for (const [label, value] of [
    ["開始時間（台北）", "17:00"],
    ["訓練時間（分鐘）", "45"],
    ["動作", BENCH.id],
    ["重量（kg）", "60"],
    ["次數", "8"],
  ] as const)
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  fireEvent.click(screen.getByText("複製上一筆"));
  fireEvent.click(screen.getByText("儲存訓練"));
  await waitFor(() => expect(screen.getByText("訓練已補登")).toBeVisible());
  const entry = {
    exerciseId: BENCH.id,
    kind: "strength",
    weightKg: 60,
    reps: 8,
  };
  expect(calls.filter((c) => c.method === "POST")).toEqual([
    {
      path: "/workouts/history",
      method: "POST",
      body: {
        date,
        startTime: "17:00",
        durationMin: 45,
        entries: [entry, entry],
      },
    },
  ]);
});
