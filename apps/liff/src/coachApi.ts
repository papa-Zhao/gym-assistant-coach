import type {
  CoachBooking,
  CoachBookingsResponse,
  AddExceptionResponse,
  ExceptionsResponse,
  RulesResponse,
  WeeklyRule,
  CoachSettingsResponse,
  CoachStudentMealsDay,
  CoachStudentOverview,
  CoachStudentsResponse,
  CoachProgramsResponse,
  Exercise,
  ProgramInput,
  Template,
  CoachBinding,
  DataShareStatus,
  JoinPreviewResponse,
  JoinResponse,
  MeResponse,
  WorkoutHistoryPage,
} from "@gac/shared";
import { apiFetch } from "./api";

export const getMe = () => apiFetch<MeResponse>("/me");

export const getCoachSettings = () =>
  apiFetch<CoachSettingsResponse>("/coach/settings");

export const setSelfBooking = (selfBookingEnabled: boolean) =>
  apiFetch<CoachSettingsResponse>("/coach/settings", {
    method: "PATCH",
    body: JSON.stringify({ selfBookingEnabled }),
  });

/** Issues a new invite code; the old one stops working. */
export const rotateInviteCode = () =>
  apiFetch<CoachSettingsResponse>("/coach/invite-code", { method: "POST" });

export const getCoachStudents = () =>
  apiFetch<CoachStudentsResponse>("/coach/students");

export const removeStudent = (userId: string) =>
  apiFetch<void>(`/coach/students/${encodeURIComponent(userId)}`, {
    method: "DELETE",
  });

const studentPath = (studentId: string) =>
  `/coach/students/${encodeURIComponent(studentId)}`;

/** 403 when the student has not shared data; 404 when no longer linked. */
export const getStudentOverview = (studentId: string, days: 7 | 30 | 90) =>
  apiFetch<CoachStudentOverview>(
    `${studentPath(studentId)}/overview?days=${days}`,
  );

/** `before` is the previous page's `nextBefore`. */
export const getStudentWorkouts = (studentId: string, before?: string) =>
  apiFetch<WorkoutHistoryPage>(
    `${studentPath(studentId)}/workouts${
      before === undefined ? "" : `?before=${encodeURIComponent(before)}`
    }`,
  );

/** `date` is a Taipei `YYYY-MM-DD`. */
export const getStudentMeals = (studentId: string, date: string) =>
  apiFetch<CoachStudentMealsDay>(
    `${studentPath(studentId)}/meals?date=${encodeURIComponent(date)}`,
  );

export const previewJoin = (code: string) =>
  apiFetch<JoinPreviewResponse>(`/join/${encodeURIComponent(code)}`);

/** The body is always sent: the API rejects an empty JSON request. */
export const join = (code: string, replace: boolean) =>
  apiFetch<JoinResponse>(`/join/${encodeURIComponent(code)}`, {
    method: "POST",
    body: JSON.stringify({ replace }),
  });

export const getDataShare = () =>
  apiFetch<DataShareStatus>("/my-coach/data-share");

/** The student turns sharing with their coach on or off. */
export const setDataShare = (granted: boolean, binding: CoachBinding) =>
  apiFetch<DataShareStatus>("/my-coach/data-share", {
    method: "PUT",
    body: JSON.stringify({ granted, binding }),
  });

export const getRules = () =>
  apiFetch<RulesResponse>("/coach/availability/rules");

/** Replaces the whole week. */
export const saveRules = (rules: WeeklyRule[]) =>
  apiFetch<RulesResponse>("/coach/availability/rules", {
    method: "PUT",
    body: JSON.stringify({ rules }),
  });

export const getExceptions = () =>
  apiFetch<ExceptionsResponse>("/coach/availability/exceptions");

/** Times are both present (partial day) or both omitted (whole day). */
export const addException = (input: {
  date: string;
  startTime?: string;
  endTime?: string;
}) =>
  apiFetch<AddExceptionResponse>("/coach/availability/exceptions", {
    method: "POST",
    body: JSON.stringify(input),
  });

export const deleteException = (id: string) =>
  apiFetch<void>(`/coach/availability/exceptions/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });

export const getCoachBookings = () =>
  apiFetch<CoachBookingsResponse>("/coach/bookings");

/** `startsAt` is an ISO instant with offset, minute 00 or 30. */
export const createInvite = (studentUserId: string, startsAt: string) =>
  apiFetch<CoachBooking>("/coach/bookings", {
    method: "POST",
    body: JSON.stringify({ studentUserId, startsAt }),
  });

/** Cancels a confirmed lesson or withdraws a pending invite. */
export const cancelCoachBooking = (id: string) =>
  apiFetch<void>(`/coach/bookings/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });

/**
 * Marks the schedule as viewed up to `seenUpTo` (from the load that showed the
 * changes), so events that arrived since are still reported next time.
 */
export const markScheduleSeen = (seenUpTo: string) =>
  apiFetch<void>("/coach/schedule-seen", {
    method: "POST",
    body: JSON.stringify({ seenUpTo }),
  });

/** Built-in strength exercises a coach may assign. */
export const getStrengthExercises = () =>
  apiFetch<Exercise[]>("/coach/exercises");

const programsUrl = (studentId: string) =>
  `/coach/students/${encodeURIComponent(studentId)}/programs`;

export const getStudentPrograms = (studentId: string) =>
  apiFetch<CoachProgramsResponse>(programsUrl(studentId));

export const createStudentProgram = (studentId: string, input: ProgramInput) =>
  apiFetch<Template>(programsUrl(studentId), {
    method: "POST",
    body: JSON.stringify(input),
  });

export const updateStudentProgram = (
  studentId: string,
  programId: string,
  input: ProgramInput,
) =>
  apiFetch<Template>(
    `${programsUrl(studentId)}/${encodeURIComponent(programId)}`,
    { method: "PUT", body: JSON.stringify(input) },
  );

export const deleteStudentProgram = (studentId: string, programId: string) =>
  apiFetch<void>(`${programsUrl(studentId)}/${encodeURIComponent(programId)}`, {
    method: "DELETE",
  });
