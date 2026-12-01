import type {
  ApiError,
  DataExport,
  LiffAuthResponse,
  MeResponse,
} from "@gac/shared";
import type { FastifyPluginAsync, FastifyReply } from "fastify";
import { apiErrorHandler, bearerAuth } from "../http.js";
import { cancelNotice, sendBookingNotices } from "../bookings/notify";
import { exportUserData } from "../users/export";
import type { AppDeps } from "../deps.js";
import {
  findById,
  findByLineUserId,
  hasCurrentConsent,
  requestAccountDeletion,
  updateDisplayName,
} from "../users/repo";
import {
  issueSession,
  SESSION_TTL_SECONDS,
  verifyActiveSession,
} from "./session";

const liffSchema = {
  body: {
    type: "object",
    required: ["idToken"],
    additionalProperties: false,
    properties: { idToken: { type: "string", minLength: 1, maxLength: 4096 } },
  },
} as const;

declare module "fastify" {
  interface FastifyRequest {
    sessionUserId?: string;
  }
}

export const authRoutes =
  (deps: AppDeps): FastifyPluginAsync =>
  async (app) => {
    const { db, verifyLineIdToken, sessionSecret, now } = deps;

    app.setErrorHandler(apiErrorHandler);

    app.post<{ Body: { idToken: string } }>(
      "/auth/liff",
      { schema: liffSchema },
      async (req, reply) => {
        let profile;
        try {
          profile = await verifyLineIdToken(req.body.idToken);
        } catch {
          return reply
            .code(401)
            .send({ error: "unauthorized" } satisfies ApiError);
        }
        const user = await findByLineUserId(db, profile.sub);
        if (!user || !(await hasCurrentConsent(db, user.id))) {
          return reply
            .code(403)
            .send({ error: "consent_required" } satisfies ApiError);
        }
        if (profile.name !== null) {
          await updateDisplayName(db, user.id, profile.name);
        }
        const accessToken = await issueSession(sessionSecret, user.id);
        return {
          accessToken,
          expiresIn: SESSION_TTL_SECONDS,
          displayName: profile.name ?? user.displayName ?? "",
        } satisfies LiffAuthResponse;
      },
    );

    const authenticate = bearerAuth(
      (token) => verifyActiveSession(db, sessionSecret, token),
      (req, { userId }) => {
        req.sessionUserId = userId;
      },
    );

    app.get(
      "/me",
      { onRequest: authenticate },
      async (req, reply): Promise<MeResponse | FastifyReply> => {
        const user = req.sessionUserId
          ? await findById(db, req.sessionUserId)
          : null;
        if (!user) {
          return reply
            .code(401)
            .send({ error: "unauthorized" } satisfies ApiError);
        }
        return {
          displayName: user.displayName ?? "",
          role: user.role,
          isAdmin: user.isAdmin,
        };
      },
    );

    app.get(
      "/me/export",
      { onRequest: authenticate },
      async (req): Promise<DataExport> =>
        exportUserData(db, req.sessionUserId as string, now()),
    );

    app.delete("/me", { onRequest: authenticate }, async (req, reply) => {
      const userId = req.sessionUserId as string;
      const cancelled = await requestAccountDeletion(db, userId, now());
      // Only the other side hears about it; the deleted user gets no push.
      await sendBookingNotices(
        deps,
        cancelled.map((b) => {
          const byCoach = b.coachUserId === userId;
          return {
            recipientUserId: byCoach ? b.studentUserId : b.coachUserId,
            notice: cancelNotice(
              b,
              "deleted",
              byCoach ? b.coachName : b.studentName,
            ),
          };
        }),
        req.log,
      );
      return reply.code(204).send();
    });
  };
