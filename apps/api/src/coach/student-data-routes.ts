import {
  ageOn,
  taipeiDate,
  addDays,
  weekRange,
  WORKOUT_HISTORY_PAGE_SIZE,
  type CoachStudentMealsDay,
  type CoachStudentOverview,
  type WorkoutHistoryPage,
} from "@gac/shared";
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import type { AppDeps } from "../deps.js";
import { threadSummaries, type Viewer } from "../comments/repo";
import { apiErrorHandler } from "../http.js";
import { errName } from "../meals/photo";
import { daysProperty } from "../metrics/routes";
import { listMetrics } from "../metrics/repo";
import { getProfile } from "../profile/repo";
import { beforeProperty } from "../workouts/session-routes";
import { listFinishedSessions, weekStats } from "../workouts/repo";
import { coachGuards, err } from "./guards";
import {
  lastActivityDates,
  listConfirmedMeals,
  logAccess,
  studentAccess,
  studentDisplayName,
} from "./student-data-repo";

interface StudentParams {
  studentId: string;
}

const params = {
  type: "object",
  required: ["studentId"],
  properties: { studentId: { type: "string", format: "uuid" } },
} as const;

const overviewSchema = {
  params,
  querystring: {
    type: "object",
    additionalProperties: false,
    properties: { days: daysProperty },
  },
} as const;

const workoutsSchema = {
  params,
  querystring: {
    type: "object",
    additionalProperties: false,
    properties: { before: beforeProperty },
  },
} as const;

const mealsSchema = {
  params,
  querystring: {
    type: "object",
    additionalProperties: false,
    properties: { date: { type: "string", format: "date" } },
  },
} as const;

/**
 * Read-only views of a student's data for their linked coach, only while the
 * student's share grant is active. GET only; every successful read is logged.
 */
export const studentDataRoutes =
  (deps: AppDeps): FastifyPluginAsync =>
  async (app) => {
    const { db, now, photoStore } = deps;

    app.setErrorHandler(apiErrorHandler);

    const { coachOnly } = coachGuards(deps);

    // 404 when the coach has no live link to the student (or the student is
    // gone), 403 when linked without a grant. Runs after validation.
    const checkAccess = async (
      req: FastifyRequest<{ Params: StudentParams }>,
      reply: FastifyReply,
    ) => {
      const access = await studentAccess(
        db,
        req.coachSessionUserId as string,
        req.params.studentId,
      );
      if (access === "none") return err(reply, 404, "not_found");
      if (access === "linked") return err(reply, 403, "not_allowed");
    };
    const route = (
      schema:
        typeof overviewSchema | typeof workoutsSchema | typeof mealsSchema,
    ) => ({
      onRequest: coachOnly.onRequest,
      // Role first: a non-coach gets 403 whatever else is wrong with the request.
      preValidation: coachOnly.preHandler,
      preHandler: checkAccess,
      schema,
    });
    // Reached only past checkAccess, so the grant is active.
    const coachViewer = (
      req: FastifyRequest<{ Params: StudentParams }>,
    ): Viewer => ({
      role: "coach",
      coachUserId: req.coachSessionUserId as string,
      studentUserId: req.params.studentId,
    });
    // Logged after the read succeeded; a failed write fails the request.
    const record = (
      req: FastifyRequest<{ Params: StudentParams }>,
      resource: string,
    ) =>
      logAccess(
        db,
        req.coachSessionUserId as string,
        req.params.studentId,
        resource,
        now(),
      );

    app.get<{ Params: StudentParams; Querystring: { days: number } }>(
      "/coach/students/:studentId/overview",
      route(overviewSchema),
      async (req): Promise<CoachStudentOverview> => {
        const { studentId } = req.params;
        const today = taipeiDate(now());
        const from = addDays(today, -(req.query.days - 1));
        const thisWeek = weekRange(today);
        const [displayName, profile, points, week, last] = await Promise.all([
          studentDisplayName(db, studentId),
          getProfile(db, studentId),
          listMetrics(db, studentId, from, today),
          weekStats(db, studentId, thisWeek.from, thisWeek.to),
          lastActivityDates(db, studentId),
        ]);
        await record(req, "overview");
        return {
          displayName,
          // Age, not the birth year: the coach needs no more than that.
          profile: profile && {
            sex: profile.sex,
            age: ageOn(profile.birthYear, today),
            heightCm: profile.heightCm,
            weightKg: profile.weightKg,
            activityLevel: profile.activityLevel,
            goal: profile.goal,
            goalNote: profile.goalNote,
          },
          targets: profile?.targets ?? null,
          metrics: { from, to: today, points },
          week,
          ...last,
        };
      },
    );

    app.get<{ Params: StudentParams; Querystring: { before?: string } }>(
      "/coach/students/:studentId/workouts",
      route(workoutsSchema),
      async (req): Promise<WorkoutHistoryPage> => {
        const page = await listFinishedSessions(db, req.params.studentId, {
          limit: WORKOUT_HISTORY_PAGE_SIZE,
          ...(req.query.before ? { before: new Date(req.query.before) } : {}),
        });
        const comments = await threadSummaries(
          db,
          coachViewer(req),
          "session",
          page.entries.map((e) => e.id),
        );
        await record(req, "workouts");
        return { ...page, comments };
      },
    );

    app.get<{ Params: StudentParams; Querystring: { date?: string } }>(
      "/coach/students/:studentId/meals",
      route(mealsSchema),
      async (req): Promise<CoachStudentMealsDay> => {
        const clock = now();
        const date = req.query.date ?? taipeiDate(clock);
        const day = await listConfirmedMeals(
          db,
          req.params.studentId,
          date,
          clock,
        );
        const withUrls = await Promise.all(
          day.meals.map(async ({ photoKey, ...meal }) => {
            let photoUrl: string | null = null;
            if (photoKey !== null) {
              try {
                photoUrl = await photoStore.signedUrl(photoKey);
              } catch (e) {
                req.log.warn(
                  { event: "meal_photo_sign_failed", errName: errName(e) },
                  "meal photo signing failed",
                );
              }
            }
            return { ...meal, photoUrl };
          }),
        );
        const comments = await threadSummaries(
          db,
          coachViewer(req),
          "meal",
          day.meals.map((m) => m.id),
        );
        await record(req, `meals:${date}`);
        return { date, meals: withUrls, consumed: day.consumed, comments };
      },
    );
  };
