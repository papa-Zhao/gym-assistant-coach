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
