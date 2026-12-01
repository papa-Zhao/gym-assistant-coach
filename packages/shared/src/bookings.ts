/** Students may cancel a confirmed lesson only this long before it starts. */
export const STUDENT_CANCEL_CUTOFF_HOURS = 24;

/** Coaches may schedule lessons at most this many days ahead (Taipei date). */
export const COACH_INVITE_MAX_DAYS = 60;

/** A coach invite stays open this long, or until the lesson starts. */
const INVITE_TTL_HOURS = 24;

export type BookingStatus =
  "pending" | "confirmed" | "declined" | "expired" | "cancelled";

export interface StudentBooking {
  id: string;
  coachName: string;
  /** UTC ISO instants. */
  startsAt: string;
  endsAt: string;
  status: BookingStatus;
  createdBy: "student" | "coach";
  cancelledBy: "student" | "coach" | null;
  expiresAt: string | null;
}

export interface MyBookingsResponse {
  upcoming: StudentBooking[];
  history: StudentBooking[];
}

/** Confirmed and at least STUDENT_CANCEL_CUTOFF_HOURS before the start. */
export function canStudentCancel(
  b: Pick<StudentBooking, "status" | "startsAt">,
  now: Date,
): boolean {
  return (
    b.status === "confirmed" &&
    Date.parse(b.startsAt) - now.getTime() >=
      STUDENT_CANCEL_CUTOFF_HOURS * 3_600_000
  );
}

/** The coach's view of a booking; the student may have deleted their account. */
export interface CoachBooking {
  id: string;
  studentUserId: string | null;
  studentName: string;
  /** UTC ISO instants. */
  startsAt: string;
  endsAt: string;
  status: BookingStatus;
  createdBy: "student" | "coach";
  cancelledBy: "student" | "coach" | null;
  expiresAt: string | null;
}

/** Something that happened to the coach's schedule since they last looked. */
export interface ScheduleChange {
  kind: "booked" | "accepted" | "declined" | "expired" | "student_cancelled";
  studentName: string;
  /** UTC ISO instants. */
  startsAt: string;
  at: string;
}

/** The most schedule changes one response carries; a full list may be cut off. */
export const SCHEDULE_CHANGES_LIMIT = 20;

export interface CoachBookingsResponse {
  upcoming: CoachBooking[];
  history: CoachBooking[];
  changes: ScheduleChange[];
  /** The `now` the changes were computed at (UTC ISO); send it to mark them seen. */
  seenUpTo: string;
}

/** Invite expiry: min(createdAt + 24h, lesson start), as a UTC ISO instant. */
export function inviteExpiresAt(createdAt: Date, startsAt: string): string {
  const ttl = createdAt.getTime() + INVITE_TTL_HOURS * 3_600_000;
  return new Date(Math.min(ttl, Date.parse(startsAt))).toISOString();
}
