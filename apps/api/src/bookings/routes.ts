import type { MyBookingsResponse, StudentBooking } from "@gac/shared";
import type { FastifyPluginAsync, FastifyReply } from "fastify";
import { coachGuards, err } from "../coach/guards";
import type { AppDeps } from "../deps.js";
import { apiErrorHandler } from "../http.js";
import {
  cancelStudentBooking,
  createStudentBooking,
  getStudentBooking,
  listStudentBookings,
  respondToInvite,
} from "./repo";
import { sendBookingNotices } from "./notify";
import { INSTANT_PATTERN, isSlotStart } from "./slot-input";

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
        if (result.result === "not_found") return err(reply, 404, "not_found");
        if (result.result === "too_late") return err(reply, 409, "too_late");
        const { booking } = result;
        await sendBookingNotices(
          deps,
          [
            {
              recipientUserId: booking.coachUserId,
              notice: {
                event: "cancelled",
                kind: "cancelled",
                reason: "action",
                coachName: booking.coachName,
                studentName: booking.studentName,
                otherName: booking.studentName,
                startsAt: booking.startsAt,
                endsAt: booking.endsAt,
                expiresAt: null,
              },
            },
          ],
          req.log,
        );
        return reply.code(204).send();
      },
    );

    for (const answer of ["accept", "decline"] as const) {
      // No body schema: the LIFF client sends these without a body.
      app.post<{ Params: { id: string } }>(
        `/my-bookings/:id/${answer}`,
        { onRequest: authenticate, schema: idSchema },
        async (req, reply): Promise<StudentBooking | FastifyReply> => {
          const result = await respondToInvite(
            db,
            userId(req),
            req.params.id,
            answer,
            now(),
          );
          if (result === "not_found") return err(reply, 404, "not_found");
          if (result === "invite_expired") {
            return err(reply, 409, "invite_expired");
          }
          const booking = await getStudentBooking(
            db,
            userId(req),
            req.params.id,
            now(),
          );
          return booking ?? err(reply, 404, "not_found");
        },
      );
    }
  };
