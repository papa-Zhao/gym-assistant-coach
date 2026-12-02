/**
 * GET /me/export: everything the user has stored, as plain JSON. Times are ISO
 * strings. Leaves out the LINE id, photo keys and photos, other users' data and
 * the built-in exercise and food databases (records carry names instead).
 */
export interface DataExport {
  exportedAt: string;
  account: { displayName: string | null; createdAt: string };
  consents: { doc: string; version: string; agreedAt: string }[];
  profile: Record<string, unknown> | null;
  bodyMetrics: Record<string, unknown>[];
  /** Each with items (exercise names), sets and cardio. */
  workoutSessions: Record<string, unknown>[];
  /** Each with items (exercise names). */
  workoutTemplates: Record<string, unknown>[];
  customExercises: Record<string, unknown>[];
  /** Each with items (food names); no photos. */
  meals: Record<string, unknown>[];
  customFoods: Record<string, unknown>[];
  /** Each with messages. */
  aiConversations: Record<string, unknown>[];
  aiPrograms: Record<string, unknown>[];
  aiUsage: { day: string; kind: string; count: number }[];
  /** Links as student or coach, past ones included. */
  coachLinks: {
    /** The OTHER party's role: "coach" means the exported user is the student. */
    role: "coach" | "student";
    otherName: string;
    linkedAt: string;
    unlinkedAt: string | null;
  }[];
  /** As a student: every time sharing was turned on or off. */
  dataShareEvents: {
    coachName: string;
    event: "granted" | "revoked";
    privacyVersion: string;
    at: string;
  }[];
  /** As a student: each time a coach opened your data. Empty until coaches can read it. */
  dataAccessLog: { coachName: string; resource: string; accessedAt: string }[];
  /** Lessons as student or coach, all statuses, oldest first. */
  bookings: {
    /** The OTHER party's role: "coach" means the exported user is the student. */
    role: "coach" | "student";
    /** The other party's name as recorded when the lesson was made. */
    otherName: string;
    startsAt: string;
    endsAt: string;
    status: string;
    createdBy: string;
    cancelledBy: string | null;
    createdAt: string;
  }[];
  /** Coaches only. The invite code is a credential and is left out. */
  coachSettings: { selfBookingEnabled: boolean; updatedAt: string } | null;
  /** The user's coach application, if any. The reviewer is left out. */
  coachApplication: {
    status: string;
    fullName: string;
    gym: string;
    intro: string;
    rejectReason: string | null;
    submittedAt: string;
    reviewedAt: string | null;
  } | null;
  /** As a student: every thread on your records and notes, any coach. Oldest first. */
  comments: {
    author: "coach" | "student";
    /** The coach's name when the comment was written. */
    coachName: string;
    /** A record is named by its date, not its id. */
    target: { kind: "notes" } | { kind: "meal" | "session"; date: string };
    body: string;
    createdAt: string;
    /** When the other side read it; null while unread. */
    readAt: string | null;
  }[];
  /**
   * As a coach: only the comments you wrote. No student-written comment, name
   * or record date, since the link or grant may have ended. Oldest first.
   */
  commentsAsCoach: {
    author: "coach";
    kind: "meal" | "session" | "notes";
    body: string;
    createdAt: string;
    readAt: string | null;
  }[];
}
