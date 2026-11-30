import {
  BOOKING_WINDOW_DAYS,
  MAX_RULES,
  type AddExceptionResponse,
  type ExceptionsResponse,
  type MyCoachAvailabilityResponse,
  type RulesResponse,
  type WeeklyRule,
  addDays,
  computeSlots,
  taipeiDate,
  taipeiInstant,
  timeOptions,
  validateRules,
} from "@gac/shared";
import type { FastifyPluginAsync, FastifyReply } from "fastify";
import { apiErrorHandler } from "../http.js";
import type { AppDeps } from "../deps.js";
import { coachGuards, err } from "./guards";
import {
  addException,
  deleteException,
  getBusy,
  getRules,
  getStudentCoach,
  getStudentHolding,
  listExceptions,
  replaceRules,
} from "./availability-repo";

const EXCEPTION_DAYS = 365;
const DATE_PATTERN = "^\\d{4}-\\d{2}-\\d{2}$";
const TIME_PATTERN = "^\\d{2}:\\d{2}$";

// Fastify's Ajv strips extra properties instead of failing on
// additionalProperties; maxProperties is checked first and rejects them.
const rulesSchema = {
  body: {
    type: "object",
    required: ["rules"],
    maxProperties: 1,
    additionalProperties: false,
    properties: {
      rules: {
        type: "array",
        maxItems: MAX_RULES,
        items: {
          type: "object",
          required: ["weekday", "startTime", "endTime"],
          maxProperties: 3,
          additionalProperties: false,
          properties: {
            weekday: { type: "integer", minimum: 0, maximum: 6 },
            startTime: { type: "string", pattern: TIME_PATTERN },
            endTime: { type: "string", pattern: TIME_PATTERN },
          },
        },
      },
    },
  },
} as const;

const exceptionSchema = {
  body: {
    type: "object",
    required: ["date"],
    // Either date alone or date with both times; maxProperties per branch
    // rejects extra fields (see rulesSchema).
    oneOf: [
      { maxProperties: 1 },
      { required: ["startTime", "endTime"], maxProperties: 3 },
    ],
    additionalProperties: false,
    properties: {
      date: { type: "string", pattern: DATE_PATTERN },
      startTime: { type: "string", pattern: TIME_PATTERN },
      endTime: { type: "string", pattern: TIME_PATTERN },
    },
  },
} as const;

const exceptionIdSchema = {
  params: {
    type: "object",
    required: ["id"],
    properties: { id: { type: "string", format: "uuid" } },
  },
} as const;

const rangeSchema = {
  querystring: {
    type: "object",
    required: ["from", "to"],
    properties: {
      from: { type: "string", pattern: DATE_PATTERN },
      to: { type: "string", pattern: DATE_PATTERN },
    },
  },
} as const;

const stepTimes = new Set(timeOptions());

/** A real calendar date, not just a matching shape (rejects 2026-13-45). */
const isRealDate = (date: string) =>
  Number.isFinite(taipeiInstant(date, "00:00")) &&
  taipeiDate(new Date(taipeiInstant(date, "00:00"))) === date;

export const availabilityRoutes =
  (deps: AppDeps): FastifyPluginAsync =>
  async (app) => {
    const { db, now } = deps;

    app.setErrorHandler(apiErrorHandler);

    const { authenticate, coachOnly } = coachGuards(deps);
    const bad = (reply: FastifyReply) => err(reply, 400, "bad_request");

    app.get(
      "/coach/availability/rules",
      coachOnly,
      async (req): Promise<RulesResponse> => ({
        rules: await getRules(db, req.coachSessionUserId as string),
        conflicts: [],
      }),
    );

    app.put<{ Body: { rules: WeeklyRule[] } }>(
      "/coach/availability/rules",
      { ...coachOnly, schema: rulesSchema },
      async (req, reply): Promise<RulesResponse | FastifyReply> => {
        const { rules } = req.body;
        if (validateRules(rules) !== "ok") return bad(reply);
        const conflicts = await replaceRules(
          db,
          req.coachSessionUserId as string,
          rules,
          now(),
        );
        return {
          rules: await getRules(db, req.coachSessionUserId as string),
          conflicts,
        };
      },
    );

    app.get(
      "/coach/availability/exceptions",
      coachOnly,
      async (req): Promise<ExceptionsResponse> => ({
        exceptions: await listExceptions(
          db,
          req.coachSessionUserId as string,
          taipeiDate(now()),
        ),
      }),
    );

    app.post<{ Body: { date: string; startTime?: string; endTime?: string } }>(
      "/coach/availability/exceptions",
      { ...coachOnly, schema: exceptionSchema },
      async (req, reply): Promise<AddExceptionResponse | FastifyReply> => {
        const { date, startTime, endTime } = req.body;
        const today = taipeiDate(now());
        if (
          !isRealDate(date) ||
          date < today ||
          date > addDays(today, EXCEPTION_DAYS)
        )
          return bad(reply);
        if ((startTime === undefined) !== (endTime === undefined))
          return bad(reply);
        if (startTime !== undefined && endTime !== undefined) {
          if (
            !stepTimes.has(startTime) ||
            !stepTimes.has(endTime) ||
            endTime <= startTime
          )
            return bad(reply);
        }
        return addException(
          db,
          req.coachSessionUserId as string,
          {
            date,
            startTime: startTime ?? null,
            endTime: endTime ?? null,
          },
          now(),
        );
      },
    );

    app.delete<{ Params: { id: string } }>(
      "/coach/availability/exceptions/:id",
      { ...coachOnly, schema: exceptionIdSchema },
      async (req, reply) => {
        const removed = await deleteException(
          db,
          req.coachSessionUserId as string,
          req.params.id,
        );
        if (!removed) return err(reply, 404, "not_found");
        return reply.code(204).send();
      },
    );

    app.get<{ Querystring: { from: string; to: string } }>(
      "/my-coach/availability",
      { onRequest: authenticate, schema: rangeSchema },
      async (
        req,
        reply,
      ): Promise<MyCoachAvailabilityResponse | FastifyReply> => {
        const { from, to } = req.query;
        const today = taipeiDate(now());
        if (
          !isRealDate(from) ||
          !isRealDate(to) ||
          from < today ||
          to > addDays(today, BOOKING_WINDOW_DAYS - 1) ||
          from > to
        )
          return bad(reply);

        const coach = await getStudentCoach(
          db,
          req.coachSessionUserId as string,
        );
        if (!coach) return { coach: null, slots: [] };
        const summary = {
          name: coach.coachName,
          selfBookingEnabled: coach.selfBookingEnabled,
        };
        if (!coach.selfBookingEnabled) return { coach: summary, slots: [] };

        const fromIso = new Date(taipeiInstant(from, "00:00")).toISOString();
        const toIso = new Date(taipeiInstant(to, "24:00")).toISOString();
        const studentUserId = req.coachSessionUserId as string;
        const [rules, exceptions, coachBusy, ownBusy] = await Promise.all([
          getRules(db, coach.coachUserId),
          listExceptions(db, coach.coachUserId, from),
          getBusy(db, coach.coachUserId, fromIso, toIso, now()),
          // Lessons with a former coach also take the student's time.
          getStudentHolding(db, studentUserId, fromIso, toIso, now()),
        ]);
        const busy = [...coachBusy, ...ownBusy];
        return {
          coach: summary,
          slots: computeSlots({
            rules,
            exceptions,
            busy,
            from,
            to,
            now: now(),
          }),
        };
      },
    );
  };
