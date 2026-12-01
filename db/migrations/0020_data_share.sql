CREATE TABLE "data_access_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"coach_user_id" uuid,
	"coach_name" text NOT NULL,
	"student_user_id" uuid NOT NULL,
	"resource" text NOT NULL,
	"accessed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "data_share_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"coach_user_id" uuid,
	"coach_name" text NOT NULL,
	"student_user_id" uuid NOT NULL,
	"event" text NOT NULL,
	"privacy_version" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "data_share_events_event_check" CHECK ("data_share_events"."event" in ('granted', 'revoked'))
);
--> statement-breakpoint
ALTER TABLE "coach_students" ADD COLUMN "data_share_granted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "coach_students" ADD COLUMN "data_share_revoked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "user_profiles" ADD COLUMN "goal_note" text;--> statement-breakpoint
ALTER TABLE "data_access_log" ADD CONSTRAINT "data_access_log_coach_user_id_users_id_fk" FOREIGN KEY ("coach_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_access_log" ADD CONSTRAINT "data_access_log_student_user_id_users_id_fk" FOREIGN KEY ("student_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_share_events" ADD CONSTRAINT "data_share_events_coach_user_id_users_id_fk" FOREIGN KEY ("coach_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_share_events" ADD CONSTRAINT "data_share_events_student_user_id_users_id_fk" FOREIGN KEY ("student_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "data_access_log_student_accessed_idx" ON "data_access_log" USING btree ("student_user_id","accessed_at");--> statement-breakpoint
CREATE INDEX "data_share_events_student_at_idx" ON "data_share_events" USING btree ("student_user_id","at");--> statement-breakpoint
ALTER TABLE "user_profiles" ADD CONSTRAINT "user_profiles_goal_note_check" CHECK (char_length("user_profiles"."goal_note") <= 200);