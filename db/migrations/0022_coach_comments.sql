CREATE TABLE "coach_comments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"coach_user_id" uuid,
	"coach_name" text NOT NULL,
	"student_user_id" uuid NOT NULL,
	"author" text NOT NULL,
	"meal_id" uuid,
	"session_id" uuid,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"read_at" timestamp with time zone,
	CONSTRAINT "coach_comments_author_check" CHECK ("coach_comments"."author" in ('coach', 'student')),
	CONSTRAINT "coach_comments_body_length_check" CHECK (char_length("coach_comments"."body") between 1 and 1000),
	CONSTRAINT "coach_comments_one_target_check" CHECK (num_nonnulls("coach_comments"."meal_id", "coach_comments"."session_id") <= 1)
);
--> statement-breakpoint
ALTER TABLE "coach_comments" ADD CONSTRAINT "coach_comments_coach_user_id_users_id_fk" FOREIGN KEY ("coach_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coach_comments" ADD CONSTRAINT "coach_comments_student_user_id_users_id_fk" FOREIGN KEY ("student_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coach_comments" ADD CONSTRAINT "coach_comments_meal_id_meals_id_fk" FOREIGN KEY ("meal_id") REFERENCES "public"."meals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coach_comments" ADD CONSTRAINT "coach_comments_session_id_workout_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."workout_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "coach_comments_pair_created_idx" ON "coach_comments" USING btree ("student_user_id","coach_user_id","created_at");--> statement-breakpoint
CREATE INDEX "coach_comments_meal_idx" ON "coach_comments" USING btree ("meal_id");--> statement-breakpoint
CREATE INDEX "coach_comments_session_idx" ON "coach_comments" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "coach_comments_coach_idx" ON "coach_comments" USING btree ("coach_user_id");