CREATE TABLE "ai_quota_daily" (
  "day" date NOT NULL,
  "identity" text NOT NULL,
  "kind" text NOT NULL,
  "count" integer NOT NULL,
  CONSTRAINT "ai_quota_daily_day_identity_kind_pk" PRIMARY KEY ("day", "identity", "kind")
);
