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
