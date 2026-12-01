ALTER TABLE "workout_templates" ADD COLUMN "assigned_by_coach_id" uuid;--> statement-breakpoint
ALTER TABLE "workout_templates" ADD COLUMN "assigned_by_coach_name" text;--> statement-breakpoint
ALTER TABLE "workout_templates" ADD CONSTRAINT "workout_templates_assigned_by_coach_id_users_id_fk" FOREIGN KEY ("assigned_by_coach_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workout_templates_assigned_idx" ON "workout_templates" USING btree ("user_id","assigned_by_coach_id");--> statement-breakpoint
ALTER TABLE "workout_templates" ADD CONSTRAINT "workout_templates_assigned_name_check" CHECK ("workout_templates"."assigned_by_coach_id" is null or "workout_templates"."assigned_by_coach_name" is not null);