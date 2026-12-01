import type {
  AdminCoachApplicationsResponse,
  CoachApplicationInput,
  CoachApplicationResponse,
} from "@gac/shared";
import { apiFetch } from "./api";

export const getApplication = () =>
  apiFetch<CoachApplicationResponse>("/coach-application");

export const submitApplication = (input: CoachApplicationInput) =>
  apiFetch<CoachApplicationResponse>("/coach-application", {
    method: "PUT",
    body: JSON.stringify(input),
  });

export const getAdminApplications = () =>
  apiFetch<AdminCoachApplicationsResponse>("/admin/coach-applications");

const reviewUrl = (userId: string, action: "approve" | "reject") =>
  `/admin/coach-applications/${encodeURIComponent(userId)}/${action}`;

/** `submittedAt` pins the version the admin read; a resubmission makes it 409. */
export const approveApplication = (userId: string, submittedAt: string) =>
  apiFetch<void>(reviewUrl(userId, "approve"), {
    method: "POST",
    body: JSON.stringify({ submittedAt }),
  });

export const rejectApplication = (
  userId: string,
  submittedAt: string,
  reason: string,
) =>
  apiFetch<void>(reviewUrl(userId, "reject"), {
    method: "POST",
    body: JSON.stringify({ submittedAt, reason }),
  });
