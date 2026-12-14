import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DataShareStatus } from "@gac/shared";
import { configureApi } from "../api";
import { DataShareCard } from "./DataShareCard";

const binding = { coachUserId: "coach", bindingVersion: "revision" };
const COACH = { name: "王教練", binding };
const OFF: DataShareStatus = { coach: COACH, granted: false, grantedAt: null };
const ON: DataShareStatus = {
  coach: COACH,
  granted: true,
  grantedAt: "2026-12-01T03:00:00Z",
};
const OFF_CAPTION = "目前王教練只看得到你的名稱與約課紀錄";
const ON_CAPTION =
  "王教練看得到你的個人檔案、身體數據、訓練與飲食紀錄。關閉後立刻停止。";
const FAILED = "沒有成功，請稍後再試。";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });
const fail = async () => json({ error: "internal" }, 500);

describe("DataShareCard", () => {
  let puts: unknown[];
  let current: DataShareStatus;
  /** Replies for PUT, one each; the default applies the body to `current`. */
  let putReplies: (() => Promise<Response>)[];
  const onFatal = vi.fn();

  const configure = (reply: (init?: RequestInit) => Promise<Response>) =>
    configureApi({
      apiUrl: "https://api.test",
      fetchImpl: (async (url: string, init?: RequestInit) => {
        expect(url).toBe("https://api.test/my-coach/data-share");
        return reply(init);
      }) as unknown as typeof fetch,
      relogin: async () => ({ kind: "error" }),
    });

  beforeEach(() => {
    puts = [];
    putReplies = [];
    current = OFF;
    onFatal.mockClear();
    configure(async (init) => {
      if (init?.method !== "PUT") return json(current);
      const body = JSON.parse(String(init.body)) as { granted: boolean };
      puts.push(body);
      const reply = putReplies.shift();
      if (reply) return reply();
      current = body.granted ? ON : OFF;
      return json(current);
    });
  });

  const renderCard = () => render(<DataShareCard onFatal={onFatal} />);
  const findSwitch = () =>
    screen.findByRole("switch", { name: "分享資料給王教練" });

  it("renders nothing without a coach", async () => {
    let loaded = false;
    configure(async () => {
      loaded = true;
      return json({ coach: null, granted: false, grantedAt: null });
    });
    const { container } = renderCard();
    await waitFor(() => expect(loaded).toBe(true));
    await new Promise((r) => setTimeout(r, 0));
    expect(container).toBeEmptyDOMElement();
  });

  it("shows the coach with the switch off", async () => {
    renderCard();
    expect(await findSwitch()).not.toBeChecked();
    expect(screen.getByRole("heading", { name: "教練" })).toBeInTheDocument();
    expect(screen.getByText(OFF_CAPTION)).toBeInTheDocument();
  });

  it("shows the switch on when already shared", async () => {
    current = ON;
    renderCard();
    expect(await findSwitch()).toBeChecked();
    expect(screen.getByText(ON_CAPTION)).toBeInTheDocument();
  });

  it("asks before turning on and stays off until the save succeeds", async () => {
    let release: (() => void) | undefined;
    putReplies.push(
      () =>
        new Promise((resolve) => {
          release = () => resolve(json(ON));
        }),
    );
    renderCard();
    const toggle = await findSwitch();
    fireEvent.click(toggle);

    expect(toggle).not.toBeChecked();
    expect(
      screen.getByText("開啟後，王教練可以看到（包含開啟前的紀錄）："),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual(
      ["個人檔案與訓練目標", "身體數據", "訓練紀錄", "已確認的飲食紀錄與照片"],
    );
    expect(
      screen.getByText(
        "教練不能修改你的資料。你可以隨時關閉；解除綁定或改綁其他教練時會自動關閉。",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(OFF_CAPTION)).not.toBeInTheDocument();
    expect(puts).toEqual([]);

    fireEvent.click(screen.getByRole("button", { name: "確定分享" }));
    expect(toggle).not.toBeChecked();
    expect(toggle).toBeDisabled();
    expect(screen.getByRole("button", { name: "確定分享" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "取消" })).toBeDisabled();

    await waitFor(() => expect(release).toBeDefined());
    release!();
    expect(await screen.findByText(ON_CAPTION)).toBeInTheDocument();
    expect(toggle).toBeChecked();
    expect(toggle).toBeEnabled();
    expect(
      screen.queryByRole("button", { name: "確定分享" }),
    ).not.toBeInTheDocument();
    expect(puts).toEqual([{ granted: true, binding }]);
  });

  it("cancel closes the panel without saving", async () => {
    renderCard();
    const toggle = await findSwitch();
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(
      screen.queryByRole("button", { name: "確定分享" }),
    ).not.toBeInTheDocument();
    expect(toggle).not.toBeChecked();
    expect(screen.getByText(OFF_CAPTION)).toBeInTheDocument();
    expect(puts).toEqual([]);
  });

  it("turns off at once and says sharing stopped", async () => {
    current = ON;
    renderCard();
    const toggle = await findSwitch();
    fireEvent.click(toggle);
    expect(await screen.findByRole("status")).toHaveTextContent("已停止分享");
    expect(toggle).not.toBeChecked();
    expect(screen.getByText(OFF_CAPTION)).toBeInTheDocument();
    expect(puts).toEqual([{ granted: false, binding }]);

    fireEvent.click(toggle);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("stays off when turning on fails, and recovers on retry", async () => {
    putReplies.push(fail);
    renderCard();
    const toggle = await findSwitch();
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole("button", { name: "確定分享" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(FAILED);
    expect(toggle).not.toBeChecked();
    expect(toggle).toBeEnabled();
    expect(screen.getByText(OFF_CAPTION)).toBeInTheDocument();

    fireEvent.click(toggle);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "確定分享" }));
    expect(await screen.findByText(ON_CAPTION)).toBeInTheDocument();
  });

  it("stays on when turning off fails", async () => {
    current = ON;
    putReplies.push(fail);
    renderCard();
    const toggle = await findSwitch();
    fireEvent.click(toggle);
    expect(await screen.findByRole("alert")).toHaveTextContent(FAILED);
    expect(toggle).toBeChecked();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("shows an error in the card when loading fails", async () => {
    configure(fail);
    renderCard();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "讀取失敗，請稍後再試。",
    );
    expect(screen.getByRole("heading", { name: "教練" })).toBeInTheDocument();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
  });

  it("reports an expired session through onFatal", async () => {
    configure(async () => json({ error: "unauthorized" }, 401));
    renderCard();
    await waitFor(() => expect(onFatal).toHaveBeenCalledOnce());
  });
});
