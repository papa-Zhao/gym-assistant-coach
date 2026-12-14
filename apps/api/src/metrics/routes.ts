import {
  addDays,
  isValidMetric,
  taipeiDate,
  type ApiError,
  type BodyMetricsResponse,
  type MetricKey,
} from "@gac/shared";
import type { FastifyPluginAsync } from "fastify";
import { apiErrorHandler, bearerAuth } from "../http.js";
import type { AppDeps } from "../deps.js";
import { verifyActiveSession } from "../auth/session";
import { listMetrics, recordMetrics } from "./repo";

const KEYS: MetricKey[] = ["weightKg", "bodyFatPct", "waistCm"];

/** The `days` window shared with the coach's overview route. */
export const daysProperty = {
  type: "integer",
  enum: [7, 30, 90],
  default: 30,
} as const;

const querySchema = {
  querystring: {
    type: "object",
    additionalProperties: false,
    properties: {
      days: daysProperty,
      date: { type: "string", format: "date", pattern: "^[1-9][0-9]{3}-" },
    },
  },
} as const;

const todaySchema = {
  body: {
    type: "object",
    additionalProperties: false,
    minProperties: 1,
    properties: {
      weightKg: { type: "number" },
      bodyFatPct: { type: "number" },
      waistCm: { type: "number" },
    },
  },
} as const;

declare module "fastify" {
  interface FastifyRequest {
    metricsUserId?: string;
  }
}

export const metricsRoutes =
  (deps: AppDeps): FastifyPluginAsync =>
  async (app) => {
    const { db, sessionSecret, now } = deps;

    app.setErrorHandler(apiErrorHandler);

    const authenticate = bearerAuth(
      (token) => verifyActiveSession(db, sessionSecret, token),
      (req, { userId }) => {
        req.metricsUserId = userId;
      },
    );

    const window = async (
      userId: string,
      days: number,
    ): Promise<BodyMetricsResponse> => {
      const to = taipeiDate(now());
      const from = addDays(to, -(days - 1));
      return { from, to, points: await listMetrics(db, userId, from, to) };
    };

    app.get<{ Querystring: { days: number; date?: string } }>(
      "/body-metrics",
      { onRequest: authenticate, schema: querySchema },
      async (req, reply) => {
        const date = req.query.date;
        if (!date) return window(req.metricsUserId as string, req.query.days);
        if (date > taipeiDate(now()))
          return reply.code(400).send({ error: "bad_request" });
        return {
          from: date,
          to: date,
          points: await listMetrics(
            db,
            req.metricsUserId as string,
            date,
            date,
          ),
        };
      },
    );

    app.put<{
      Params: { date: string };
      Body: Partial<Record<MetricKey, number>>;
    }>(
      "/body-metrics/:date",
      {
        onRequest: authenticate,
        schema: {
          ...todaySchema,
          params: {
            type: "object",
            properties: {
              date: {
                anyOf: [
                  { const: "today" },
                  {
                    type: "string",
                    format: "date",
                    pattern: "^[1-9][0-9]{3}-",
                  },
                ],
              },
            },
          },
        },
      },
      async (req, reply) => {
        const entries: [MetricKey, number][] = [];
        for (const key of KEYS) {
          const value = req.body[key];
          if (value === undefined) continue;
          if (!isValidMetric(key, value)) {
            return reply
              .code(400)
              .send({ error: "bad_request" } satisfies ApiError);
          }
          entries.push([key, value]);
        }
        const userId = req.metricsUserId as string;
        const today = taipeiDate(now());
        const date = req.params.date === "today" ? today : req.params.date;
        if (date > today) return reply.code(400).send({ error: "bad_request" });
        await recordMetrics(db, userId, date, entries);
        if (req.params.date !== "today")
          return {
            from: date,
            to: date,
            points: await listMetrics(db, userId, date, date),
          };
        return window(userId, 30);
      },
    );
  };
