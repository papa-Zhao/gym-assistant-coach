import {
  PROGRAM_LIMITS,
  type Exercise,
  type ProgramInput,
  type Template,
} from "@gac/shared";
import { and, asc, count, eq, inArray, isNull } from "drizzle-orm";
import {
  exercises,
  templateItems,
  users,
  workoutTemplates,
} from "../db/schema";
import type { Db } from "../users/repo";
import { loadTemplates, toExercise } from "../workouts/repo";
import { FALLBACK_NAME, type Tx } from "./repo";
import { studentAccess } from "./student-data-repo";

export type ProgramWriteError = "not_found" | "limit" | "bad_input";

/** Exercises a coach may assign: built-in, not archived, strength only. */
const assignable = and(
  eq(exercises.isCustom, false),
  isNull(exercises.archivedAt),
  eq(exercises.kind, "strength"),
);

export async function listBuiltinStrength(db: Db): Promise<Exercise[]> {
  const rows = await db
    .select()
    .from(exercises)
    .where(assignable)
    .orderBy(asc(exercises.muscleGroup), asc(exercises.nameZh));
  return rows.map(toExercise);
}

const assignedBy = (coachUserId: string, studentUserId: string) =>
  and(
    eq(workoutTemplates.userId, studentUserId),
    eq(workoutTemplates.assignedByCoachId, coachUserId),
  );

/** Templates this coach assigned to this student. Callers check the link. */
export function listAssigned(
  db: Db,
  coachUserId: string,
  studentUserId: string,
): Promise<Template[]> {
  return loadTemplates(db, assignedBy(coachUserId, studentUserId));
}

/** Every exercise is assignable and none repeats. */
async function validItems(tx: Tx, input: ProgramInput): Promise<boolean> {
  const ids = input.items.map((i) => i.exerciseId);
  if (ids.length === 0 || new Set(ids).size !== ids.length) return false;
  const [row] = await tx
    .select({ n: count() })
    .from(exercises)
    .where(and(assignable, inArray(exercises.id, ids)));
  return row?.n === ids.length;
}

async function coachName(tx: Tx, coachUserId: string): Promise<string> {
  const [row] = await tx
    .select({ name: users.displayName })
    .from(users)
    .where(eq(users.id, coachUserId));
  return row?.name ?? FALLBACK_NAME;
}

async function insertItems(tx: Tx, templateId: string, input: ProgramInput) {
  await tx.insert(templateItems).values(
    input.items.map((item, position) => ({
      templateId,
      exerciseId: item.exerciseId,
      position,
      sets: item.sets,
      reps: item.reps,
    })),
  );
}

async function loadOne(db: Db, templateId: string): Promise<Template> {
  const [t] = await loadTemplates(db, eq(workoutTemplates.id, templateId));
  if (!t) throw new Error("program-repo: template missing after write");
  return t;
}

/**
 * Runs `write` while holding the coach–student link row, so an unlink or a
 * second write for the same pair waits. "not_found" without a live link.
 */
async function withLink<T>(
  db: Db,
  coachUserId: string,
  studentUserId: string,
  write: (tx: Tx) => Promise<T | ProgramWriteError>,
): Promise<T | ProgramWriteError> {
  return db.transaction(async (tx) => {
    const access = await studentAccess(tx, coachUserId, studentUserId, {
      lock: true,
    });
    if (access === "none") return "not_found";
    return write(tx);
  });
}

/** `input.name` must already be trimmed. */
export async function createAssigned(
  db: Db,
  coachUserId: string,
  studentUserId: string,
  input: ProgramInput,
): Promise<Template | ProgramWriteError> {
  const result = await withLink(db, coachUserId, studentUserId, async (tx) => {
    if (!(await validItems(tx, input))) return "bad_input";
    const [existing] = await tx
      .select({ n: count() })
      .from(workoutTemplates)
      .where(assignedBy(coachUserId, studentUserId));
    if ((existing?.n ?? 0) >= PROGRAM_LIMITS.perStudent) return "limit";
    const [row] = await tx
      .insert(workoutTemplates)
      .values({
        userId: studentUserId,
        name: input.name,
        assignedByCoachId: coachUserId,
        assignedByCoachName: await coachName(tx, coachUserId),
      })
      .returning({ id: workoutTemplates.id });
    if (!row) throw new Error("createAssigned: no row");
    await insertItems(tx, row.id, input);
    return row.id;
  });
  return typeof result === "string" && isError(result)
    ? result
    : loadOne(db, result);
}

/** Replaces the name and items in place; the template id stays. */
export async function updateAssigned(
  db: Db,
  coachUserId: string,
  studentUserId: string,
  templateId: string,
  input: ProgramInput,
): Promise<Template | ProgramWriteError> {
  const result = await withLink(db, coachUserId, studentUserId, async (tx) => {
    if (!(await validItems(tx, input))) return "bad_input";
    const [row] = await tx
      .update(workoutTemplates)
      .set({
        name: input.name,
        assignedByCoachName: await coachName(tx, coachUserId),
      })
      .where(
        and(
          eq(workoutTemplates.id, templateId),
          assignedBy(coachUserId, studentUserId),
        ),
      )
      .returning({ id: workoutTemplates.id });
    if (!row) return "not_found";
    await tx
      .delete(templateItems)
      .where(eq(templateItems.templateId, templateId));
    await insertItems(tx, templateId, input);
    return templateId;
  });
  return typeof result === "string" && isError(result)
    ? result
    : loadOne(db, result);
}

export async function deleteAssigned(
  db: Db,
  coachUserId: string,
  studentUserId: string,
  templateId: string,
): Promise<"deleted" | "not_found"> {
  const result = await withLink(db, coachUserId, studentUserId, async (tx) => {
    const rows = await tx
      .delete(workoutTemplates)
      .where(
        and(
          eq(workoutTemplates.id, templateId),
          assignedBy(coachUserId, studentUserId),
        ),
      )
      .returning({ id: workoutTemplates.id });
    return rows.length > 0 ? ("deleted" as const) : "not_found";
  });
  return result === "deleted" ? "deleted" : "not_found";
}

const ERRORS: ReadonlySet<string> = new Set<ProgramWriteError>([
  "not_found",
  "limit",
  "bad_input",
]);
const isError = (v: string): v is ProgramWriteError => ERRORS.has(v);
