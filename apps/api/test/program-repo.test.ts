import { shareWithCurrentCoach } from "./coach-binding";
import { PROGRAM_LIMITS, type ProgramInput } from "@gac/shared";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  createAssigned,
  deleteAssigned,
  listAssigned,
  listBuiltinStrength,
  updateAssigned,
} from "../src/coach/program-repo";
import {
  getOrCreateCoachSettings,
  joinCoach,
  unlinkStudent,
} from "../src/coach/repo";
import {
  coachSettings,
  coachStudents,
  dataShareEvents,
  exercises,
  templateItems,
  users,
  workoutSessions,
  workoutTemplates,
} from "../src/db/schema";
import { requestAccountDeletion, syncUser } from "../src/users/repo";
import {
  createCustomExercise,
  deleteTemplate,
  finishSession,
  listTemplates,
  startSession,
  upsertSet,
} from "../src/workouts/repo";
import { createTestDb } from "./db";

const NOW = new Date("2026-12-01T00:00:00Z");
const LATER = new Date("2026-12-02T00:00:00Z");

describe("program repo", () => {
  let t: Awaited<ReturnType<typeof createTestDb>>;
  let C: string;
  let C2: string;
  let C3: string;
  let S: string;
  let strength: string[];
  let cardio: string;
  let archived: string;

  beforeAll(async () => {
    t = await createTestDb();
    C = (await syncUser(t.db, "UC", "Coach")).userId;
    C2 = (await syncUser(t.db, "UC2", "Coach Two")).userId;
    C3 = (await syncUser(t.db, "UC3", "Coach Three")).userId;
    S = (await syncUser(t.db, "US", "Student")).userId;
    strength = (await listBuiltinStrength(t.db)).map((e) => e.id);
    const [c] = await t.db
      .select({ id: exercises.id })
      .from(exercises)
      .where(and(eq(exercises.kind, "cardio"), eq(exercises.isCustom, false)))
      .limit(1);
    cardio = c!.id;
    // Archive one built-in strength exercise for the whole suite.
    archived = strength.pop()!;
    await t.db
      .update(exercises)
      .set({ archivedAt: NOW })
      .where(eq(exercises.id, archived));
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(async () => {
    await t.db.delete(workoutSessions);
    await t.db.delete(workoutTemplates);
    await t.db.delete(dataShareEvents);
    await t.db.delete(coachStudents);
    await t.db.delete(coachSettings);
    await t.db.update(users).set({ status: "active", deletedAt: null });
    for (const id of [C, C2, C3]) {
      await t.db.update(users).set({ role: "coach" }).where(eq(users.id, id));
    }
  });

  async function link(coach: string, replace = false) {
    const { inviteCode } = await getOrCreateCoachSettings(t.db, coach, NOW);
    const { result } = await joinCoach(t.db, inviteCode, S, replace, NOW);
    expect(result).toBe("linked");
  }

  const input = (name = "Day A", ids = strength.slice(0, 2)): ProgramInput => ({
    name,
    items: ids.map((exerciseId, i) => ({ exerciseId, sets: 3 + i, reps: 10 })),
  });

  it("lists built-in strength exercises only", async () => {
    const list = await listBuiltinStrength(t.db);
    expect(list.length).toBeGreaterThan(0);
    expect(list.every((e) => e.kind === "strength" && !e.isCustom)).toBe(true);
    expect(list.map((e) => e.id)).not.toContain(archived);
  });

  it("creates for a linked student without a data grant", async () => {
    await link(C);
    const created = await createAssigned(t.db, C, S, input());
    expect(created).toMatchObject({ name: "Day A", assignedBy: "Coach" });
    if (typeof created === "string") throw new Error(created);
    expect(
      created.items.map((i) => [i.exercise.id, i.targetSets, i.targetReps]),
    ).toEqual([
      [strength[0], 3, 10],
      [strength[1], 4, 10],
    ]);
    const mine = await listTemplates(t.db, S);
    expect(mine).toEqual([created]);
    expect(await listAssigned(t.db, C, S)).toEqual([created]);
  });

  it("returns not_found without a live link", async () => {
    // Never linked.
    expect(await createAssigned(t.db, C, S, input())).toBe("not_found");
    await link(C);
    await shareWithCurrentCoach(t.db, S, true, NOW);
    const created = await createAssigned(t.db, C, S, input());
    if (typeof created === "string") throw new Error(created);

    // Another coach that never linked.
    expect(await createAssigned(t.db, C3, S, input())).toBe("not_found");
    expect(await updateAssigned(t.db, C3, S, created.id, input("x"))).toBe(
      "not_found",
    );

    // The student moved to C2.
    await link(C2, true);
    expect(await createAssigned(t.db, C, S, input())).toBe("not_found");
    expect(await updateAssigned(t.db, C, S, created.id, input("x"))).toBe(
      "not_found",
    );
    expect(await deleteAssigned(t.db, C, S, created.id)).toBe("not_found");

    // C2 removed the student.
    expect(await unlinkStudent(t.db, C2, S, LATER)).toBeTruthy();
    expect(await createAssigned(t.db, C2, S, input())).toBe("not_found");

    // Back with C, then the student asks to delete the account.
    await link(C);
    expect(await updateAssigned(t.db, C, S, created.id, input("y"))).not.toBe(
      "not_found",
    );
    await requestAccountDeletion(t.db, S, LATER, new Uint8Array(32));
    expect(await createAssigned(t.db, C, S, input())).toBe("not_found");
    expect(await deleteAssigned(t.db, C, S, created.id)).toBe("not_found");
    // The template itself is still the student's.
    expect(await listTemplates(t.db, S)).toHaveLength(1);
  });

  it("touches only this coach's assignments", async () => {
    await link(C2);
    const fromC2 = await createAssigned(t.db, C2, S, input("from C2"));
    if (typeof fromC2 === "string") throw new Error(fromC2);
    await link(C, true);
    const [own] = await t.db
      .insert(workoutTemplates)
      .values({ userId: S, name: "own" })
      .returning({ id: workoutTemplates.id });

    for (const id of [fromC2.id, own!.id]) {
      expect(await updateAssigned(t.db, C, S, id, input("x"))).toBe(
        "not_found",
      );
      expect(await deleteAssigned(t.db, C, S, id)).toBe("not_found");
    }
    const mine = await createAssigned(t.db, C, S, input("from C"));
    if (typeof mine === "string") throw new Error(mine);
    expect((await listAssigned(t.db, C, S)).map((p) => p.id)).toEqual([
      mine.id,
    ]);
    expect(await listTemplates(t.db, S)).toHaveLength(3);
  });

  it("rejects custom, cardio, archived, unknown and repeated exercises", async () => {
    await link(C);
    const custom = await createCustomExercise(t.db, C, {
      nameZh: "自訂",
      kind: "strength",
      muscleGroup: "chest",
      equipment: "barbell",
    });
    const bad = [
      [custom.id],
      [cardio],
      [archived],
      ["00000000-0000-4000-8000-000000000000"],
      [strength[0]!, strength[0]!],
      [],
    ];
    for (const ids of bad) {
      expect(await createAssigned(t.db, C, S, input("x", ids))).toBe(
        "bad_input",
      );
    }
    expect(await listTemplates(t.db, S)).toEqual([]);

    const created = await createAssigned(t.db, C, S, input("keep"));
    if (typeof created === "string") throw new Error(created);
    expect(
      await updateAssigned(t.db, C, S, created.id, input("x", [cardio])),
    ).toBe("bad_input");
    // Nothing changed, not even the name.
    expect(await listAssigned(t.db, C, S)).toEqual([created]);
  });

  it("caps assignments per coach and student", async () => {
    await link(C);
    for (let i = 0; i < PROGRAM_LIMITS.perStudent - 1; i++) {
      expect(await createAssigned(t.db, C, S, input(`D${i}`))).not.toBeTypeOf(
        "string",
      );
    }
    // The student's own templates do not count.
    await t.db.insert(workoutTemplates).values({ userId: S, name: "own" });
    const results = await Promise.all([
      createAssigned(t.db, C, S, input("a")),
      createAssigned(t.db, C, S, input("b")),
    ]);
    expect(results.filter((r) => r === "limit")).toHaveLength(1);
    expect(await listAssigned(t.db, C, S)).toHaveLength(
      PROGRAM_LIMITS.perStudent,
    );

    const [first] = await listAssigned(t.db, C, S);
    expect(await deleteAssigned(t.db, C, S, first!.id)).toBe("deleted");
    expect(await createAssigned(t.db, C, S, input("again"))).not.toBe("limit");
  });

  it("updates in place and leaves past workouts alone", async () => {
    await link(C);
    const created = await createAssigned(t.db, C, S, input());
    if (typeof created === "string") throw new Error(created);

    const session = await startSession(t.db, S, "2026-12-01", created.id);
    await upsertSet(t.db, S, session.id, strength[0]!, {
      setIndex: 1,
      weightKg: 50,
      reps: 8,
    });
    await finishSession(t.db, S, session.id);

    await t.db
      .update(users)
      .set({ displayName: "Coach Renamed" })
      .where(eq(users.id, C));
    const updated = await updateAssigned(
      t.db,
      C,
      S,
      created.id,
      input("Day B", [strength[2]!]),
    );
    await t.db
      .update(users)
      .set({ displayName: "Coach" })
      .where(eq(users.id, C));
    expect(updated).toMatchObject({
      id: created.id,
      name: "Day B",
      assignedBy: "Coach Renamed",
    });
    const items = await t.db
      .select()
      .from(templateItems)
      .where(eq(templateItems.templateId, created.id));
    expect(items.map((i) => i.exerciseId)).toEqual([strength[2]]);

    const [past] = await t.db
      .select({ templateId: workoutSessions.templateId })
      .from(workoutSessions)
      .where(eq(workoutSessions.id, session.id));
    expect(past?.templateId).toBe(created.id);
  });

  it("shows earlier assignments again after relinking the same coach", async () => {
    await link(C);
    const created = await createAssigned(t.db, C, S, input());
    if (typeof created === "string") throw new Error(created);
    expect(await unlinkStudent(t.db, C, S, LATER)).toBeTruthy();
    await link(C);
    expect(await listAssigned(t.db, C, S)).toEqual([created]);
    expect(
      await updateAssigned(t.db, C, S, created.id, input("again")),
    ).toMatchObject({ id: created.id, name: "again" });
  });

  it("disappears for the coach once the student deletes it", async () => {
    await link(C);
    const created = await createAssigned(t.db, C, S, input());
    if (typeof created === "string") throw new Error(created);
    await deleteTemplate(t.db, S, created.id);
    expect(await listAssigned(t.db, C, S)).toEqual([]);
    expect(await updateAssigned(t.db, C, S, created.id, input("x"))).toBe(
      "not_found",
    );
  });

  it("keeps the template and coach name after the coach account is gone", async () => {
    const gone = (await syncUser(t.db, "UGONE", "Old Coach")).userId;
    await t.db.update(users).set({ role: "coach" }).where(eq(users.id, gone));
    await link(gone);
    const created = await createAssigned(t.db, gone, S, input());
    if (typeof created === "string") throw new Error(created);
    await t.db.delete(users).where(eq(users.id, gone));
    const [tpl] = await listTemplates(t.db, S);
    expect(tpl).toMatchObject({ id: created.id, assignedBy: "Old Coach" });
    const [row] = await t.db
      .select({ coach: workoutTemplates.assignedByCoachId })
      .from(workoutTemplates)
      .where(eq(workoutTemplates.id, created.id));
    expect(row?.coach).toBeNull();
  });
});
