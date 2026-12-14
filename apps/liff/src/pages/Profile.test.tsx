import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  calcTargets,
  type ProfileInput,
  type ProfileResponse,
} from "@gac/shared";
import { configureApi } from "../api";
import { Profile } from "./Profile";

const TODAY = "2026-10-19";
const INPUT: ProfileInput = {
  sex: "male",
  birthYear: 1990,
  heightCm: 175,
  weightKg: 70,
  activityLevel: "moderate",
  goal: "maintain",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

function responseFor(
  input: ProfileInput,
  overridden = false,
  goalNote: string | null = null,
): ProfileResponse {
  const calc = calcTargets(input, TODAY);
  return {
    profile: { ...input, goalNote, targetsOverridden: overridden },
    targets: calc.targets,
    floorKcal: calc.floorKcal,
    belowFloor: false,
  };
}

const EMPTY: ProfileResponse = {
  profile: null,
  targets: null,
  floorKcal: null,
  belowFloor: false,
};

type Call = { method: string; path: string; body: unknown };

describe("Profile", () => {
  let calls: Call[];
  let current: ProfileResponse;
  /** PUT paths that answer 500. */
  let failing: Set<string>;
  const onClose = vi.fn();
  const onFatal = vi.fn();

  beforeEach(() => {
    calls = [];
    onClose.mockClear();
    onFatal.mockClear();
    current = EMPTY;
    failing = new Set();
    const fetchImpl = async (url: string, init?: RequestInit) => {
      const path = url.replace("https://api.test", "");
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, path, body });
      if (method === "PUT" && failing.has(path))
        return json({ error: "internal" }, 500);
      if (method === "PUT" && path === "/profile") {
        const { goalNote, ...input } = body as ProfileInput & {
          goalNote?: string | null;
        };
        const kept = current.profile?.goalNote ?? null;
        current = responseFor(
          input,
          false,
          goalNote === undefined ? kept : goalNote,
        );
      } else if (method === "PUT" && path === "/profile/targets") {
        current = {
          ...current,
          profile: { ...current.profile!, targetsOverridden: true },
          targets: body,
        };
      } else if (method === "PUT" && path === "/profile/goal-note") {
        current = {
          ...current,
          profile: { ...current.profile!, goalNote: body.goalNote },
        };
      }
      return json(current);
    };
    configureApi({
      apiUrl: "https://api.test",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      relogin: async () => ({ kind: "error" }),
    });
  });

  const renderProfile = () =>
    render(<Profile today={TODAY} onClose={onClose} onFatal={onFatal} />);

  async function fillStepOne() {
    await screen.findByText("步驟 1／2");
    expect(screen.getByText(/用這些資料估算/)).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("男"));
    fireEvent.change(screen.getByLabelText("出生年"), {
      target: { value: "1990" },
    });
    fireEvent.change(screen.getByLabelText("身高（公分）"), {
      target: { value: "175" },
    });
    fireEvent.change(screen.getByLabelText("體重（公斤）"), {
      target: { value: "70" },
    });
    fireEvent.change(screen.getByRole("combobox", { name: "活動量" }), {
      target: { value: "moderate" },
    });
  }

  it("new user sees step 1 then step 2 with live targets", async () => {
    renderProfile();
    await fillStepOne();
    expect(screen.getByText("本服務限 18 歲以上使用。")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "下一步" }));

    expect(screen.getByText("步驟 2／2")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "你的每日目標" }),
    ).toBeInTheDocument();
    const maintain = calcTargets(INPUT, TODAY).targets;
    expect(screen.getByText(String(maintain.kcal))).toBeInTheDocument();
    expect(screen.getByText(`${maintain.proteinG} g`)).toBeInTheDocument();
    expect(screen.getByText(/Mifflin-St Jeor 公式/)).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText("減脂"));
    const cut = calcTargets({ ...INPUT, goal: "cut" }, TODAY).targets;
    expect(screen.getByText(String(cut.kcal))).toBeInTheDocument();
    expect(screen.getByText(`${cut.proteinG} g`)).toBeInTheDocument();
  });

  it("invalid birth year blocks next", async () => {
    renderProfile();
    await fillStepOne();
    fireEvent.change(screen.getByLabelText("出生年"), {
      target: { value: "2020" },
    });
    fireEvent.click(screen.getByRole("button", { name: "下一步" }));
    expect(
      screen.getByText("出生年需讓年齡介於 18 到 100 歲之間。"),
    ).toBeInTheDocument();
    expect(screen.getByText("步驟 1／2")).toBeInTheDocument();
    expect(screen.queryByText("步驟 2／2")).not.toBeInTheDocument();
  });

  it("saving calls PUT /profile", async () => {
    renderProfile();
    await fillStepOne();
    fireEvent.click(screen.getByRole("button", { name: "下一步" }));
    fireEvent.click(screen.getByLabelText("增肌"));
    fireEvent.click(screen.getByRole("button", { name: "就用這個目標" }));

    expect(await screen.findByText("每日目標設定完成")).toBeInTheDocument();
    const put = calls.find((c) => c.method === "PUT");
    expect(put).toEqual({
      method: "PUT",
      path: "/profile",
      body: { ...INPUT, goal: "bulk", goalNote: null },
    });
    expect(screen.getByRole("link", { name: "記錄一餐" })).toHaveAttribute(
      "href",
      "/meal",
    );
    expect(screen.getByRole("link", { name: "開始訓練" })).toHaveAttribute(
      "href",
      "/workout",
    );
    fireEvent.click(screen.getByRole("button", { name: "回到聊天室" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("existing profile opens on step 2 with values", async () => {
    current = responseFor({ ...INPUT, goal: "cut" });
    renderProfile();
    expect(await screen.findByText("步驟 2／2")).toBeInTheDocument();
    expect(screen.getByLabelText("減脂")).toBeChecked();
    const cut = calcTargets({ ...INPUT, goal: "cut" }, TODAY).targets;
    expect(screen.getByText(String(cut.kcal))).toBeInTheDocument();
  });

  it("existing profile opens on step 1 when asked", async () => {
    current = responseFor(INPUT);
    render(
      <Profile
        today={TODAY}
        initialStep={1}
        onClose={onClose}
        onFatal={onFatal}
      />,
    );
    expect(await screen.findByText("步驟 1／2")).toBeInTheDocument();
  });

  it("override below floor shows warning and still saves", async () => {
    current = responseFor(INPUT);
    renderProfile();
    await screen.findByText("步驟 2／2");
    fireEvent.click(screen.getByRole("button", { name: "手動調整數字" }));
    fireEvent.change(screen.getByLabelText("熱量（kcal）"), {
      target: { value: "1000" },
    });
    const floor = calcTargets(INPUT, TODAY).floorKcal;
    expect(
      screen.getByText(
        `低於建議的安全下限（${floor} kcal），請確認這是你想要的。`,
      ),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "儲存調整" }));
    expect(await screen.findByText("每日目標設定完成")).toBeInTheDocument();
    const put = calls.find((c) => c.path === "/profile/targets");
    expect(put?.method).toBe("PUT");
    expect(put?.body).toMatchObject({ kcal: 1000 });
  });

  it("saves 0 g carbs and blocks out-of-range values per field", async () => {
    current = responseFor(INPUT);
    renderProfile();
    await screen.findByText("步驟 2／2");
    fireEvent.click(screen.getByRole("button", { name: "手動調整數字" }));
    fireEvent.change(screen.getByLabelText("碳水（g）"), {
      target: { value: "2001" },
    });
    expect(screen.getByText("請輸入 0–2000 的整數")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "儲存調整" })).toBeDisabled();

    fireEvent.change(screen.getByLabelText("碳水（g）"), {
      target: { value: "0" },
    });
    fireEvent.change(screen.getByLabelText("熱量（kcal）"), {
      target: { value: "799" },
    });
    expect(screen.getByText("請輸入 800–10000 的整數")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "儲存調整" })).toBeDisabled();

    fireEvent.change(screen.getByLabelText("熱量（kcal）"), {
      target: { value: "1800" },
    });
    fireEvent.click(screen.getByRole("button", { name: "儲存調整" }));
    expect(await screen.findByText("每日目標設定完成")).toBeInTheDocument();
    expect(
      calls.find((c) => c.path === "/profile/targets")?.body,
    ).toMatchObject({ kcal: 1800, carbG: 0 });
  });

  it("shows a targets-specific message on a 400 from the targets save", async () => {
    current = responseFor(INPUT);
    configureApi({
      apiUrl: "https://api.test",
      fetchImpl: (async (url: string, init?: RequestInit) =>
        init?.method === "PUT"
          ? json({ error: "bad_request" }, 400)
          : json(current)) as unknown as typeof fetch,
      relogin: async () => ({ kind: "error" }),
    });
    renderProfile();
    await screen.findByText("步驟 2／2");
    fireEvent.click(screen.getByRole("button", { name: "手動調整數字" }));
    fireEvent.click(screen.getByRole("button", { name: "儲存調整" }));
    expect(
      await screen.findByText("數字格式有誤，請檢查上面的欄位。"),
    ).toBeInTheDocument();
  });

  describe("overridden targets", () => {
    const SAVED = { kcal: 2222, proteinG: 111, carbG: 0, fatG: 66 };
    beforeEach(() => {
      current = { ...responseFor(INPUT, true), targets: SAVED };
    });

    it("shows saved targets and keeps them without a request", async () => {
      renderProfile();
      await screen.findByText("步驟 2／2");
      expect(screen.getByText("2222")).toBeInTheDocument();
      expect(
        screen.getByText("目前使用你手動設定的目標。"),
      ).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "保留目前目標" }));
      expect(await screen.findByText("每日目標設定完成")).toBeInTheDocument();
      expect(calls.filter((c) => c.method === "PUT")).toEqual([]);
    });

    it("reverts to the calculated values via PUT /profile", async () => {
      renderProfile();
      await screen.findByText("步驟 2／2");
      const calc = calcTargets(INPUT, TODAY).targets;
      fireEvent.click(
        screen.getByRole("button", {
          name: `改回計算值（${calc.kcal} kcal）`,
        }),
      );
      expect(await screen.findByText("每日目標設定完成")).toBeInTheDocument();
      const puts = calls.filter((c) => c.method === "PUT");
      expect(puts).toEqual([
        {
          method: "PUT",
          path: "/profile",
          body: { ...INPUT, goalNote: null },
        },
      ]);
    });

    it("prefills manual with saved targets", async () => {
      renderProfile();
      await screen.findByText("步驟 2／2");
      fireEvent.click(screen.getByRole("button", { name: "手動調整數字" }));
      expect(screen.getByLabelText("熱量（kcal）")).toHaveValue("2222");
    });

    it("changing the goal shows calculated numbers again", async () => {
      renderProfile();
      await screen.findByText("步驟 2／2");
      fireEvent.click(screen.getByLabelText("減脂"));
      const cut = calcTargets({ ...INPUT, goal: "cut" }, TODAY).targets;
      expect(screen.getByText(String(cut.kcal))).toBeInTheDocument();
      expect(screen.queryByText("2222")).not.toBeInTheDocument();
      expect(
        screen.queryByText("目前使用你手動設定的目標。"),
      ).not.toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "就用這個目標" }),
      ).toBeInTheDocument();
    });
  });

  describe("goal note", () => {
    const SAVED = { kcal: 2222, proteinG: 111, carbG: 0, fatG: 66 };
    const DONE = "每日目標設定完成";
    const NOTE = "三個月後深蹲 100 公斤";
    const field = () => screen.getByLabelText("訓練目標（選填）");
    const type = (value: string) =>
      fireEvent.change(field(), { target: { value } });
    const click = (name: string | RegExp) =>
      fireEvent.click(screen.getByRole("button", { name }));
    const puts = () => calls.filter((c) => c.method === "PUT");
    const notePut = (goalNote: string | null) => ({
      method: "PUT",
      path: "/profile/goal-note",
      body: { goalNote },
    });
    const profilePut = (goalNote: string | null) => ({
      method: "PUT",
      path: "/profile",
      body: { ...INPUT, goalNote },
    });

    const withProfile = (overridden: boolean, note: string | null) => {
      current = responseFor(INPUT, overridden, note);
      if (overridden) current = { ...current, targets: SAVED };
    };
    async function open() {
      renderProfile();
      await screen.findByText("步驟 2／2");
    }
    async function openNew() {
      renderProfile();
      await fillStepOne();
      click("下一步");
    }

    it("has a labelled, limited field with help and a counter", async () => {
      await openNew();
      expect(field()).toHaveAttribute("maxlength", "200");
      expect(field()).toHaveAttribute(
        "placeholder",
        "例如：三個月後深蹲 100 公斤",
      );
      expect(field()).toHaveAccessibleDescription("不影響熱量計算 0/200");
      type("深蹲");
      expect(field()).toHaveAccessibleDescription("不影響熱量計算 2/200");
    });

    it("就用這個目標 sends the trimmed note with the profile", async () => {
      await openNew();
      type(`  ${NOTE} `);
      click("就用這個目標");
      await screen.findByText(DONE);
      expect(puts()).toEqual([profilePut(NOTE)]);
    });

    it("prefills the stored note and clearing it sends null", async () => {
      withProfile(false, NOTE);
      await open();
      expect(field()).toHaveValue(NOTE);
      type("");
      click("就用這個目標");
      await screen.findByText(DONE);
      expect(puts()).toEqual([profilePut(null)]);
      expect(current.profile?.goalNote).toBeNull();
    });

    it("改回計算值 sends the note with the profile", async () => {
      withProfile(true, null);
      await open();
      type(NOTE);
      click(/改回計算值/);
      await screen.findByText(DONE);
      expect(puts()).toEqual([profilePut(NOTE)]);
    });

    it("保留目前目標 saves a changed note and keeps manual targets", async () => {
      withProfile(true, "舊目標");
      await open();
      type(NOTE);
      click("保留目前目標");
      await screen.findByText(DONE);
      expect(puts()).toEqual([notePut(NOTE)]);
      expect(current.targets).toEqual(SAVED);
      expect(current.profile?.targetsOverridden).toBe(true);
    });

    it("保留目前目標 clears the note", async () => {
      withProfile(true, NOTE);
      await open();
      type("  ");
      click("保留目前目標");
      await screen.findByText(DONE);
      expect(puts()).toEqual([notePut(null)]);
      expect(current.targets).toEqual(SAVED);
    });

    it("保留目前目標 sends nothing when the note is unchanged", async () => {
      withProfile(true, NOTE);
      await open();
      type(`${NOTE} `);
      click("保留目前目標");
      await screen.findByText(DONE);
      expect(puts()).toEqual([]);
    });

    it("保留目前目標 stays on the page when saving the note fails", async () => {
      withProfile(true, null);
      failing.add("/profile/goal-note");
      await open();
      type(NOTE);
      click("保留目前目標");
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "儲存失敗，請稍後再試。",
      );
      expect(screen.queryByText(DONE)).not.toBeInTheDocument();
      expect(field()).toHaveValue(NOTE);

      failing.clear();
      click("保留目前目標");
      await screen.findByText(DONE);
      expect(current.profile?.goalNote).toBe(NOTE);
      expect(current.targets).toEqual(SAVED);
    });

    it("儲存調整 on an existing profile saves note and targets", async () => {
      withProfile(true, null);
      await open();
      type(NOTE);
      click("手動調整數字");
      click("儲存調整");
      await screen.findByText(DONE);
      expect(puts()).toEqual([
        notePut(NOTE),
        { method: "PUT", path: "/profile/targets", body: SAVED },
      ]);
      expect(current.targets).toEqual(SAVED);
      expect(current.profile?.goalNote).toBe(NOTE);
    });

    it("儲存調整 with an unchanged note sends only the targets", async () => {
      withProfile(true, NOTE);
      await open();
      click("手動調整數字");
      click("儲存調整");
      await screen.findByText(DONE);
      expect(puts().map((c) => c.path)).toEqual(["/profile/targets"]);
      expect(current.profile?.goalNote).toBe(NOTE);
    });

    it("儲存調整 stops when saving the note fails", async () => {
      withProfile(true, null);
      failing.add("/profile/goal-note");
      await open();
      type(NOTE);
      click("手動調整數字");
      click("儲存調整");
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "儲存失敗，請稍後再試。",
      );
      expect(screen.queryByText(DONE)).not.toBeInTheDocument();
      expect(puts().map((c) => c.path)).toEqual(["/profile/goal-note"]);
    });

    it("儲存調整 on a new profile sends the note with the profile", async () => {
      await openNew();
      type(NOTE);
      click("手動調整數字");
      click("儲存調整");
      await screen.findByText(DONE);
      expect(puts().map((c) => c.path)).toEqual([
        "/profile",
        "/profile/targets",
      ]);
      expect(puts()[0]).toEqual(profilePut(NOTE));
      expect(current.profile?.goalNote).toBe(NOTE);
      expect(current.profile?.targetsOverridden).toBe(true);
    });
  });

  it("reports an expired session through onFatal", async () => {
    configureApi({
      apiUrl: "https://api.test",
      fetchImpl: (async () =>
        json({ error: "unauthorized" }, 401)) as typeof fetch,
      relogin: async () => ({ kind: "error" }),
    });
    renderProfile();
    await waitFor(() => expect(onFatal).toHaveBeenCalledOnce());
  });
});
