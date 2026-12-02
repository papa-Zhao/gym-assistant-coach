import type { CommentInput, CommentTarget, CommentThread } from "@gac/shared";
import type { FastifyPluginAsync, FastifyReply } from "fastify";
import { deleteComment, readThread, type Viewer } from "../comments/repo";
import {
  commentBody,
  commentIdParams,
  postComment,
  recordParams,
  sendDenied,
  targetOf,
  type RecordKind,
} from "../comments/routes";
import type { AppDeps } from "../deps.js";
import { apiErrorHandler } from "../http.js";
import { coachGuards } from "./guards";
import { logAccess } from "./student-data-repo";

interface StudentParams {
  studentId: string;
}
interface RecordParams extends StudentParams {
  kind: RecordKind;
  targetId: string;
}
interface CommentParams extends StudentParams {
  commentId: string;
}

const uuid = { type: "string", format: "uuid" } as const;

const studentParams = {
  type: "object",
  required: ["studentId"],
  properties: { studentId: uuid },
} as const;

const recordSchema = {
  params: {
    type: "object",
    required: ["studentId", ...recordParams.required],
    properties: { studentId: uuid, ...recordParams.properties },
  },
} as const;

const commentSchema = {
  params: {
    type: "object",
    required: ["studentId", ...commentIdParams.required],
    properties: { studentId: uuid, ...commentIdParams.properties },
  },
} as const;

const NOTES: CommentTarget = { kind: "notes" };

/**
 * A coach's comment threads with a linked student: the notes need a live
 * link, a record thread an active grant. Reading a record thread is logged
 * like any other read of the student's data; the notes are not.
 */
export const commentCoachRoutes =
  (deps: AppDeps): FastifyPluginAsync =>
  async (app) => {
    const { db, now } = deps;

    app.setErrorHandler(apiErrorHandler);

    const { coachOnly } = coachGuards(deps);
    const guarded = {
      onRequest: coachOnly.onRequest,
      // Role first: a non-coach gets 403 whatever else is wrong with the request.
      preValidation: coachOnly.preHandler,
    };
    const viewerOf = (req: {
      coachSessionUserId?: string;
      params: StudentParams;
    }): Viewer => ({
      role: "coach",
      coachUserId: req.coachSessionUserId as string,
      studentUserId: req.params.studentId,
    });

    const add = (
      reply: FastifyReply,
      viewer: Viewer,
      target: CommentTarget,
      input: CommentInput,
    ) => postComment(db, reply, viewer, target, input);

    app.get<{ Params: StudentParams }>(
      "/coach/students/:studentId/notes",
      { ...guarded, schema: { params: studentParams } },
      async (req, reply) => {
        const result = await readThread(db, viewerOf(req), NOTES, now());
        if (typeof result === "string") return sendDenied(reply, result);
        return result satisfies CommentThread;
      },
    );

    app.post<{ Params: StudentParams; Body: CommentInput }>(
      "/coach/students/:studentId/notes",
      { ...guarded, schema: { params: studentParams, body: commentBody } },
      async (req, reply) => add(reply, viewerOf(req), NOTES, req.body),
    );

    app.get<{ Params: RecordParams }>(
      "/coach/students/:studentId/comments/:kind/:targetId",
      { ...guarded, schema: recordSchema },
      async (req, reply) => {
        const target = targetOf(req.params);
        const clock = now();
        const result = await readThread(db, viewerOf(req), target, clock);
        if (typeof result === "string") return sendDenied(reply, result);
        // Logged after the read succeeded; a failed write fails the request.
        await logAccess(
          db,
          req.coachSessionUserId as string,
          req.params.studentId,
          `comments:${target.kind}:${req.params.targetId}`,
          clock,
        );
        return result satisfies CommentThread;
      },
    );

    app.post<{ Params: RecordParams; Body: CommentInput }>(
      "/coach/students/:studentId/comments/:kind/:targetId",
      { ...guarded, schema: { ...recordSchema, body: commentBody } },
      async (req, reply) =>
        add(reply, viewerOf(req), targetOf(req.params), req.body),
    );

    app.delete<{ Params: CommentParams }>(
      "/coach/students/:studentId/comments/:commentId",
      { ...guarded, schema: commentSchema },
      async (req, reply) => {
        const result = await deleteComment(
          db,
          viewerOf(req),
          req.params.commentId,
        );
        if (result !== "deleted") return sendDenied(reply, result);
        return reply.code(204).send();
      },
    );
  };
