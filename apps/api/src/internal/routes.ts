import {
  ASK_MAX_CHARS,
  MEAL_PHOTO_MAX_BYTES,
  MEAL_TYPES,
  isValidMetric,
  roundMetric,
  taipeiDate,
  type ApiError,
  type AskResponse,
  type MetricKey,
  type Meal,
  type MealType,
  type MetricRecordedResponse,
  type SaveProgramDayResponse,
  type TodayResponse,
} from "@gac/shared";
import {
  beginEvent,
  finishEvent,
  claimFor,
  commitTo,
  webhookWrite,
  eventClaimSchema,
  PendingWebhook,
  InactiveWebhook,
  type EventClaim,
} from "./webhook-events.js";
import type { FastifyPluginAsync } from "fastify";
import { apiErrorHandler, bearerAuth } from "../http.js";
import type { AppDeps } from "../deps.js";
import { endConversation } from "../ask/repo";
import { askCoach } from "../ask/service";
import { saveProgramDay } from "../ask/programs";
import { confirmMeal, consumedOn, setMealType } from "../meals/repo";
import { logMealFromPhoto } from "../meals/photo";
import { logMealFromText } from "../meals/text";
import { todayWorkoutSummary } from "../workouts/repo";
import { formatWorkoutSummary } from "../workouts/summary";
import { previousMetric, recordMetric } from "../metrics/repo";
import { getProfile } from "../profile/repo";
import {
  findByLineUserId,
  markUnfollowed,
  recordConsent,
  syncUser,
} from "../users/repo";

const lineUserId = { type: "string", pattern: "^U[0-9a-f]{32}$" } as const;

const syncSchema = {
  body: {
    type: "object",
    required: ["lineUserId"],
    additionalProperties: false,
    properties: {
      lineUserId,
      displayName: { type: ["string", "null"], maxLength: 200 },
    },
  },
} as const;

const consentSchema = {
  body: {
    type: "object",
    required: ["lineUserId", "version"],
    additionalProperties: false,
    properties: { lineUserId, version: { type: "string", maxLength: 32 } },
  },
} as const;

const unfollowSchema = {
  body: {
    type: "object",
    required: ["lineUserId"],
    additionalProperties: false,
    properties: { lineUserId },
  },
} as const;

const bodyMetricSchema = {
  body: {
    type: "object",
    required: ["lineUserId", "key", "value"],
    additionalProperties: false,
    properties: {
      lineUserId,
      key: { enum: ["weightKg", "bodyFatPct", "waistCm"] },
      value: { type: "number" },
    },
  },
} as const;

const mealTypeSchema = { enum: [...MEAL_TYPES] } as const;

const mealTextSchema = {
  body: {
    type: "object",
    required: ["lineUserId", "mealType", "text"],
    additionalProperties: false,
    properties: {
      lineUserId,
      mealType: mealTypeSchema,
      text: { type: "string", minLength: 1, maxLength: 200 },
    },
  },
} as const;

const mealIdParams = {
  type: "object",
  required: ["id"],
  properties: { id: { type: "string", format: "uuid" } },
} as const;

const mealConfirmSchema = { ...unfollowSchema, params: mealIdParams } as const;

const mealTypeChangeSchema = {
  params: mealIdParams,
  body: {
    type: "object",
    required: ["lineUserId", "mealType"],
    additionalProperties: false,
    properties: { lineUserId, mealType: mealTypeSchema },
  },
} as const;

const mealPhotoSchema = {
  headers: {
    type: "object",
    required: ["x-line-user-id"],
    properties: { "x-line-user-id": lineUserId },
  },
} as const;

const askSchema = {
  body: {
    type: "object",
    required: ["lineUserId", "text"],
    additionalProperties: false,
    properties: {
      lineUserId,
      text: { type: "string", minLength: 1, maxLength: ASK_MAX_CHARS },
    },
  },
} as const;

const programSaveSchema = {
  body: {
    type: "object",
    required: ["lineUserId", "programId", "day"],
    additionalProperties: false,
    properties: {
      lineUserId,
      programId: { type: "string", format: "uuid" },
      day: { type: "integer", minimum: 1, maximum: 7 },
    },
  },
} as const;

const notFound = { error: "not_found" } satisfies ApiError;

