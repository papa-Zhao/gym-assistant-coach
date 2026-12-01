import {
  COACH_APPLICATION_LIMITS as LIMITS,
  type AdminCoachApplicationsResponse,
  type CoachApplicationInput,
  type CoachApplicationResponse,
} from "@gac/shared";
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import { verifyActiveSession } from "../auth/session";
import { err } from "../coach/guards";
import type { AppDeps } from "../deps.js";
import { apiErrorHandler, bearerAuth } from "../http.js";
import { sendCoachApplicationNotice } from "./notify";
import {
  getApplication,
  isAdmin,
  listPending,
  reviewApplication,
  submitApplication,
} from "./repo";

declare module "fastify" {
  interface FastifyRequest {
    applicationUserId?: string;
  }
}

/** Generous raw bound; the real limits are checked after trimming. */
const RAW_MAX = 2000;
const rawString = { type: "string", maxLength: RAW_MAX } as const;

const submitSchema = {
  body: {
    type: "object",
    required: ["fullName", "gym", "intro"],
    // Fastify's Ajv strips extra properties instead of failing; maxProperties rejects them.
    maxProperties: 3,
    additionalProperties: false,
    properties: { fullName: rawString, gym: rawString, intro: rawString },
  },
} as const;

const userIdParams = {
  type: "object",
  required: ["userId"],
  properties: { userId: { type: "string", format: "uuid" } },
} as const;

const approveSchema = {
  params: userIdParams,
  body: {
    type: "object",
    required: ["submittedAt"],
    maxProperties: 1,
    additionalProperties: false,
    properties: { submittedAt: { type: "string", format: "date-time" } },
  },
} as const;

const rejectSchema = {
  params: userIdParams,
  body: {
    type: "object",
    required: ["submittedAt"],
    maxProperties: 2,
    additionalProperties: false,
    properties: {
      submittedAt: { type: "string", format: "date-time" },
      reason: { type: ["string", "null"], maxLength: RAW_MAX },
    },
  },
} as const;

/** Trimmed text within `max` code points and not empty, else null. */
function clean(value: string, max: number): string | null {
  const s = value.trim();
  return s.length > 0 && [...s].length <= max ? s : null;
}

export const coachApplicationRoutes =
  (deps: AppDeps): FastifyPluginAsync =>
  async (app) => {
    const { db, now } = deps;

    app.setErrorHandler(apiErrorHandler);

    const authenticate = bearerAuth(
      (token) => verifyActiveSession(db, deps.sessionSecret, token),
      (req, { userId }) => {
        req.applicationUserId = userId;
      },
    );
    const requireAdmin = async (req: FastifyRequest, reply: FastifyReply) => {
      if (!(await isAdmin(db, req.applicationUserId as string)))
        return err(reply, 403, "not_allowed");
    };
    const adminOnly = { onRequest: authenticate, preHandler: requireAdmin };

    app.get(
      "/coach-application",
      { onRequest: authenticate },
      async (req): Promise<CoachApplicationResponse> =>
        getApplication(db, req.applicationUserId as string),
    );

    app.put<{ Body: CoachApplicationInput }>(
      "/coach-application",
      { onRequest: authenticate, schema: submitSchema },
      async (req, reply): Promise<CoachApplicationResponse | FastifyReply> => {
        const userId = req.applicationUserId as string;
        const fullName = clean(req.body.fullName, LIMITS.fullName);
        const gym = clean(req.body.gym, LIMITS.gym);
        const intro = clean(req.body.intro, LIMITS.intro);
        if (fullName === null || gym === null || intro === null)
          return err(reply, 400, "bad_request");
        const ok = await submitApplication(
          db,
          userId,
          { fullName, gym, intro },
          now(),
        );
        if (!ok) return err(reply, 409, "conflict");
        return getApplication(db, userId);
      },
    );

    app.get(
      "/admin/coach-applications",
      adminOnly,
      async (): Promise<AdminCoachApplicationsResponse> => ({
        applications: await listPending(db),
      }),
    );

    const review = async (
      req: FastifyRequest<{
        Params: { userId: string };
        Body: { submittedAt: string; reason?: string | null };
      }>,
      reply: FastifyReply,
      decision: "approved" | "rejected",
    ) => {
      let reason: string | null = null;
      if (decision === "rejected" && req.body.reason) {
        const trimmed = req.body.reason.trim();
        if ([...trimmed].length > LIMITS.rejectReason)
          return err(reply, 400, "bad_request");
        reason = trimmed.length > 0 ? trimmed : null;
      }
      const ok = await reviewApplication(db, {
        userId: req.params.userId,
        reviewerId: req.applicationUserId as string,
        submittedAt: new Date(req.body.submittedAt),
        decision,
        reason,
        now: now(),
      });
      if (!ok) return err(reply, 409, "conflict");
      await sendCoachApplicationNotice(
        deps,
        req.params.userId,
        { result: decision, reason },
        req.log,
      );
      return reply.code(204).send();
    };

    app.post<{
      Params: { userId: string };
      Body: { submittedAt: string };
    }>(
      "/admin/coach-applications/:userId/approve",
      { ...adminOnly, schema: approveSchema },
      (req, reply) => review(req, reply, "approved"),
    );

    app.post<{
      Params: { userId: string };
      Body: { submittedAt: string; reason?: string | null };
    }>(
      "/admin/coach-applications/:userId/reject",
      { ...adminOnly, schema: rejectSchema },
      (req, reply) => review(req, reply, "rejected"),
    );
  };
