UPDATE "bookings" SET "status" = 'expired', "updated_at" = now() WHERE "status" = 'pending' AND "expires_at" IS NULL;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_pending_has_expiry" CHECK ("bookings"."status" <> 'pending' or "bookings"."expires_at" is not null);
