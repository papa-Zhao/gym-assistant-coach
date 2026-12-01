import {
  calcTargets,
  TARGET_LIMITS,
  floorKcal,
  isBelowFloor,
  taipeiDate,
  validateProfile,
  type ApiError,
  type ProfileResponse,
  type Targets,
} from "@gac/shared";
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import { apiErrorHandler, bearerAuth } from "../http.js";
import type { AppDeps } from "../deps.js";
import { verifyActiveSession } from "../auth/session";
import {
  getProfile,
  overrideTargets,
  saveProfile,
  setGoalNote,
  type ProfileSaveInput,
  type StoredProfile,
} from "./repo";

// Postgres text cannot hold U+0000, so it is refused here rather than as a 500.
const goalNoteSchema = {
  type: ["string", "null"],
  maxLength: 200,
  pattern: "^[^\\u0000]*$",
} as const;

const profileSchema = {
  body: {
    type: "object",
    required: [
      "sex",
      "birthYear",
      "heightCm",
      "weightKg",
      "activityLevel",
      "goal",
    ],
    additionalProperties: false,
    properties: {
      sex: { enum: ["male", "female"] },
      birthYear: { type: "integer" },
      heightCm: { type: "number" },
      weightKg: { type: "number" },
      activityLevel: {
        enum: ["sedentary", "light", "moderate", "active", "very_active"],
      },
      goal: { enum: ["cut", "maintain", "bulk"] },
      goalNote: goalNoteSchema,
    },
  },
} as const;

const kcalInt = {
  type: "integer",
  minimum: TARGET_LIMITS.kcal.min,
  maximum: TARGET_LIMITS.kcal.max,
} as const;
const gramInt = {
  type: "integer",
  minimum: TARGET_LIMITS.gram.min,
  maximum: TARGET_LIMITS.gram.max,
} as const;
const targetsSchema = {
  body: {
    type: "object",
    required: ["kcal", "proteinG", "carbG", "fatG"],
    additionalProperties: false,
    properties: {
      kcal: kcalInt,
      proteinG: gramInt,
      carbG: gramInt,
      fatG: gramInt,
    },
  },
} as const;

const goalNoteOnlySchema = {
  body: {
    type: "object",
    required: ["goalNote"],
    additionalProperties: false,
    properties: { goalNote: goalNoteSchema },
  },
} as const;

/** Runs before validation so that `maxLength` applies to the trimmed note. */
async function trimGoalNote(req: FastifyRequest) {
  const body = req.body as { goalNote?: unknown } | null | undefined;
  if (typeof body?.goalNote === "string") body.goalNote = body.goalNote.trim();
}

/**
 * Runs before validation, which would otherwise coerce a number or a boolean
 * into the stored note.
 */
async function strictGoalNote(req: FastifyRequest, reply: FastifyReply) {
  const note = (req.body as { goalNote?: unknown } | null | undefined)
    ?.goalNote;
  if (note !== undefined && note !== null && typeof note !== "string") {
    return reply.code(400).send({ error: "bad_request" } satisfies ApiError);
  }
}

declare module "fastify" {
  interface FastifyRequest {
    profileUserId?: string;
  }
}

export const profileRoutes =
  (deps: AppDeps): FastifyPluginAsync =>
  async (app) => {
    const { db, sessionSecret, now } = deps;

    app.setErrorHandler(apiErrorHandler);

    const authenticate = bearerAuth(
      (token) => verifyActiveSession(db, sessionSecret, token),
      (req, { userId }) => {
        req.profileUserId = userId;
      },
    );

    const toResponse = (
      stored: StoredProfile | null,
      today: string,
    ): ProfileResponse => {
      if (!stored) {
        return {
          profile: null,
          targets: null,
          floorKcal: null,
          belowFloor: false,
        };
      }
      const { targets, targetsOverridden, ...input } = stored;
      return {
        profile: { ...input, targetsOverridden },
        targets,
        floorKcal: floorKcal(input.sex, calcTargets(input, today).bmr),
        belowFloor: isBelowFloor(input, targets.kcal, today),
      };
    };

    app.get(
      "/profile",
      { onRequest: authenticate },
      async (req): Promise<ProfileResponse> =>
        toResponse(
          await getProfile(db, req.profileUserId as string),
          taipeiDate(now()),
        ),
    );

    app.put<{ Body: ProfileSaveInput }>(
      "/profile",
      {
        onRequest: authenticate,
        preValidation: [strictGoalNote, trimGoalNote],
        schema: profileSchema,
      },
      async (req, reply) => {
        const today = taipeiDate(now());
        if (validateProfile(req.body, today).length > 0) {
          return reply
            .code(400)
            .send({ error: "bad_request" } satisfies ApiError);
        }
        const userId = req.profileUserId as string;
        await saveProfile(db, userId, req.body, today);
        return toResponse(await getProfile(db, userId), today);
      },
    );

    app.put<{ Body: { goalNote: string | null } }>(
      "/profile/goal-note",
      {
        onRequest: authenticate,
        preValidation: [strictGoalNote, trimGoalNote],
        schema: goalNoteOnlySchema,
      },
      async (req, reply) => {
        const userId = req.profileUserId as string;
        if (!(await setGoalNote(db, userId, req.body.goalNote))) {
          return reply
            .code(404)
            .send({ error: "not_found" } satisfies ApiError);
        }
        return toResponse(await getProfile(db, userId), taipeiDate(now()));
      },
    );

    app.put<{ Body: Targets }>(
      "/profile/targets",
      { onRequest: authenticate, schema: targetsSchema },
      async (req, reply) => {
        const userId = req.profileUserId as string;
        if (!(await getProfile(db, userId))) {
          return reply.code(409).send({ error: "conflict" } satisfies ApiError);
        }
        await overrideTargets(db, userId, req.body);
        return toResponse(await getProfile(db, userId), taipeiDate(now()));
      },
    );
  };
