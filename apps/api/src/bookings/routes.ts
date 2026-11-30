import type { MyBookingsResponse, StudentBooking } from "@gac/shared";
import type { FastifyPluginAsync, FastifyReply } from "fastify";
import { coachGuards, err } from "../coach/guards";
import type { AppDeps } from "../deps.js";
import { apiErrorHandler } from "../http.js";
import {
  cancelStudentBooking,
  createStudentBooking,
  listStudentBookings,
} from "./repo";

// ISO-8601 with an explicit offset; Date.parse alone also accepts "12345".
const INSTANT_PATTERN =
  "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}(:\\d{2}(\\.\\d+)?)?(Z|[+-]\\d{2}:\\d{2})$";

// Fastify's Ajv strips extra properties; maxProperties rejects them first.
const createSchema = {
  body: {
    type: "object",
    required: ["startsAt"],
    maxProperties: 1,
    additionalProperties: false,
    properties: {
      startsAt: { type: "string", maxLength: 40, pattern: INSTANT_PATTERN },
    },
  },
} as const;

const idSchema = {
  params: {
    type: "object",
    required: ["id"],
    properties: { id: { type: "string", format: "uuid" } },
  },
} as const;

/** Parseable, on a :00 or :30 mark, with no seconds or milliseconds. */
function isSlotStart(value: string): boolean {
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return false;
  const d = new Date(ms);
  return (
    (d.getUTCMinutes() === 0 || d.getUTCMinutes() === 30) &&
    d.getUTCSeconds() === 0 &&
    d.getUTCMilliseconds() === 0
  );
}

export const bookingRoutes =
  (deps: AppDeps): FastifyPluginAsync =>
  async (app) => {
    const { db, now } = deps;
    app.setErrorHandler(apiErrorHandler);
    const { authenticate } = coachGuards(deps);
    const userId = (req: { coachSessionUserId?: string }) =>
      req.coachSessionUserId as string;

    app.get(
      "/my-bookings",
      { onRequest: authenticate },
      async (req): Promise<MyBookingsResponse> =>
        listStudentBookings(db, userId(req), now()),
    );

    app.post<{ Body: { startsAt: string } }>(
      "/my-bookings",
      { onRequest: authenticate, schema: createSchema },
      async (req, reply): Promise<StudentBooking | FastifyReply> => {
        if (!isSlotStart(req.body.startsAt)) {
          return err(reply, 400, "bad_request");
        }
        const result = await createStudentBooking(
          db,
          userId(req),
          req.body.startsAt,
          now(),
        );
        if (result.ok) return reply.code(201).send(result.booking);
        const reason = result.reason;
        switch (reason) {
          case "no_coach":
          case "self_booking_off":
            return err(reply, 403, "not_allowed");
          case "slot_taken":
            return err(reply, 409, "slot_taken");
          default: {
            const _exhaustive: never = reason;
            return _exhaustive;
          }
        }
      },
    );

    app.delete<{ Params: { id: string } }>(
      "/my-bookings/:id",
      { onRequest: authenticate, schema: idSchema },
      async (req, reply) => {
        const result = await cancelStudentBooking(
          db,
          userId(req),
          req.params.id,
          now(),
        );
        if (result === "not_found") return err(reply, 404, "not_found");
        if (result === "too_late") return err(reply, 409, "too_late");
        return reply.code(204).send();
      },
    );
  };
