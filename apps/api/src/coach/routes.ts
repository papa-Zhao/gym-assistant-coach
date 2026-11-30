import type {
  ApiError,
  CoachSettingsResponse,
  CoachStudentsResponse,
  JoinPreviewResponse,
  JoinResponse,
} from "@gac/shared";
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import { apiErrorHandler, bearerAuth } from "../http.js";
import type { AppDeps } from "../deps.js";
import { verifyActiveSession } from "../auth/session";
import {
  findInvite,
  getOrCreateCoachSettings,
  getUserRole,
  joinCoach,
  listStudents,
  rotateInviteCode,
  setSelfBooking,
  unlinkStudent,
} from "./repo";

const codeParams = {
  type: "object",
  required: ["code"],
  properties: { code: { type: "string", pattern: "^[A-Za-z0-9]{4,32}$" } },
} as const;

const settingsSchema = {
  body: {
    type: "object",
    required: ["selfBookingEnabled"],
    // Fastify's Ajv strips extra properties instead of failing on
    // additionalProperties; maxProperties is checked first and rejects them.
    maxProperties: 1,
    additionalProperties: false,
    properties: { selfBookingEnabled: { type: "boolean" } },
  },
} as const;

const unlinkSchema = {
  params: {
    type: "object",
    required: ["userId"],
    properties: { userId: { type: "string", format: "uuid" } },
  },
} as const;

const joinSchema = {
  params: codeParams,
  body: {
    type: ["object", "null"],
    maxProperties: 1,
    additionalProperties: false,
    properties: { replace: { type: "boolean" } },
  },
} as const;

declare module "fastify" {
  interface FastifyRequest {
    coachSessionUserId?: string;
  }
}

const err = (reply: FastifyReply, code: number, error: ApiError["error"]) =>
  reply.code(code).send({ error } satisfies ApiError);

export const coachRoutes =
  (deps: AppDeps): FastifyPluginAsync =>
  async (app) => {
    const { db, sessionSecret, now } = deps;

    app.setErrorHandler(apiErrorHandler);

    const authenticate = bearerAuth(
      (token) => verifyActiveSession(db, sessionSecret, token),
      (req, { userId }) => {
        req.coachSessionUserId = userId;
      },
    );

    const requireCoach = async (req: FastifyRequest, reply: FastifyReply) => {
      const role = await getUserRole(db, req.coachSessionUserId as string);
      if (role !== "coach") return err(reply, 403, "not_allowed");
    };
    const coachOnly = { onRequest: authenticate, preHandler: requireCoach };

    const settingsOf = async (userId: string): Promise<CoachSettingsResponse> =>
      getOrCreateCoachSettings(db, userId, now());

    app.get("/coach/settings", coachOnly, async (req) =>
      settingsOf(req.coachSessionUserId as string),
    );

    app.patch<{ Body: { selfBookingEnabled: boolean } }>(
      "/coach/settings",
      { ...coachOnly, schema: settingsSchema },
      async (req) => {
        const userId = req.coachSessionUserId as string;
        await setSelfBooking(db, userId, req.body.selfBookingEnabled, now());
        return settingsOf(userId);
      },
    );

    app.post("/coach/invite-code", coachOnly, async (req) => {
      const userId = req.coachSessionUserId as string;
      await rotateInviteCode(db, userId, now());
      return settingsOf(userId);
    });

    app.get(
      "/coach/students",
      coachOnly,
      async (req): Promise<CoachStudentsResponse> => {
        const rows = await listStudents(db, req.coachSessionUserId as string);
        return {
          students: rows.map((r) => ({
            ...r,
            linkedAt: r.linkedAt.toISOString(),
          })),
        };
      },
    );

    app.delete<{ Params: { userId: string } }>(
      "/coach/students/:userId",
      { ...coachOnly, schema: unlinkSchema },
      async (req, reply) => {
        const ended = await unlinkStudent(
          db,
          req.coachSessionUserId as string,
          req.params.userId,
          now(),
        );
        if (!ended) return err(reply, 404, "not_found");
        return reply.code(204).send();
      },
    );

    app.get<{ Params: { code: string } }>(
      "/join/:code",
      { onRequest: authenticate, schema: { params: codeParams } },
      async (req, reply): Promise<JoinPreviewResponse | FastifyReply> => {
        const userId = req.coachSessionUserId as string;
        const invite = await findInvite(db, req.params.code, userId);
        if (!invite) return err(reply, 404, "not_found");
        if (invite.coachUserId === userId)
          return err(reply, 403, "not_allowed");
        return {
          coachName: invite.coachName,
          currentCoachName: invite.currentCoachName,
          alreadyLinked: invite.alreadyLinked,
        };
      },
    );

    app.post<{ Params: { code: string }; Body: { replace?: boolean } | null }>(
      "/join/:code",
      { onRequest: authenticate, schema: joinSchema },
      async (req, reply): Promise<JoinResponse | FastifyReply> => {
        const result = await joinCoach(
          db,
          req.params.code,
          req.coachSessionUserId as string,
          req.body?.replace === true,
          now(),
        );
        switch (result) {
          case "not_found":
            return err(reply, 404, "not_found");
          case "self":
            return err(reply, 403, "not_allowed");
          case "needs_replace":
            return err(reply, 409, "conflict");
          default:
            return { result };
        }
      },
    );
  };
