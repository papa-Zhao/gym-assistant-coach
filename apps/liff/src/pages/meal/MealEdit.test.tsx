import type { MealItem } from "@gac/shared";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { fakeApi, type Call } from "../workout/testHelpers";
import { MealEdit } from "./MealEdit";
import { RICE, meal } from "./testData";

const today = "2026-10-22";

const RICE_ITEM = meal().items[0] as MealItem;

const EMPTY_THREAD = { comments: [], canReply: true };

/** `fakeApi` with an empty comment thread for confirmed meals. */
function mealApi(handler: (call: Call) => unknown): Call[] {
  return fakeApi((c) =>
    c.path.startsWith("/comments/") ? EMPTY_THREAD : handler(c),
  );
}

function item(over: Partial<MealItem>): MealItem {
  return { ...RICE_ITEM, ...over };
}

const EGG = item({
  foodId: null,
  name: "滷蛋",
  grams: null,
  quantity: 1,
  unit: "顆",
  kcal: 75,
  proteinG: 7,
  carbG: 0.5,
  fatG: 5,
  aiConfidence: 0.6,
});

function search(text: string) {
  fireEvent.change(screen.getByLabelText("新增或換成其他食物"), {
    target: { value: text },
  });
}

function type(label: string | RegExp, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

const saveButton = () => screen.getByRole("button", { name: "儲存並確認" });

async function savedItems(calls: Call[], onDone: () => void) {
  fireEvent.click(saveButton());
  await waitFor(() => expect(onDone).toHaveBeenCalled());
  const sent = calls.find((c) => c.method === "PUT" || c.method === "POST");
  return (sent?.body as { items: unknown[] }).items;
}

describe("MealEdit", () => {
  it("adds a food at 100 g and posts the new meal", async () => {
    const calls = mealApi((c: Call) =>
      c.path.startsWith("/foods") ? { foods: [RICE] } : meal(),
    );
    const onDone = vi.fn();
    render(
      <MealEdit type="lunch" today={today} onFatal={vi.fn()} onDone={onDone} />,
    );
    expect(screen.getByRole("heading", { name: "記錄一餐" })).toBeVisible();
    search("白飯");
    fireEvent.click(await screen.findByRole("button", { name: /每 100 g/ }));
    expect(screen.getByText(/合計/)).toHaveTextContent("合計 130 kcal");
    expect(
      screen.getByText("每 100 g 130 kcal · 蛋白質 2.7 g"),
    ).toBeInTheDocument();
    fireEvent.click(saveButton());
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    const post = calls.find((c) => c.method === "POST");
    expect(post?.path).toBe("/meals");
    expect(post?.body).toEqual({
      eatenOn: today,
      mealType: "lunch",
      items: [
        {
          foodId: "f-rice",
          name: "白飯",
          quantity: 100,
          unit: "g",
          kcal: 130,
          proteinG: 2.7,
          carbG: 28.2,
          fatG: 0.3,
        },
      ],
    });
  });

  it("explains a draft meal and marks AI-estimated items only", async () => {
    mealApi(() =>
      meal({
        status: "draft",
        source: "text",
        items: [
          item({ foodId: null, name: "雞腿便當", aiConfidence: 0.6 }),
          item({ id: "i2" }),
        ],
      }),
    );
    render(<MealEdit id="m1" today={today} onFatal={vi.fn()} />);
    expect(
      await screen.findByText("AI 估計的草稿，按「儲存並確認」就會記錄"),
    ).toBeVisible();
    expect(screen.queryByLabelText("雞腿便當 份數")).toBeNull();
    expect(screen.getAllByText("AI 估計")).toHaveLength(1);
  });

  it("shows no draft note or AI tag for a confirmed TFDA meal", async () => {
    mealApi(() => meal());
    render(<MealEdit id="m1" today={today} onFatal={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /展開 白飯/ }));
    await screen.findByLabelText("白飯 份數");
    expect(screen.queryByText(/AI 估計/)).toBeNull();
  });

  it("renames an item and edits per-unit kcal", async () => {
    const calls = mealApi(() => meal({ items: [EGG] }));
    const onDone = vi.fn();
    render(
      <MealEdit id="m1" today={today} onFatal={vi.fn()} onDone={onDone} />,
    );
    fireEvent.click(await screen.findByRole("button", { name: /展開 滷蛋/ }));
    const name = await screen.findByLabelText("滷蛋 名稱");
    expect(name).toHaveValue("滷蛋");
    expect(screen.getByText("AI 估計")).toBeInTheDocument();
    fireEvent.change(name, { target: { value: "茶葉蛋" } });
    expect(screen.queryByText("AI 估計")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "修改 茶葉蛋 營養" }));
    type("茶葉蛋 每顆 熱量", "70");
    type("茶葉蛋 份數", "2");
    expect(screen.getByText(/小計/)).toHaveTextContent("小計 140 kcal");
    const [sent] = await savedItems(calls, onDone);
    expect(sent).toMatchObject({
      id: "i1",
      name: "茶葉蛋",
      quantity: 2,
      unit: "顆",
      kcal: 140,
      proteinG: 14,
    });
    expect(sent).not.toHaveProperty("foodId");
  });

  it("shows per-unit kcal for half portions", async () => {
    mealApi(() =>
      meal({
        items: [item({ name: "滷肉飯", quantity: 0.5, unit: "碗", kcal: 140 })],
      }),
    );
    render(<MealEdit id="m1" today={today} onFatal={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /展開 滷肉飯/ }));
    expect(await screen.findByText(/每碗 280 kcal/)).toBeInTheDocument();
    expect(screen.getByText(/小計/)).toHaveTextContent("小計 140 kcal");
  });

  it("round-trips a legacy gram item unchanged", async () => {
    const legacy = item({
      name: "雞胸肉",
      grams: 150,
      quantity: 150,
      unit: "g",
      kcal: 248,
      proteinG: 46.5,
      carbG: 0,
      fatG: 5.4,
    });
    const calls = mealApi(() => meal({ items: [legacy] }));
    const onDone = vi.fn();
    render(
      <MealEdit id="m1" today={today} onFatal={vi.fn()} onDone={onDone} />,
    );
    fireEvent.click(await screen.findByRole("button", { name: /展開 雞胸肉/ }));
    await screen.findByLabelText("雞胸肉 份數");
    expect(screen.getByText(/合計/)).toHaveTextContent("合計 248 kcal");
    expect(await savedItems(calls, onDone)).toEqual([
      {
        id: "i1",
        name: "雞胸肉",
        quantity: 150,
        unit: "g",
        kcal: 248,
        proteinG: 46.5,
        carbG: 0,
        fatG: 5.4,
      },
    ]);
  });

  it("scales the original totals when only the quantity changes", async () => {
    const legacy = item({
      name: "雞胸肉",
      quantity: 150,
      unit: "g",
      kcal: 247,
      proteinG: 46.5,
      carbG: 0,
      fatG: 5.4,
    });
    const calls = mealApi(() => meal({ items: [legacy] }));
    const onDone = vi.fn();
    render(
      <MealEdit id="m1" today={today} onFatal={vi.fn()} onDone={onDone} />,
    );
    fireEvent.click(await screen.findByRole("button", { name: /展開 雞胸肉/ }));
    await screen.findByLabelText("雞胸肉 份數");
    type("雞胸肉 份數", "300");
    expect(await savedItems(calls, onDone)).toEqual([
      expect.objectContaining({ quantity: 300, kcal: 494, proteinG: 93 }),
    ]);
  });

  it("disables save while a field is empty", async () => {
    mealApi(() => meal());
    render(<MealEdit id="m1" today={today} onFatal={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /展開 白飯/ }));
    await screen.findByLabelText("白飯 份數");
    type("白飯 份數", "");
    expect(saveButton()).toBeDisabled();
    expect(
      screen.getByText("份數要在 0.25–2000 之間，最多小數 2 位"),
    ).toBeInTheDocument();
    expect(screen.getByText(/合計/)).toHaveTextContent("合計 0 kcal");
    expect(document.body.textContent).not.toContain("NaN");
  });

  it.each(["0", "2001", "1.255"])(
    "disables save for quantity %s",
    async (value) => {
      mealApi(() => meal());
      render(<MealEdit id="m1" today={today} onFatal={vi.fn()} />);
      fireEvent.click(await screen.findByRole("button", { name: /展開 白飯/ }));
      await screen.findByLabelText("白飯 份數");
      type("白飯 份數", value);
      expect(
        screen.getByText("份數要在 0.25–2000 之間，最多小數 2 位"),
      ).toBeInTheDocument();
      expect(saveButton()).toBeDisabled();
    },
  );

  it("rejects a fractional kcal and an empty name", async () => {
    mealApi(() => meal({ items: [EGG] }));
    render(<MealEdit id="m1" today={today} onFatal={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /展開 滷蛋/ }));
    await screen.findByLabelText("滷蛋 名稱");
    fireEvent.click(screen.getByRole("button", { name: "修改 滷蛋 營養" }));
    type("滷蛋 每顆 熱量", "70.5");
    expect(screen.getByText("熱量要是 0–20000 的整數")).toBeInTheDocument();
    expect(saveButton()).toBeDisabled();
    type("滷蛋 每顆 熱量", "70");
    type("滷蛋 名稱", "  ");
    expect(screen.getByText("請輸入名稱")).toBeInTheDocument();
    expect(saveButton()).toBeDisabled();
  });

  it("keeps the AI tag on a quantity change and drops it on a unit change", async () => {
    const calls = mealApi(() => meal({ items: [EGG] }));
    const onDone = vi.fn();
    render(
      <MealEdit id="m1" today={today} onFatal={vi.fn()} onDone={onDone} />,
    );
    fireEvent.click(await screen.findByRole("button", { name: /展開 滷蛋/ }));
    await screen.findByLabelText("滷蛋 份數");
    type("滷蛋 份數", "3");
    expect(screen.getByText("AI 估計")).toBeInTheDocument();
    type("滷蛋 單位", "個");
    expect(screen.queryByText("AI 估計")).toBeNull();
    expect(screen.getByText(/每個 75 kcal/)).toBeInTheDocument();
    expect(await savedItems(calls, onDone)).toEqual([
      expect.objectContaining({ quantity: 3, unit: "個", kcal: 225 }),
    ]);
  });

  it("adds a manual item", async () => {
    const calls = mealApi(() => meal());
    const onDone = vi.fn();
    render(
      <MealEdit type="lunch" today={today} onFatal={vi.fn()} onDone={onDone} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "找不到？自己輸入" }));
    const name = screen.getByLabelText("新品項 名稱");
    expect(name).toHaveValue("");
    expect(name).toHaveFocus();
    expect(screen.getByText("請輸入名稱")).toBeInTheDocument();
    expect(saveButton()).toBeDisabled();
    fireEvent.change(name, { target: { value: "媽媽煮的湯" } });
    fireEvent.click(
      screen.getByRole("button", { name: "修改 媽媽煮的湯 營養" }),
    );
    type("媽媽煮的湯 每份 熱量", "120");
    expect(await savedItems(calls, onDone)).toEqual([
      {
        name: "媽媽煮的湯",
        quantity: 1,
        unit: "份",
        kcal: 120,
        proteinG: 0,
        carbG: 0,
        fatG: 0,
      },
    ]);
  });

  it("steps g items by 10 and others by 0.5", async () => {
    mealApi(() =>
      meal({
        items: [RICE_ITEM, { ...EGG, id: "i2", quantity: 2, kcal: 150 }],
      }),
    );
    render(<MealEdit id="m1" today={today} onFatal={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /展開 白飯/ }));
    const rice = await screen.findByLabelText("白飯 份數");
    fireEvent.click(screen.getByRole("button", { name: "白飯 增加 10 g" }));
    expect(rice).toHaveValue("190");
    fireEvent.change(rice, { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: "白飯 減少 10 g" }));
    expect(rice).toHaveValue("0.25");
    expect(screen.getByLabelText("白飯 減少 10 g")).toBeDisabled();
    fireEvent.click(screen.getByLabelText("白飯 設為 100 g"));
    expect(rice).toHaveValue("100");
    fireEvent.click(await screen.findByRole("button", { name: /展開 滷蛋/ }));
    const egg = screen.getByLabelText("滷蛋 份數");
    fireEvent.click(screen.getByRole("button", { name: "滷蛋 增加 0.5 顆" }));
    expect(egg).toHaveValue("2.5");
    fireEvent.click(screen.getByRole("button", { name: "滷蛋 減少 0.5 顆" }));
    fireEvent.click(screen.getByRole("button", { name: "滷蛋 減少 0.5 顆" }));
    expect(egg).toHaveValue("1.5");
  });

  it("shows the generic save error when the API rejects an item", async () => {
    mealApi((c) =>
      c.method === "PUT"
        ? new Response(JSON.stringify({ error: "invalid_item" }), {
            status: 400,
          })
        : meal(),
    );
    render(<MealEdit id="m1" today={today} onFatal={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /展開 白飯/ }));
    await screen.findByLabelText("白飯 份數");
    fireEvent.click(saveButton());
    expect(
      await screen.findByText("儲存失敗，請稍後再試。"),
    ).toBeInTheDocument();
  });

  it("deletes the meal only after an in-page confirmation", async () => {
    const calls = mealApi((c) => (c.method === "DELETE" ? undefined : meal()));
    const onDone = vi.fn();
    render(
      <MealEdit id="m1" today={today} onFatal={vi.fn()} onDone={onDone} />,
    );
    fireEvent.click(await screen.findByText("更多"));
    fireEvent.click(await screen.findByRole("button", { name: "刪除這一餐" }));
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "確定刪除" }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(calls.find((c) => c.method === "DELETE")?.path).toBe("/meals/m1");
  });

  it("removes an item with its trash button", async () => {
    mealApi(() => meal());
    render(<MealEdit id="m1" today={today} onFatal={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /展開 白飯/ }));
    fireEvent.click(await screen.findByRole("button", { name: "刪除 白飯" }));
    expect(screen.queryByLabelText("白飯 份數")).toBeNull();
    expect(saveButton()).toBeDisabled();
  });

  it("shows not-found with a link back on 404", async () => {
    mealApi(() => new Response("{}", { status: 404 }));
    render(<MealEdit id="gone" today={today} onFatal={vi.fn()} />);
    expect(await screen.findByText("找不到這一餐")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "回到我的紀錄" })).toHaveAttribute(
      "href",
      "/records",
    );
  });

  it("shows the meal photo when the API returns a url", async () => {
    mealApi(() => ({ ...meal(), photoUrl: "https://photos.test/m1.jpg" }));
    render(<MealEdit id="m1" today={today} onFatal={vi.fn()} />);
    const img = await screen.findByAltText("這一餐的照片");
    expect(img).toHaveAttribute("src", "https://photos.test/m1.jpg");
  });

  it("shows no photo when photoUrl is null", async () => {
    mealApi(() => ({ ...meal(), photoUrl: null }));
    render(<MealEdit id="m1" today={today} onFatal={vi.fn()} />);
    await screen.findByRole("heading", { name: "修改這一餐" });
    expect(screen.queryByAltText("這一餐的照片")).toBeNull();
  });

  it("hides the photo quietly when it fails to load", async () => {
    mealApi(() => ({ ...meal(), photoUrl: "https://photos.test/old.jpg" }));
    render(<MealEdit id="m1" today={today} onFatal={vi.fn()} />);
    fireEvent.error(await screen.findByAltText("這一餐的照片"));
    expect(screen.queryByAltText("這一餐的照片")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  describe("comments", () => {
    it("shows the thread under a confirmed meal", async () => {
      const calls = fakeApi((c) =>
        c.path.startsWith("/comments/")
          ? {
              comments: [
                {
                  id: "c1",
                  author: "coach",
                  coachName: "王教練",
                  body: "炸物下次換成滷的會更好。",
                  createdAt: "2026-10-22T04:30:00.000Z",
                  mine: false,
                },
              ],
              canReply: true,
            }
          : meal(),
      );
      render(<MealEdit id="m1" today={today} onFatal={vi.fn()} />);
      expect(
        await screen.findByRole("heading", { name: "留言" }),
      ).toBeInTheDocument();
      const log = await screen.findByRole("log", { name: "這一餐的留言" });
      expect(log).toHaveTextContent("炸物下次換成滷的會更好。");
      expect(screen.getByLabelText("回覆這一餐")).toBeInTheDocument();
      expect(calls.map((c) => c.path)).toContain("/comments/meals/m1");
    });

    it("shows the student empty text", async () => {
      mealApi(() => meal());
      render(<MealEdit id="m1" today={today} onFatal={vi.fn()} />);
      expect(await screen.findByText("教練還沒有留言。")).toBeInTheDocument();
    });

    it("has no comments on a draft", async () => {
      const calls = mealApi(() => meal({ status: "draft", source: "text" }));
      render(<MealEdit id="m1" today={today} onFatal={vi.fn()} />);
      await screen.findByText("AI 估計的草稿，按「儲存並確認」就會記錄");
      expect(screen.queryByRole("heading", { name: "留言" })).toBeNull();
      expect(calls.some((c) => c.path.startsWith("/comments/"))).toBe(false);
    });

    it("has no comments on a new meal", async () => {
      const calls = mealApi(() => meal());
      render(<MealEdit type="lunch" today={today} onFatal={vi.fn()} />);
      expect(screen.queryByRole("heading", { name: "留言" })).toBeNull();
      expect(calls).toHaveLength(0);
    });
  });
});
