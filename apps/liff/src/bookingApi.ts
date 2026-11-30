import type { MyBookingsResponse, StudentBooking } from "@gac/shared";
import { apiFetch } from "./api";

export interface MyCoachAvailability {
  coach: { name: string; selfBookingEnabled: boolean } | null;
  /** UTC ISO start instants. */
  slots: string[];
}

export const getMyBookings = () => apiFetch<MyBookingsResponse>("/my-bookings");

/** The body is always sent: the API rejects an empty JSON request. */
export const book = (startsAt: string) =>
  apiFetch<StudentBooking>("/my-bookings", {
    method: "POST",
    body: JSON.stringify({ startsAt }),
  });

export const cancelBooking = (id: string) =>
  apiFetch<void>(`/my-bookings/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });

/** `from` is today in Taipei, `to` is `from` + 13 days. */
export const getMyCoachAvailability = (from: string, to: string) =>
  apiFetch<MyCoachAvailability>(`/my-coach/availability?from=${from}&to=${to}`);
