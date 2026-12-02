export const CONSENT_VERSION = "2026-12-01";

export const CONSENT_DOCS = ["terms", "privacy", "age_18_plus"] as const;

export type ConsentDoc = (typeof CONSENT_DOCS)[number];

export interface SyncUserResponse {
  userId: string;
  consented: boolean;
}

export interface LiffAuthResponse {
  accessToken: string;
  expiresIn: number;
  displayName: string;
}

import type { UserRole } from "./coach";

export interface MeResponse {
  displayName: string;
  role: UserRole;
  /** Can open the coach application review page. */
  isAdmin: boolean;
}

export interface ApiError {
  error:
    | "consent_required"
    | "unauthorized"
    | "bad_request"
    | "not_found"
    | "conflict"
    | "internal"
    | "payload_too_large"
    | "unsupported_media_type"
    | "invalid_image"
    | "rate_limited"
    // AI workout advice (POST /workouts/:id/advice).
    | "not_allowed"
    | "not_finished"
    | "too_old"
    // Student booking (POST/DELETE /my-bookings).
    | "slot_taken"
    | "too_late"
    // Coach invites (POST /my-bookings/:id/accept|decline).
    | "invite_expired"
    // Coach programs (POST /coach/students/:id/programs).
    | "program_limit"
    // Meal input errors (see MealInputErrorCode in the api).
    | "invalid_item"
    | "unknown_food"
    | "unknown_item"
    | "empty"
    | "too_many";
}
