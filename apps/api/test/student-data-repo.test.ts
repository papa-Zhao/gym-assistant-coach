import { shareWithCurrentCoach } from "./coach-binding";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  getOrCreateCoachSettings,
  joinCoach,
  unlinkStudent,
} from "../src/coach/repo";
import {
  listConfirmedMeals,
  logAccess,
  studentAccess,
} from "../src/coach/student-data-repo";
import {
  coachSettings,
  coachStudents,
  dataAccessLog,
  dataShareEvents,
  foods,
  mealItems,
  mealPhotos,
  meals,
  users,
} from "../src/db/schema";
import { requestAccountDeletion, syncUser } from "../src/users/repo";
import { createTestDb } from "./db";

const NOW = new Date("2026-12-01T00:00:00Z");
const LATER = new Date("2026-12-02T00:00:00Z");
const DAY = "2026-12-01";

describe("student data repo", () => {
  let t: Awaited<ReturnType<typeof createTestDb>>;
  let C: string;
  let C2: string;
  let C3: string;
  let S: string;

  beforeAll(async () => {
    t = await createTestDb();
    C = (await syncUser(t.db, "UC", "Coach")).userId;
    C2 = (await syncUser(t.db, "UC2", "Coach Two")).userId;
    C3 = (await syncUser(t.db, "UC3", "Coach Three")).userId;
    S = (await syncUser(t.db, "US", "Student")).userId;
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(async () => {
    await t.db.delete(dataAccessLog);
    await t.db.delete(dataShareEvents);
    await t.db.delete(coachStudents);
    await t.db.delete(coachSettings);
    await t.db.delete(meals);
    await t.db.update(users).set({ status: "active" });
    for (const id of [C, C2, C3]) {
      await t.db.update(users).set({ role: "coach" }).where(eq(users.id, id));
    }
    await t.db
      .update(users)
      .set({ displayName: "Coach" })
      .where(eq(users.id, C));
  });

  async function link(coach: string, replace = false) {
    const { inviteCode } = await getOrCreateCoachSettings(t.db, coach, NOW);
    const { result } = await joinCoach(t.db, inviteCode, S, replace, NOW);
    expect(result).toBe("linked");
  }

  it("access matrix", async () => {
    expect(await studentAccess(t.db, C, S)).toBe("none");
    await link(C);
    expect(await studentAccess(t.db, C, S)).toBe("linked");
    await shareWithCurrentCoach(t.db, S, true, NOW);
    expect(await studentAccess(t.db, C, S)).toBe("granted");
    await shareWithCurrentCoach(t.db, S, false, LATER);
    expect(await studentAccess(t.db, C, S)).toBe("linked");
    await shareWithCurrentCoach(t.db, S, true, LATER);
    expect(await studentAccess(t.db, C, S)).toBe("granted");
    expect(await studentAccess(t.db, C3, S)).toBe("none");
    await link(C2, true);
    expect(await studentAccess(t.db, C, S)).toBe("none");
    expect(await studentAccess(t.db, C2, S)).toBe("linked");
    await shareWithCurrentCoach(t.db, S, true, LATER);
    expect(await studentAccess(t.db, C2, S)).toBe("granted");
    expect(await unlinkStudent(t.db, C2, S, LATER)).toBeTruthy();
    expect(await studentAccess(t.db, C2, S)).toBe("none");
    await link(C);
    await shareWithCurrentCoach(t.db, S, true, LATER);
    expect(await studentAccess(t.db, C, S)).toBe("granted");
    await requestAccountDeletion(t.db, S, LATER, new Uint8Array(32));
    expect(await studentAccess(t.db, C, S)).toBe("none");
  });

  it("logAccess snapshots the coach name", async () => {
    await logAccess(t.db, C, S, "overview", NOW);
    await t.db.update(users).set({ displayName: null }).where(eq(users.id, C));
    await logAccess(t.db, C, S, "overview", LATER);
    const rows = await t.db.select().from(dataAccessLog);
    rows.sort((a, b) => a.accessedAt.getTime() - b.accessedAt.getTime());
    expect(rows.map((r) => [r.coachName, r.resource, r.accessedAt])).toEqual([
      ["Coach", "overview", NOW],
      ["LINE 使用者", "overview", LATER],
    ]);
  });

  async function meal(
    status: "confirmed" | "draft",
    type: "breakfast" | "lunch" = "lunch",
  ) {
    const [m] = await t.db
      .insert(meals)
      .values({
        userId: S,
        eatenOn: DAY,
        mealType: type,
        status,
        source: "text",
      })
      .returning({ id: meals.id });
    const [f] = await t.db.select({ id: foods.id }).from(foods).limit(1);
    await t.db.insert(mealItems).values({
      mealId: m!.id,
      position: 0,
      foodId: f?.id ?? null,
      name: "x",
      grams: "100",
      quantity: "1",
      unit: "g",
      kcal: 200,
      proteinG: "10",
      carbG: "20",
      fatG: "5",
    });
    return m!.id;
  }

  it("confirmed meals only", async () => {
    const id = await meal("confirmed");
    await meal("draft");
    const r = await listConfirmedMeals(t.db, S, DAY, NOW);
    expect(r.meals.map((m) => m.id)).toEqual([id]);
    expect(r.consumed.kcal).toBe(200);
  });

  it("orders meals by type, not insertion order", async () => {
    const lunch = await meal("confirmed", "lunch");
    const breakfast = await meal("confirmed", "breakfast");
    const r = await listConfirmedMeals(t.db, S, DAY, NOW);
    expect(r.meals.map((m) => m.id)).toEqual([breakfast, lunch]);
  });

  it("expired photo is left out", async () => {
    const a = await meal("confirmed", "breakfast");
    const b = await meal("confirmed", "lunch");
    const c = await meal("confirmed", "lunch");
    const future = new Date("2027-01-01T00:00:00Z");
    const photo = (mealId: string, key: string, exp: Date, at: string) =>
      t.db.insert(mealPhotos).values({
        mealId,
        objectKey: key,
        expiresAt: exp,
        createdAt: new Date(at),
      });
    await photo(
      a,
      "k-expired",
      new Date("2026-11-30T00:00:00Z"),
      "2026-11-01T00:00:00Z",
    );
    await photo(b, "k-live", future, "2026-11-02T00:00:00Z");
    await photo(c, "k-old", future, "2026-11-02T00:00:00Z");
    await photo(c, "k-new", future, "2026-11-03T00:00:00Z");
    const r = await listConfirmedMeals(t.db, S, DAY, NOW);
    const key = Object.fromEntries(r.meals.map((m) => [m.id, m.photoKey]));
    expect(key[a]).toBeNull();
    expect(key[b]).toBe("k-live");
    expect(key[c]).toBe("k-new");
  });
});
