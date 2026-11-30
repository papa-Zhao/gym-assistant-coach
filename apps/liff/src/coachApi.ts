import type {
  CoachSettingsResponse,
  CoachStudentsResponse,
  JoinPreviewResponse,
  JoinResponse,
  MeResponse,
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

export const previewJoin = (code: string) =>
  apiFetch<JoinPreviewResponse>(`/join/${encodeURIComponent(code)}`);

/** The body is always sent: the API rejects an empty JSON request. */
export const join = (code: string, replace: boolean) =>
  apiFetch<JoinResponse>(`/join/${encodeURIComponent(code)}`, {
    method: "POST",
    body: JSON.stringify({ replace }),
  });
