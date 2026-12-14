import {
  COMMENT_LIMITS,
  type ApiError,
  type CoachBinding,
  type Comment,
  type CommentInput,
  type CommentTarget,
  type CommentThread,
  type StudentCommentsInbox,
  type StudentNotesResponse,
} from "@gac/shared";
import type { FastifyPluginAsync, FastifyReply } from "fastify";
import { bindingSchema } from "../coach/binding-schema";
import type { AppDeps } from "../deps.js";
import { apiErrorHandler } from "../http.js";
import type { Db } from "../users/repo";
import { workoutAuth } from "../workouts/http";
import {
  addComment,
  deleteComment,
  readStudentNotes,
  readThread,
  studentInbox,
  type Viewer,
} from "./repo";

/** The URL segment naming a record kind. */
export type RecordKind = "meals" | "sessions";

const uuid = { type: "string", format: "uuid" } as const;

export const recordParams = {
  type: "object",
  required: ["kind", "targetId"],
  properties: { kind: { enum: ["meals", "sessions"] }, targetId: uuid },
} as const;

export const commentIdParams = {
  type: "object",
  required: ["commentId"],
  properties: { commentId: uuid },
} as const;

// Fastify's Ajv strips extra properties instead of failing on
// additionalProperties; maxProperties is checked first and rejects them.
// The length is checked after trimming.
export const commentBody = {
  type: "object",
  required: ["body"],
  maxProperties: 1,
  additionalProperties: false,
  properties: { body: { type: "string" } },
} as const;

const studentCommentBody = {
  ...commentBody,
  required: ["body", "binding"],
  maxProperties: 2,
  properties: { ...commentBody.properties, binding: bindingSchema },
} as const;
type StudentInput = CommentInput & { binding: CoachBinding };

export const targetOf = (p: {
  kind: RecordKind;
  targetId: string;
}): CommentTarget =>
  p.kind === "meals"
    ? { kind: "meal", id: p.targetId }
    : { kind: "session", id: p.targetId };

/** The trimmed body, or null when it is blank or too long. */
export function trimBody(input: CommentInput): string | null {
  const body = input.body.trim();
  return body.length >= 1 && body.length <= COMMENT_LIMITS.bodyMax
    ? body
    : null;
}

export const sendDenied = (
  reply: FastifyReply,
  denied: "not_found" | "not_allowed",
) =>
  denied === "not_found"
    ? reply.code(404).send({ error: "not_found" } satisfies ApiError)
    : reply.code(403).send({ error: "not_allowed" } satisfies ApiError);

/** Validates, adds and answers 201 with the new comment. */
export async function postComment(
  db: Db,
  reply: FastifyReply,
  viewer: Viewer,
  target: CommentTarget,
  input: CommentInput & { binding?: CoachBinding },
) {
  const body = trimBody(input);
  if (body === null) {
    return reply.code(400).send({ error: "bad_request" } satisfies ApiError);
  }
  const result = await addComment(db, viewer, target, body, input.binding);
  if (typeof result === "string") return sendDenied(reply, result);
  return reply.code(201).send(result satisfies Comment);
}

const recordSchema = { params: recordParams } as const;
const NOTES: CommentTarget = { kind: "notes" };

/**
 * The signed-in user's comment threads as a student: every coach's comments
 * on their records, the notes grouped by coach. Writing needs the current
 * coach's link (notes) or grant (records); deleting one's own does not.
 */
export const commentStudentRoutes =
  (deps: AppDeps): FastifyPluginAsync =>
  async (app) => {
    const { db, sessionSecret, now } = deps;
    app.setErrorHandler(apiErrorHandler);
    const auth = { onRequest: workoutAuth(db, sessionSecret) };
    const viewerOf = (req: { workoutUserId?: string }): Viewer => ({
      role: "student",
      studentUserId: req.workoutUserId as string,
    });

    const add = (
      reply: FastifyReply,
      viewer: Viewer,
      target: CommentTarget,
      input: CommentInput,
    ) => postComment(db, reply, viewer, target, input);

    app.get("/comments", auth, async (req): Promise<StudentCommentsInbox> =>
      studentInbox(db, viewerOf(req).studentUserId),
    );

    app.get(
      "/comments/notes",
      auth,
      async (req): Promise<StudentNotesResponse> =>
        readStudentNotes(db, viewerOf(req).studentUserId, now()),
    );

    app.post<{ Body: StudentInput }>(
      "/comments/notes",
      { ...auth, schema: { body: studentCommentBody } },
      async (req, reply) => add(reply, viewerOf(req), NOTES, req.body),
    );

    app.get<{ Params: { kind: RecordKind; targetId: string } }>(
      "/comments/:kind/:targetId",
      { ...auth, schema: recordSchema },
      async (req, reply) => {
        const result = await readThread(
          db,
          viewerOf(req),
          targetOf(req.params),
          now(),
        );
        if (typeof result === "string") return sendDenied(reply, result);
        return result satisfies CommentThread;
      },
    );

    app.post<{
      Params: { kind: RecordKind; targetId: string };
      Body: StudentInput;
    }>(
      "/comments/:kind/:targetId",
      { ...auth, schema: { ...recordSchema, body: studentCommentBody } },
      async (req, reply) =>
        add(reply, viewerOf(req), targetOf(req.params), req.body),
    );

    app.delete<{ Params: { commentId: string } }>(
      "/comments/:commentId",
      { ...auth, schema: { params: commentIdParams } },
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
