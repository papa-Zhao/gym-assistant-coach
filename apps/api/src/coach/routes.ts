import type {
  CoachSettingsResponse,
  CoachStudentsResponse,
  JoinPreviewResponse,
  JoinResponse,
} from "@gac/shared";
import type { FastifyPluginAsync, FastifyReply } from "fastify";
import { apiErrorHandler } from "../http.js";
import { cancelNotice, sendBookingNotices } from "../bookings/notify";
import { coachUnreadByStudent } from "../comments/repo";
import type { AppDeps } from "../deps.js";
import { coachGuards, err } from "./guards";
import {
  findInvite,
  getOrCreateCoachSettings,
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

export const coachRoutes =
  (deps: AppDeps): FastifyPluginAsync =>
  async (app) => {
    const { db, now } = deps;

    app.setErrorHandler(apiErrorHandler);

    const { authenticate, coachOnly } = coachGuards(deps);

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
        const coachUserId = req.coachSessionUserId as string;
        const [rows, unread] = await Promise.all([
          listStudents(db, coachUserId),
          coachUnreadByStudent(db, coachUserId),
        ]);
        return {
          students: rows.map((r) => ({
            ...r,
            linkedAt: r.linkedAt.toISOString(),
            unreadComments: unread.get(r.userId) ?? 0,
          })),
        };
      },
    );

    app.delete<{ Params: { userId: string } }>(
      "/coach/students/:userId",
      { ...coachOnly, schema: unlinkSchema },
      async (req, reply) => {
        const withdrawn = await unlinkStudent(
          db,
          req.coachSessionUserId as string,
          req.params.userId,
          now(),
        );
        if (!withdrawn) return err(reply, 404, "not_found");
        await sendBookingNotices(
          deps,
          withdrawn.map((b) => ({
            recipientUserId: b.studentUserId,
            notice: cancelNotice(b, "action", b.coachName),
          })),
          req.log,
        );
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
        const { result, withdrawn } = await joinCoach(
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
            // The old coach hears about invites the switch withdrew.
            await sendBookingNotices(
              deps,
              withdrawn.map((b) => ({
                recipientUserId: b.coachUserId,
                notice: cancelNotice(b, "switched", b.studentName),
              })),
              req.log,
            );
            return { result };
        }
      },
    );
  };