export const internalRoutes =
  (deps: AppDeps): FastifyPluginAsync =>
  async (app) => {
    const { db, verifyServiceToken, botServiceAccount, now } = deps;

    app.addHook(
      "onRequest",
      bearerAuth(async (token) => {
        const { email } = await verifyServiceToken(token);
        if (email !== botServiceAccount) throw new Error("wrong service");
      }),
    );

    app.setErrorHandler((err, req, reply) => {
      if (err instanceof PendingWebhook)
        return reply.code(503).send({ error: "webhook_pending" });
      if (err instanceof InactiveWebhook)
        return reply.code(409).send({ error: "inactive_webhook" });
      return apiErrorHandler(err as import("fastify").FastifyError, req, reply);
    });

    app.post<{ Body: EventClaim }>(
      "/events/begin",
      { schema: eventClaimSchema },
      (req) => beginEvent(db, req.body, now()),
    );
    app.post<{ Body: EventClaim }>(
      "/events/finish",
      { schema: eventClaimSchema },
      async (req, reply) => {
        await finishEvent(db, req.body);
        return reply.code(204).send();
      },
    );

    // Photo bytes arrive raw from the bot. Registered here only, so the public
    // routes keep rejecting octet-stream bodies.
    app.addContentTypeParser(
      "application/octet-stream",
      { parseAs: "buffer" },
      (_req, body, done) => done(null, body),
    );

    async function todayFor(
      userId: string | null,
      clock: Date,
    ): Promise<TodayResponse> {
      const profile = userId ? await getProfile(db, userId) : null;
      const date = taipeiDate(clock);
      const workout = userId
        ? await todayWorkoutSummary(db, userId, date)
        : null;
      const consumed = userId
        ? await consumedOn(db, userId, date, clock)
        : { kcal: 0, proteinG: 0, carbG: 0, fatG: 0 };
      return {
        hasProfile: profile !== null,
        date,
        targets: profile?.targets ?? null,
        consumed,
        workoutSummary: workout ? formatWorkoutSummary(workout) : null,
        weightKg: profile?.weightKg ?? null,
        streakDays: 0,
      };
    }

    app.post<{ Body: { lineUserId: string; displayName?: string | null } }>(
      "/users/sync",
      { schema: syncSchema },
      async (req) =>
        webhookWrite(
          db,
          req.headers,
          (tx) =>
            syncUser(tx, req.body.lineUserId, req.body.displayName ?? null),
          false,
        ),
    );

    app.post<{ Body: { lineUserId: string; version: string } }>(
      "/users/consent",
      { schema: consentSchema },
      async (req, reply) => {
        // A postback may arrive from a user the api has never seen.
        await webhookWrite(db, req.headers, async (tx) => {
          await syncUser(tx, req.body.lineUserId, null);
          await recordConsent(tx, req.body.lineUserId, req.body.version);
        });
        return reply.code(204).send();
      },
    );

    app.post<{ Body: { lineUserId: string } }>(
      "/users/unfollow",
      { schema: unfollowSchema },
      async (req, reply) => {
        await webhookWrite(db, req.headers, (tx) =>
          markUnfollowed(tx, req.body.lineUserId),
        );
        return reply.code(204).send();
      },
    );

    app.post<{ Body: { lineUserId: string } }>(
      "/users/today",
      { schema: unfollowSchema },
      async (req): Promise<TodayResponse> => {
        const user = await findByLineUserId(db, req.body.lineUserId);
        return todayFor(user?.id ?? null, now());
      },
    );

    app.post<{
      Body: { lineUserId: string; mealType: MealType; text: string };
    }>("/meals/text", { schema: mealTextSchema }, async (req, reply) => {
      const user = await findByLineUserId(db, req.body.lineUserId);
      if (!user) return reply.code(404).send(notFound);
      const outcome = await logMealFromText(
        {
          db,
          commit: commitTo(db, req.headers),
          claim: claimFor(db, req.headers),
          sessionSecret: deps.sessionSecret,
          parser: deps.mealParser,
          now,
        },
        user.id,
        req.body.mealType,
        req.body.text,
      );
      return outcome.kind === "draft"
        ? { outcome: "draft", meal: outcome.meal }
        : { outcome: outcome.kind };
    });

    app.post<{ Headers: { "x-line-user-id": string } }>(
      "/meals/photo",
      { schema: mealPhotoSchema, bodyLimit: MEAL_PHOTO_MAX_BYTES },
      async (req, reply) => {
        if (!Buffer.isBuffer(req.body)) {
          return reply
            .code(415)
            .send({ error: "unsupported_media_type" } satisfies ApiError);
        }
        const user = await findByLineUserId(db, req.headers["x-line-user-id"]);
        if (!user) return reply.code(404).send(notFound);
        const image = req.body;
        const outcome = await logMealFromPhoto(
          {
            db,
            commit: commitTo(db, req.headers),
            claim: claimFor(db, req.headers),
            sessionSecret: deps.sessionSecret,
            parser: deps.mealParser,
            photos: deps.photoStore,
            photoTimeoutMs: deps.photoTimeoutMs,
            now,
            log: req.log,
          },
          user.id,
          image,
        );
        return outcome.kind === "draft"
          ? { outcome: "draft", meal: outcome.meal }
          : { outcome: outcome.kind };
      },
    );

    app.post<{ Params: { id: string }; Body: { lineUserId: string } }>(
      "/meals/:id/confirm",
      { schema: mealConfirmSchema },
      async (req, reply) => {
        const user = await findByLineUserId(db, req.body.lineUserId);
        if (!user) return reply.code(404).send(notFound);
        const clock = now();
        const meal: Meal | null = await webhookWrite(db, req.headers, (tx) =>
          confirmMeal(tx, user.id, req.params.id, clock),
        );
        if (!meal) return reply.code(404).send(notFound);
        const today = await todayFor(user.id, clock);
        return {
          meal,
          today: {
            date: today.date,
            consumed: today.consumed,
            targets: today.targets,
          },
        };
      },
    );

    app.post<{
      Params: { id: string };
      Body: { lineUserId: string; mealType: MealType };
    }>(
      "/meals/:id/type",
      { schema: mealTypeChangeSchema },
      async (req, reply) => {
        const user = await findByLineUserId(db, req.body.lineUserId);
        if (!user) return reply.code(404).send(notFound);
        const meal = await webhookWrite(db, req.headers, (tx) =>
          setMealType(tx, user.id, req.params.id, req.body.mealType, now()),
        );
        if (!meal) return reply.code(404).send(notFound);
        return { meal };
      },
    );

    app.post<{ Body: { lineUserId: string; key: MetricKey; value: number } }>(
      "/body-metrics",
      { schema: bodyMetricSchema },
      async (req, reply): Promise<MetricRecordedResponse> => {
        const { lineUserId, key, value } = req.body;
        if (!isValidMetric(key, value)) {
          return reply
            .code(400)
            .send({ error: "bad_request" } satisfies ApiError);
        }
        return webhookWrite(db, req.headers, async (tx) => {
          const { userId } = await syncUser(tx, lineUserId, null);
          const date = taipeiDate(now());
          await recordMetric(tx, userId, date, key, value);
          return {
            key,
            value: roundMetric(value),
            date,
            previous: await previousMetric(tx, userId, key, date),
          };
        });
      },
    );

    app.post<{ Body: { lineUserId: string; text: string } }>(
      "/ai/ask",
      { schema: askSchema },
      async (req, reply): Promise<AskResponse | ApiError> => {
        const user = await findByLineUserId(db, req.body.lineUserId);
        if (!user) return reply.code(404).send(notFound);
        return askCoach(
          {
            db,
            commit: commitTo(db, req.headers),
            claim: claimFor(db, req.headers),
            sessionSecret: deps.sessionSecret,
            advisor: deps.advisor,
            now,
          },
          user.id,
          req.body.text,
        );
      },
    );

    app.post<{
      Body: { lineUserId: string; programId: string; day: number };
    }>(
      "/ai/program-save",
      { schema: programSaveSchema },
      async (req, reply): Promise<SaveProgramDayResponse | ApiError> => {
        const user = await findByLineUserId(db, req.body.lineUserId);
        if (!user) return reply.code(404).send(notFound);
        const saved = await webhookWrite(db, req.headers, (tx) =>
          saveProgramDay(tx, user.id, req.body.programId, req.body.day, now()),
        );
        if (!saved) return reply.code(404).send(notFound);
        return saved;
      },
    );

    app.post<{ Body: { lineUserId: string } }>(
      "/ai/reset",
      { schema: unfollowSchema },
      async (req, reply) => {
        const user = await findByLineUserId(db, req.body.lineUserId);
        if (!user) return reply.code(404).send(notFound);
        await webhookWrite(db, req.headers, (tx) =>
          endConversation(tx, user.id, now()),
        );
        return reply.code(204).send();
      },
    );
  };
