import {
  CARDIO_LIMITS,
  SET_LIMITS,
  taipeiDate,
  weekRange,
  type ActiveSession,
  type ApiError,
  WORKOUT_HISTORY_PAGE_SIZE,
  type FinishSummary,
  type WeekStats,
  type PastWorkout,
  type WorkoutAdviceResponse,
  type WorkoutHistoryPage,
} from "@gac/shared";
import type { FastifyPluginAsync } from "fastify";
import { apiErrorHandler } from "../http.js";
import type { AppDeps } from "../deps.js";
import { deadline } from "../notify/deadline";
import { threadSummaries } from "../comments/repo";
import { findLineUserId } from "../users/repo";
import {
  addItem,
  deleteCardio,
  deleteSet,
  discardSession,
  removeItem,
  finishSession,
  getActiveSession,
  listFinishedSessions,
  recordPastWorkout,
  markNotified,
  sessionTemplateName,
  startSession,
  upsertCardio,
  upsertSet,
  weekStats,
} from "./repo";
import { WorkoutError } from "./repo";
import { canUseWorkoutAiAdvice } from "./ai-advice-access";
import { requestWorkoutAdvice } from "./advice";
import { badRequest, sendWorkoutError, workoutAuth } from "./http";

const DEFAULT_NOTIFY_TIMEOUT_MS = 5000;

const uuid = { type: "string", format: "uuid" } as const;
const index = { type: "integer", minimum: 1, maximum: 1000 } as const;

const range = (r: { min: number; max: number }, type = "number") =>
  ({ type, minimum: r.min, maximum: r.max }) as const;

/** The `before` cursor shared with the coach's workouts route. */
export const beforeProperty = { type: "string", format: "date-time" } as const;

const dateProperty = {
  type: "string",
  format: "date",
  pattern: "^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}$",
} as const;
const pastSchema = {
  body: {
    type: "object",
    additionalProperties: false,
    required: ["date", "startTime", "durationMin", "entries"],
    properties: {
      date: dateProperty,
      startTime: { type: "string", pattern: "^([01][0-9]|2[0-3]):[0-5][0-9]$" },
      durationMin: { type: "integer", minimum: 1, maximum: 1440 },
      entries: {
        type: "array",
        minItems: 1,
        maxItems: 200,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["exerciseId", "kind"],
          properties: {
            exerciseId: uuid,
            kind: { type: "string", enum: ["strength", "cardio"] },
            weightKg: range(SET_LIMITS.weightKg),
            reps: range(SET_LIMITS.reps, "integer"),
            durationMin: range(CARDIO_LIMITS.durationMin, "integer"),
          },
        },
      },
    },
  },
} as const;
const historySchema = {
  querystring: {
    type: "object",
    additionalProperties: false,
    properties: { before: beforeProperty, date: dateProperty },
  },
} as const;

const startSchema = {
  body: {
    type: ["object", "null"],
    additionalProperties: false,
    properties: { templateId: uuid },
  },
} as const;

const idSchema = {
  params: {
    type: "object",
    required: ["id"],
    properties: { id: uuid },
  },
} as const;

const itemSchema = {
  ...idSchema,
  body: {
    type: "object",
    additionalProperties: false,
    required: ["exerciseId"],
    properties: { exerciseId: uuid },
  },
} as const;

const removeItemSchema = {
  params: {
    type: "object",
    required: ["id", "exerciseId"],
    properties: { id: uuid, exerciseId: uuid },
  },
} as const;

const setSchema = {
  ...idSchema,
  body: {
    type: "object",
    additionalProperties: false,
    required: ["exerciseId", "setIndex", "reps", "weightKg"],
    properties: {
      exerciseId: uuid,
      setIndex: index,
      reps: range(SET_LIMITS.reps, "integer"),
      weightKg: range(SET_LIMITS.weightKg),
      rpe: range(SET_LIMITS.rpe),
      restSec: range(SET_LIMITS.restSec, "integer"),
    },
  },
} as const;

const cardioSchema = {
  ...idSchema,
  body: {
    type: "object",
    additionalProperties: false,
    required: ["exerciseId", "entryIndex", "durationMin"],
    properties: {
      exerciseId: uuid,
      entryIndex: index,
      durationMin: range(CARDIO_LIMITS.durationMin, "integer"),
      distanceKm: range(CARDIO_LIMITS.distanceKm),
      inclinePct: range(CARDIO_LIMITS.inclinePct),
      speedKmh: range(CARDIO_LIMITS.speedKmh),
      level: range(CARDIO_LIMITS.level, "integer"),
    },
  },
} as const;

const deleteSetSchema = {
  params: {
    type: "object",
    required: ["id", "exerciseId", "setIndex"],
    properties: { id: uuid, exerciseId: uuid, setIndex: index },
  },
} as const;

const deleteCardioSchema = {
  params: {
    type: "object",
    required: ["id", "exerciseId", "entryIndex"],
    properties: { id: uuid, exerciseId: uuid, entryIndex: index },
  },
} as const;

