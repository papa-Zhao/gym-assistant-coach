ALTER TABLE "coach_students" ADD COLUMN "binding_version" uuid DEFAULT gen_random_uuid() NOT NULL;
