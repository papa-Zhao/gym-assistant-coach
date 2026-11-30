/** Students may cancel a confirmed lesson only this long before it starts. */
export const STUDENT_CANCEL_CUTOFF_HOURS = 24;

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
