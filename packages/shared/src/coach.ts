import type { BodyMetricsResponse } from "./metrics";
import type { MealDetail, Nutrition } from "./meals";
import type { ActivityLevel, Goal, Sex, Targets } from "./targets";
import type { WeekStats } from "./workouts";
import type {
  AvailabilityException,
  ConflictBooking,
  WeeklyRule,
} from "./availability";

export type UserRole = "user" | "coach" | "admin";

export interface CoachSettingsResponse {
  selfBookingEnabled: boolean;
  inviteCode: string;
}

export interface CoachStudent {
  userId: string;
  displayName: string;
  linkedAt: string;
  /** The student has an active data share grant to this coach. */
  dataShared: boolean;
}

export interface CoachStudentOverview {
  displayName: string;
  /** null when the student has not filled in the profile. */
  profile: {
    sex: Sex;
    age: number;
    heightCm: number;
    weightKg: number;
    activityLevel: ActivityLevel;
    goal: Goal;
    goalNote: string | null;
  } | null;
  targets: Targets | null;
  metrics: BodyMetricsResponse;
  week: WeekStats;
  /** performed_on of the newest finished session; null when none. */
  lastWorkoutOn: string | null;
  /** eaten_on of the newest confirmed meal; null when none. Drafts never count. */
  lastMealOn: string | null;
}

export interface CoachStudentMealsDay {
  date: string;
  /** Confirmed meals only, same order as the student's own day view. */
  meals: MealDetail[];
  /** Sum of the confirmed meals. */
  consumed: Nutrition;
}

export interface CoachStudentsResponse {
  students: CoachStudent[];
}

export interface JoinPreviewResponse {
  coachName: string;
  currentCoachName: string | null;
  alreadyLinked: boolean;
}

export interface JoinResponse {
  result: "linked" | "already_linked";
}

/** `conflicts` is always empty on GET. */
export interface RulesResponse {
  rules: WeeklyRule[];
  conflicts: ConflictBooking[];
}

export interface ExceptionsResponse {
  exceptions: AvailabilityException[];
}

export interface AddExceptionResponse {
  exception: AvailabilityException;
  conflicts: ConflictBooking[];
}

export interface MyCoachAvailabilityResponse {
  coach: { name: string; selfBookingEnabled: boolean } | null;
  /** UTC ISO start of each 60-minute slot. */
  slots: string[];
}

export interface DataShareStatus {
  /** null when the student has no active coach. */
  coach: { name: string } | null;
  granted: boolean;
  /** ISO; null unless granted. */
  grantedAt: string | null;
}

export interface DataShareInput {
  granted: boolean;
}
