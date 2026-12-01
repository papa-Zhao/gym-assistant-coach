import type { FinishSummary } from "@gac/shared";
import type { Advisor } from "./ai/advisor";
import type { EquipmentIdentifier } from "./ai/equipment-identifier";
import type { MealParser } from "./ai/meal-parser";
import type { WorkoutAdvisor } from "./ai/workout-advisor";
import type { DbStats } from "./db/timing.js";
import type { PhotoStore } from "./photos/store";
import type { Db } from "./users/repo";

/** Verifies a Google ID token; rejects on bad signature, audience or unverified email. */
export type VerifyServiceToken = (token: string) => Promise<{ email: string }>;

/** Verifies a LINE ID token; rejects when invalid. */
export type VerifyLineIdToken = (
  idToken: string,
) => Promise<{ sub: string; name: string | null }>;

/** Pushes the finish summary to the user via the bot; rejects on any failure. */
export type NotifyWorkoutFinished = (
  lineUserId: string,
  summary: FinishSummary,
  templateName: string | null,
) => Promise<void>;

/** What the bot needs to render one booking card (spec §7.3). */
export interface BookingNoticePayload {
  event: "invited" | "cancelled";
  kind: "invite" | "withdrawn" | "cancelled";
  reason: "action" | "switched" | "deleted";
  coachName: string;
  studentName: string;
  /** Name of the person who did the action. */
  otherName: string;
  startsAt: string;
  endsAt: string;
  expiresAt: string | null;
}

/** Pushes one booking card via the bot; rejects on any failure. */
export type NotifyBooking = (
  lineUserId: string,
  notice: BookingNoticePayload,
) => Promise<void>;

export interface AppDeps {
  db: Db;
  verifyServiceToken: VerifyServiceToken;
  botServiceAccount: string;
  /** The only identity allowed to call /jobs (Cloud Scheduler). */
  schedulerServiceAccount: string;
  verifyLineIdToken: VerifyLineIdToken;
  notifyWorkoutFinished: NotifyWorkoutFinished;
  notifyBooking: NotifyBooking;
  /** Turns meal text into estimated items; tests inject a fake. */
  mealParser: MealParser;
  /** Names gym equipment from a photo; tests inject a fake. */
  equipmentIdentifier: EquipmentIdentifier;
  /** Answers free-form coaching questions; tests inject a fake. */
  advisor: Advisor;
  /** Advises on one finished workout; tests inject a fake. */
  workoutAdvisor: WorkoutAdvisor;
  /** Who may ask for AI workout advice; defaults to `canUseWorkoutAiAdvice`. Tests only. */
  canUseWorkoutAiAdvice?: (
    deps: { db: Db },
    userId: string,
  ) => Promise<boolean>;
  /** Meal photo object storage; tests inject an in-memory one. */
  photoStore: PhotoStore;
  /** Per-call GCS deadline override; tests only. */
  photoTimeoutMs?: number;
  sessionSecret: Uint8Array;
  corsOrigin: string;
  /** Per-IP requests per minute; only the load-test server sets it. Defaults to RATE_LIMIT_IP_MAX. */
  rateLimitIpMax?: number;
  /** Current time; injectable so tests can pin the Taipei date. */
  now: () => Date;
  /** How long finish and booking pushes wait for the bot; defaults to 5000. */
  notifyTimeoutMs?: number;
  /** Database stats of the request being logged; defaults to the instrumented client's counts. Injectable for tests. */
  dbStats?: () => DbStats;
}
