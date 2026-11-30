import type { ApiError } from "@gac/shared";
import type { FastifyReply, FastifyRequest } from "fastify";
import { bearerAuth } from "../http.js";
import type { AppDeps } from "../deps.js";
import { verifyActiveSession } from "../auth/session";
import { getUserRole } from "./repo";

declare module "fastify" {
  interface FastifyRequest {
    coachSessionUserId?: string;
  }
}

export const err = (
  reply: FastifyReply,
  code: number,
  error: ApiError["error"],
) => reply.code(code).send({ error } satisfies ApiError);

/** Session auth plus the coach-only gate shared by every `/coach/*` route. */
export function coachGuards({ db, sessionSecret }: AppDeps) {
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
  return {
    authenticate,
    coachOnly: { onRequest: authenticate, preHandler: requireCoach },
  };
}