/** True when `v` has at most `places` decimal places. */
const hasPlaces = (v: number, places: number): boolean => {
  const f = 10 ** places;
  return Math.round(v * f) / f === v;
};

const isHalfStep = (v: number): boolean => Number.isInteger(v * 2);

export const sessionRoutes =
  (deps: AppDeps): FastifyPluginAsync =>
  async (app) => {
    const { db, sessionSecret, now, notifyWorkoutFinished, workoutAdvisor } =
      deps;
    const notifyTimeoutMs = deps.notifyTimeoutMs ?? DEFAULT_NOTIFY_TIMEOUT_MS;
    const canUseAiAdvice = deps.canUseWorkoutAiAdvice ?? canUseWorkoutAiAdvice;
    app.setErrorHandler(apiErrorHandler);
    const authenticate = workoutAuth(db, sessionSecret);
    const auth = { onRequest: authenticate };
    const uid = (req: { workoutUserId?: string }) =>
      req.workoutUserId as string;

    app.get(
      "/workouts/active",
      auth,
      async (req): Promise<ActiveSession | null> =>
        getActiveSession(db, uid(req), taipeiDate(now())),
    );

    app.get("/workouts/week", auth, async (req): Promise<WeekStats> => {
      const { from, to } = weekRange(taipeiDate(now()));
      return weekStats(db, uid(req), from, to);
    });

    app.post<{ Body: PastWorkout }>(
      "/workouts/history",
      { ...auth, schema: pastSchema },
      async (req, reply) => {
        const input = req.body;
        const clock = now();
        const startedAt = new Date(`${input.date}T${input.startTime}:00+08:00`);
        const endedAt = new Date(
          startedAt.getTime() + input.durationMin * 60000,
        );
        if (
          input.date >= taipeiDate(clock) ||
          !Number.isFinite(endedAt.getTime()) ||
          endedAt > clock
        )
          return badRequest(reply);
        let minutes = 0;
        for (const e of input.entries) {
          if (e.kind === "strength") {
            if (
              e.weightKg === undefined ||
              e.reps === undefined ||
              !hasPlaces(e.weightKg, 1) ||
              "durationMin" in e
            )
              return badRequest(reply);
          } else {
            if (e.durationMin === undefined || "weightKg" in e || "reps" in e)
              return badRequest(reply);
            minutes += e.durationMin;
          }
        }
        if (minutes > input.durationMin) return badRequest(reply);
        try {
          return reply
            .code(201)
            .send(
              await recordPastWorkout(db, uid(req), input, startedAt, endedAt),
            );
        } catch (err) {
          return sendWorkoutError(reply, err);
        }
      },
    );
    app.get<{ Querystring: { before?: string; date?: string } }>(
      "/workouts/history",
      { ...auth, schema: historySchema },
      async (req): Promise<WorkoutHistoryPage> => {
        const userId = uid(req);
        const page = await listFinishedSessions(db, userId, {
          limit: WORKOUT_HISTORY_PAGE_SIZE,
          ...(req.query.date ? { date: req.query.date } : {}),
          ...(req.query.before ? { before: new Date(req.query.before) } : {}),
        });
        const comments = await threadSummaries(
          db,
          { role: "student", studentUserId: userId },
          "session",
          page.entries.map((e) => e.id),
        );
        return { ...page, comments };
      },
    );

    app.post<{ Body: { templateId?: string } | null }>(
      "/workouts",
      { ...auth, schema: startSchema },
      async (req, reply) => {
        try {
          return await startSession(
            db,
            uid(req),
            taipeiDate(now()),
            req.body?.templateId,
          );
        } catch (err) {
          return sendWorkoutError(reply, err);
        }
      },
    );

    app.post<{ Params: { id: string }; Body: { exerciseId: string } }>(
      "/workouts/:id/items",
      { ...auth, schema: itemSchema },
      async (req, reply) => {
        try {
          return await addItem(
            db,
            uid(req),
            req.params.id,
            req.body.exerciseId,
          );
        } catch (err) {
          return sendWorkoutError(reply, err);
        }
      },
    );

    app.delete<{ Params: { id: string; exerciseId: string } }>(
      "/workouts/:id/items/:exerciseId",
      { ...auth, schema: removeItemSchema },
      async (req, reply) => {
        try {
          return await removeItem(
            db,
            uid(req),
            req.params.id,
            req.params.exerciseId,
          );
        } catch (err) {
          // A finished session is as good as gone for this route.
          if (err instanceof WorkoutError && err.code === "session_finished") {
            return reply
              .code(404)
              .send({ error: "not_found" } satisfies ApiError);
          }
          return sendWorkoutError(reply, err);
        }
      },
    );

    app.put<{
      Params: { id: string };
      Body: {
        exerciseId: string;
        setIndex: number;
        reps: number;
        weightKg: number;
        rpe?: number;
        restSec?: number;
      };
    }>(
      "/workouts/:id/sets",
      { ...auth, schema: setSchema },
      async (req, reply) => {
        const { exerciseId, setIndex, reps, weightKg, rpe, restSec } = req.body;
        if (
          !hasPlaces(weightKg, 1) ||
          (rpe !== undefined && !isHalfStep(rpe))
        ) {
          return badRequest(reply);
        }
        try {
          return await upsertSet(db, uid(req), req.params.id, exerciseId, {
            setIndex,
            reps,
            weightKg,
            ...(rpe === undefined ? {} : { rpe }),
            ...(restSec === undefined ? {} : { restSec }),
          });
        } catch (err) {
          return sendWorkoutError(reply, err);
        }
      },
    );

    app.delete<{
      Params: { id: string; exerciseId: string; setIndex: number };
    }>(
      "/workouts/:id/sets/:exerciseId/:setIndex",
      { ...auth, schema: deleteSetSchema },
      async (req, reply) => {
        try {
          return await deleteSet(
            db,
            uid(req),
            req.params.id,
            req.params.exerciseId,
            req.params.setIndex,
          );
        } catch (err) {
          return sendWorkoutError(reply, err);
        }
      },
    );

    app.put<{
      Params: { id: string };
      Body: {
        exerciseId: string;
        entryIndex: number;
        durationMin: number;
        distanceKm?: number;
        inclinePct?: number;
        speedKmh?: number;
        level?: number;
      };
    }>(
      "/workouts/:id/cardio",
      { ...auth, schema: cardioSchema },
      async (req, reply) => {
        const { exerciseId, ...entry } = req.body;
        if (
          (entry.distanceKm !== undefined && !hasPlaces(entry.distanceKm, 2)) ||
          (entry.inclinePct !== undefined && !hasPlaces(entry.inclinePct, 1)) ||
          (entry.speedKmh !== undefined && !hasPlaces(entry.speedKmh, 1))
        ) {
          return badRequest(reply);
        }
        try {
          return await upsertCardio(
            db,
            uid(req),
            req.params.id,
            exerciseId,
            entry,
          );
        } catch (err) {
          return sendWorkoutError(reply, err);
        }
      },
    );

    app.delete<{
      Params: { id: string; exerciseId: string; entryIndex: number };
    }>(
      "/workouts/:id/cardio/:exerciseId/:entryIndex",
      { ...auth, schema: deleteCardioSchema },
      async (req, reply) => {
        try {
          return await deleteCardio(
            db,
            uid(req),
            req.params.id,
            req.params.exerciseId,
            req.params.entryIndex,
          );
        } catch (err) {
          return sendWorkoutError(reply, err);
        }
      },
    );

    app.delete<{ Params: { id: string } }>(
      "/workouts/:id",
      { ...auth, schema: idSchema },
      async (req, reply) => {
        try {
          await discardSession(db, uid(req), req.params.id);
          return reply.code(204).send();
        } catch (err) {
          return sendWorkoutError(reply, err);
        }
      },
    );

    app.post<{ Params: { id: string } }>(
      "/workouts/:id/finish",
      { ...auth, schema: idSchema },
      async (req, reply): Promise<FinishSummary | undefined> => {
        const userId = uid(req);
        const sessionId = req.params.id;
        let summary: FinishSummary;
        try {
          const finished = await finishSession(db, userId, sessionId, {
            requireContent: true,
          });
          summary = {
            ...finished,
            aiAdviceAvailable: await canUseAiAdvice({ db }, userId),
          };
        } catch (err) {
          sendWorkoutError(reply, err);
          return;
        }
        let clear = () => {};
        try {
          const lineUserId = await findLineUserId(db, userId);
          if (lineUserId) {
            const templateName = await sessionTemplateName(
              db,
              userId,
              sessionId,
            );
            const limit = deadline(notifyTimeoutMs);
            clear = limit.clear;
            await Promise.race([
              notifyWorkoutFinished(lineUserId, summary, templateName),
              limit.promise,
            ]);
            await markNotified(db, sessionId);
            summary = { ...summary, notified: true };
          }
        } catch (err) {
          // Name only: messages could carry user data or tokens.
          req.log.warn(
            { err: { name: err instanceof Error ? err.name : "unknown" } },
            "workout notify failed",
          );
        } finally {
          clear();
        }
        return summary;
      },
    );

    app.post<{ Params: { id: string } }>(
      "/workouts/:id/advice",
      { ...auth, schema: idSchema },
      async (req, reply): Promise<WorkoutAdviceResponse | undefined> => {
        const userId = uid(req);
        if (!(await canUseAiAdvice({ db }, userId))) {
          return reply
            .code(403)
            .send({ error: "not_allowed" } satisfies ApiError);
        }
        try {
          return await requestWorkoutAdvice(
            { db, advisor: workoutAdvisor, now },
            userId,
            req.params.id,
          );
        } catch (err) {
          // Specific codes here only; other routes keep the generic conflict.
          if (
            err instanceof WorkoutError &&
            (err.code === "not_finished" || err.code === "too_old")
          ) {
            return reply.code(409).send({ error: err.code } satisfies ApiError);
          }
          return sendWorkoutError(reply, err);
        }
      },
    );
  };
