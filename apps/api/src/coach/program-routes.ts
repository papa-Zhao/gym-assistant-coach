import {
  PROGRAM_LIMITS,
  SET_LIMITS,
  type CoachProgramsResponse,
  type Exercise,
  type ProgramInput,
  type Template,
} from "@gac/shared";
import type { FastifyPluginAsync, FastifyReply } from "fastify";
import type { AppDeps } from "../deps.js";
import { apiErrorHandler } from "../http.js";
import { coachGuards, err } from "./guards";
import {
  createAssigned,
  deleteAssigned,
  listAssigned,
  listBuiltinStrength,
  updateAssigned,
  type ProgramWriteError,
} from "./program-repo";
import { studentAccess } from "./student-data-repo";

interface StudentParams {
  studentId: string;
}
interface ProgramParams extends StudentParams {
  programId: string;
}

const uuid = { type: "string", format: "uuid" } as const;

const studentParams = {
  type: "object",
  required: ["studentId"],
  properties: { studentId: uuid },
} as const;

const programParams = {
  type: "object",
  required: ["studentId", "programId"],
  properties: { studentId: uuid, programId: uuid },
} as const;

const body = {
  type: "object",
  additionalProperties: false,
  required: ["name", "items"],
  properties: {
    name: { type: "string", minLength: 1, maxLength: PROGRAM_LIMITS.nameMax },
    items: {
      type: "array",
      minItems: 1,
      maxItems: PROGRAM_LIMITS.items,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["exerciseId", "sets", "reps"],
        properties: {
          exerciseId: uuid,
          sets: {
            type: "integer",
            minimum: PROGRAM_LIMITS.sets.min,
            maximum: PROGRAM_LIMITS.sets.max,
          },
          reps: {
            type: "integer",
            minimum: SET_LIMITS.reps.min,
            maximum: SET_LIMITS.reps.max,
          },
        },
      },
    },
  },
} as const;

/**
 * A coach assigns templates to a linked student (no data grant needed) and
 * edits or deletes only the ones they assigned. Reading them is not logged:
 * the coach wrote them.
 */
export const programRoutes =
  (deps: AppDeps): FastifyPluginAsync =>
  async (app) => {
    const { db } = deps;

    app.setErrorHandler(apiErrorHandler);

    const { coachOnly } = coachGuards(deps);
    const guarded = {
      onRequest: coachOnly.onRequest,
      // Role first: a non-coach gets 403 whatever else is wrong with the request.
      preValidation: coachOnly.preHandler,
    };
    const coachId = (req: { coachSessionUserId?: string }) =>
      req.coachSessionUserId as string;

    /** Trimmed input, or null when the name is blank. */
    const clean = (input: ProgramInput): ProgramInput | null => {
      const name = input.name.trim();
      return name ? { ...input, name } : null;
    };

    const sendWriteError = (reply: FastifyReply, e: ProgramWriteError) =>
      e === "not_found"
        ? err(reply, 404, "not_found")
        : e === "limit"
          ? err(reply, 409, "program_limit")
          : err(reply, 400, "bad_request");

    app.get("/coach/exercises", guarded, async (): Promise<Exercise[]> =>
      listBuiltinStrength(db),
    );

    app.get<{ Params: StudentParams }>(
      "/coach/students/:studentId/programs",
      { ...guarded, schema: { params: studentParams } },
      async (req, reply) => {
        const { studentId } = req.params;
        const access = await studentAccess(db, coachId(req), studentId);
        if (access === "none") return err(reply, 404, "not_found");
        const programs = await listAssigned(db, coachId(req), studentId);
        return { programs } satisfies CoachProgramsResponse;
      },
    );

    app.post<{ Params: StudentParams; Body: ProgramInput }>(
      "/coach/students/:studentId/programs",
      { ...guarded, schema: { params: studentParams, body } },
      async (req, reply) => {
        const input = clean(req.body);
        if (!input) return err(reply, 400, "bad_request");
        const result = await createAssigned(
          db,
          coachId(req),
          req.params.studentId,
          input,
        );
        if (typeof result === "string") return sendWriteError(reply, result);
        return reply.code(201).send(result satisfies Template);
      },
    );

    app.put<{ Params: ProgramParams; Body: ProgramInput }>(
      "/coach/students/:studentId/programs/:programId",
      { ...guarded, schema: { params: programParams, body } },
      async (req, reply) => {
        const input = clean(req.body);
        if (!input) return err(reply, 400, "bad_request");
        const result = await updateAssigned(
          db,
          coachId(req),
          req.params.studentId,
          req.params.programId,
          input,
        );
        if (typeof result === "string") return sendWriteError(reply, result);
        return result satisfies Template;
      },
    );

    app.delete<{ Params: ProgramParams }>(
      "/coach/students/:studentId/programs/:programId",
      { ...guarded, schema: { params: programParams } },
      async (req, reply) => {
        const result = await deleteAssigned(
          db,
          coachId(req),
          req.params.studentId,
          req.params.programId,
        );
        if (result === "not_found") return err(reply, 404, "not_found");
        return reply.code(204).send();
      },
    );
  };
