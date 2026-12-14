ALTER TABLE "users" ADD COLUMN "purge_attempts" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "purge_retry_at" timestamp with time zone;
--> statement-breakpoint
CREATE INDEX "users_deleted_queue_idx" ON "users" ("deleted_at", "id") WHERE "status" = 'deleted';
