import type { CoachBooking, CoachBookingsResponse } from "@gac/shared";
import type { FastifyPluginAsync, FastifyReply } from "fastify";
import { coachGuards, err } from "../coach/guards";
import type { AppDeps } from "../deps.js";
import { apiErrorHandler } from "../http.js";
import {
  cancelByCoach,
  createCoachInvite,
  listCoachBookings,
  markScheduleSeen,
} from "./coach-repo";
import { sendBookingNotices } from "./notify";
import { INSTANT_PATTERN, isSlotStart } from "./slot-input";

// Fastify's Ajv strips extra properties; maxProperties rejects them first.
const inviteSchema = {
  body: {
    type: "object",
    required: ["studentUserId", "startsAt"],
    maxProperties: 2,
    additionalProperties: false,
    properties: {
      studentUserId: { type: "string", format: "uuid" },
      startsAt: { type: "string", maxLength: 40, pattern: INSTANT_PATTERN },
    },
  },
} as const;

const INSTANT_RE = new RegExp(INSTANT_PATTERN);

/**
 * The seen-up-to body is optional (older clients send none), and a Fastify body
 * schema rejects a missing body, so it is checked by hand: nothing, or exactly
 * `{ seenUpTo: <instant> }` (Ajv would silently strip any other key).
 */
function parseSeenUpTo(body: unknown): Date | undefined | null {
  if (body === undefined || body === null) return undefined;
  if (typeof body !== "object" || Array.isArray(body)) return null;
  const keys = Object.keys(body);
  if (keys.length !== 1 || keys[0] !== "seenUpTo") return null;
  const v = (body as { seenUpTo: unknown }).seenUpTo;
  if (typeof v !== "string" || v.length > 40 || !INSTANT_RE.test(v)) {
    return null;
  }
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

const idSchema = {
  params: {
    type: "object",
    required: ["id"],
    properties: { id: { type: "string", format: "uuid" } },
  },
} as const;

export const coachBookingRoutes =
  (deps: AppDeps): FastifyPluginAsync =>
  async (app) => {
    const { db, now } = deps;
    app.setErrorHandler(apiErrorHandler);
    const { coachOnly } = coachGuards(deps);
    const userId = (req: { coachSessionUserId?: string }) =>
      req.coachSessionUserId as string;

    app.get(
      "/coach/bookings",
      coachOnly,
      async (req): Promise<CoachBookingsResponse> =>
        listCoachBookings(db, userId(req), now()),
    );

    app.post(
      "/coach/schedule-seen",
      coachOnly,
      async (req, reply): Promise<FastifyReply> => {
        const upTo = parseSeenUpTo(req.body);
        if (upTo === null) return err(reply, 400, "bad_request");
        await markScheduleSeen(db, userId(req), now(), upTo);
        return reply.code(204).send();
      },
    );

    app.post<{ Body: { studentUserId: string; startsAt: string } }>(
      "/coach/bookings",
      { ...coachOnly, schema: inviteSchema },
      async (req, reply): Promise<CoachBooking | FastifyReply> => {
        if (!isSlotStart(req.body.startsAt)) {
          return err(reply, 400, "bad_request");
        }
        const result = await createCoachInvite(
          db,
          userId(req),
          req.body.studentUserId,
          req.body.startsAt,
          now(),
        );
        if (result.ok) {
          const { booking, coachName } = result;
          await sendBookingNotices(
            deps,
            [
              {
                recipientUserId: booking.studentUserId,
                notice: {
                  event: "invited",
                  kind: "invite",
                  reason: "action",
                  coachName,
                  studentName: booking.studentName,
                  otherName: coachName,
                  startsAt: booking.startsAt,
                  endsAt: booking.endsAt,
                  expiresAt: booking.expiresAt,
                },
              },
            ],
            req.log,
          );
          return reply.code(201).send(booking);
        }
        const reason = result.reason;
        switch (reason) {
          case "not_student":
            return err(reply, 404, "not_found");
          case "out_of_range":
            return err(reply, 400, "bad_request");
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
      "/coach/bookings/:id",
      { ...coachOnly, schema: idSchema },
      async (req, reply) => {
        const result = await cancelByCoach(
          db,
          userId(req),
          req.params.id,
          now(),
        );
        if (result.result === "not_found") return err(reply, 404, "not_found");
        const { booking, prior } = result;
        await sendBookingNotices(
          deps,
          [
            {
              recipientUserId: booking.studentUserId,
              notice: {
                event: "cancelled",
                kind: prior === "pending" ? "withdrawn" : "cancelled",
                reason: "action",
                coachName: booking.coachName,
                studentName: booking.studentName,
                otherName: booking.coachName,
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
  };
