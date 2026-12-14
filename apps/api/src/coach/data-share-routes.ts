import type { DataShareInput, DataShareStatus } from "@gac/shared";
import type { FastifyPluginAsync, FastifyReply } from "fastify";
import type { AppDeps } from "../deps.js";
import { apiErrorHandler } from "../http.js";
import { getDataShare, setDataShare } from "./data-share-repo";
import { bindingSchema } from "./binding-schema";
import { coachGuards, err } from "./guards";

const dataShareSchema = {
  body: {
    type: "object",
    required: ["granted", "binding"],
    // maxProperties rejects extras; additionalProperties alone only strips.
    maxProperties: 2,
    additionalProperties: false,
    // No `type`: Fastify's Ajv would coerce "true", 1 or null into a boolean,
    // and consent must only change on a real one.
    properties: { binding: bindingSchema, granted: { enum: [true, false] } },
  },
} as const;

/** The student's own consent toggle; any signed-in user, no coach role. */
export const dataShareRoutes =
  (deps: AppDeps): FastifyPluginAsync =>
  async (app) => {
    const { db, now } = deps;

    app.setErrorHandler(apiErrorHandler);

    const { authenticate } = coachGuards(deps);

    app.get(
      "/my-coach/data-share",
      { onRequest: authenticate },
      async (req): Promise<DataShareStatus> =>
        getDataShare(db, req.coachSessionUserId as string),
    );

    app.put<{ Body: DataShareInput }>(
      "/my-coach/data-share",
      { onRequest: authenticate, schema: dataShareSchema },
      async (req, reply): Promise<DataShareStatus | FastifyReply> => {
        const status = await setDataShare(
          db,
          req.coachSessionUserId as string,
          req.body.granted,
          now(),
          req.body.binding,
        );
        return status ?? err(reply, 404, "not_found");
      },
    );
  };
