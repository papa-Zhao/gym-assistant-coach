export type CoachApplicationStatus =
  "none" | "pending" | "approved" | "rejected";

/** Max lengths in code points, checked after trimming. */
export const COACH_APPLICATION_LIMITS = {
  fullName: 30,
  gym: 50,
  intro: 500,
  rejectReason: 200,
} as const;

export interface CoachApplicationInput {
  fullName: string;
  gym: string;
  intro: string;
}

export interface CoachApplicationResponse {
  status: CoachApplicationStatus;
  application: CoachApplicationInput | null;
  rejectReason: string | null;
}

export interface AdminCoachApplication extends CoachApplicationInput {
  userId: string;
  /** LINE display name. */
  displayName: string;
  submittedAt: string;
}

export interface AdminCoachApplicationsResponse {
  applications: AdminCoachApplication[];
}
