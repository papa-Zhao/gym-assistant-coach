import {
  AI_KINDS,
  CONSENT_DOCS,
  EQUIPMENT,
  EXERCISE_KINDS,
  FOOD_SOURCES,
  MEAL_SOURCES,
  MEAL_STATUSES,
  MEAL_TYPES,
  MEAL_UNITS,
  MUSCLE_GROUPS,
  type WorkoutAiAdvice,
} from "@gac/shared";
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  customType,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  smallint,
  text,
  time,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});

const tstzrange = customType<{ data: string }>({
  dataType: () => "tstzrange",
});

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    lineUserId: text("line_user_id").notNull().unique(),
    displayName: text("display_name"),
    role: text("role").notNull().default("user"),
    /** Can review coach applications; set by hand in the database. */
    isAdmin: boolean("is_admin").notNull().default(false),
    status: text("status").notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    purgeAttempts: integer("purge_attempts").notNull().default(0),
    purgeRetryAt: timestamp("purge_retry_at", { withTimezone: true }),
  },
  (t) => [
    index("users_deleted_queue_idx")
      .on(t.deletedAt, t.id)
      .where(sql`${t.status} = 'deleted'`),
    check("users_role_check", sql`${t.role} in ('user', 'coach', 'admin')`),
    check(
      "users_status_check",
      sql`${t.status} in ('active', 'unfollowed', 'deleted')`,
    ),
  ],
);

export const consents = pgTable(
  "consents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    doc: text("doc").notNull(),
    version: text("version").notNull(),
    agreedAt: timestamp("agreed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("consents_user_doc_version_unique").on(t.userId, t.doc, t.version),
    check(
      "consents_doc_check",
      sql.raw(`"doc" in (${CONSENT_DOCS.map((d) => `'${d}'`).join(", ")})`),
    ),
  ],
);

export const userProfiles = pgTable(
  "user_profiles",
  {
    userId: uuid("user_id")
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    sex: text("sex").notNull(),
    birthYear: integer("birth_year").notNull(),
    heightCm: numeric("height_cm", { precision: 5, scale: 1 }).notNull(),
    activityLevel: text("activity_level").notNull(),
    goal: text("goal").notNull(),
    targetKcal: integer("target_kcal").notNull(),
    targetProteinG: integer("target_protein_g").notNull(),
    targetCarbG: integer("target_carb_g").notNull(),
    targetFatG: integer("target_fat_g").notNull(),
    targetsOverridden: boolean("targets_overridden").notNull().default(false),
    goalNote: text("goal_note"),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check("user_profiles_sex_check", sql`${t.sex} in ('male', 'female')`),
    check(
      "user_profiles_activity_level_check",
      sql`${t.activityLevel} in ('sedentary', 'light', 'moderate', 'active', 'very_active')`,
    ),
    check(
      "user_profiles_goal_check",
      sql`${t.goal} in ('cut', 'maintain', 'bulk')`,
    ),
    check(
      "user_profiles_goal_note_check",
      sql`char_length(${t.goalNote}) <= 200`,
    ),
  ],
);

export const bodyMetrics = pgTable(
  "body_metrics",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    measuredOn: date("measured_on").notNull(),
    weightKg: numeric("weight_kg", { precision: 5, scale: 1 }),
    bodyFatPct: numeric("body_fat_pct", { precision: 4, scale: 1 }),
    waistCm: numeric("waist_cm", { precision: 5, scale: 1 }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("body_metrics_user_measured_on_unique").on(t.userId, t.measuredOn),
  ],
);

const inList = (values: readonly string[]) =>
  sql.raw(values.map((v) => `'${v}'`).join(", "));

export const exercises = pgTable(
  "exercises",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: text("slug").unique(),
    nameZh: text("name_zh").notNull(),
    nameEn: text("name_en"),
    kind: text("kind").notNull(),
    muscleGroup: text("muscle_group"),
    equipment: text("equipment").notNull(),
    isCustom: boolean("is_custom").notNull().default(false),
    ownerUserId: uuid("owner_user_id").references(() => users.id, {
      onDelete: "cascade",
    }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    photoThumb: bytea("photo_thumb"),
  },
  (t) => [
    check(
      "exercises_kind_check",
      sql`${t.kind} in (${inList(EXERCISE_KINDS)})`,
    ),
    check(
      "exercises_muscle_group_check",
      sql`${t.muscleGroup} in (${inList(MUSCLE_GROUPS)})`,
    ),
    check(
      "exercises_equipment_check",
      sql`${t.equipment} in (${inList(EQUIPMENT)})`,
    ),
    check(
      "exercises_strength_muscle_check",
      sql`${t.kind} = 'cardio' or ${t.muscleGroup} is not null`,
    ),
    check(
      "exercises_custom_owner_check",
      sql`${t.isCustom} = (${t.ownerUserId} is not null)`,
    ),
    check(
      "exercises_builtin_names_check",
      sql`${t.isCustom} or (${t.slug} is not null and ${t.nameEn} is not null)`,
    ),
    check(
      "exercises_photo_thumb_custom_check",
      sql`${t.photoThumb} is null or ${t.isCustom}`,
    ),
    uniqueIndex("exercises_builtin_name_zh_unique")
      .on(t.nameZh)
      .where(sql`not ${t.isCustom}`),
  ],
);

export const aiPrograms = pgTable(
  "ai_programs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // StoredProgramDay[] (see ask/programs.ts)
    days: jsonb("days").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("ai_programs_created_idx").on(t.createdAt)],
);

export const workoutTemplates = pgTable(
  "workout_templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    sourceProgramId: uuid("source_program_id").references(() => aiPrograms.id, {
      onDelete: "set null",
    }),
    sourceDay: integer("source_day"),
    /** The coach who assigned it; null for the user's own or once the coach is purged. */
    assignedByCoachId: uuid("assigned_by_coach_id").references(() => users.id, {
      onDelete: "set null",
    }),
    /** Coach name snapshot; non-null exactly when the template was assigned. */
    assignedByCoachName: text("assigned_by_coach_name"),
  },
  (t) => [
    uniqueIndex("workout_templates_program_day_unique")
      .on(t.sourceProgramId, t.sourceDay)
      .where(sql`${t.sourceProgramId} is not null`),
    index("workout_templates_assigned_idx").on(t.userId, t.assignedByCoachId),
    check(
      "workout_templates_assigned_name_check",
      sql`${t.assignedByCoachId} is null or ${t.assignedByCoachName} is not null`,
    ),
  ],
);

export const templateItems = pgTable(
  "template_items",
  {
    templateId: uuid("template_id")
      .notNull()
      .references(() => workoutTemplates.id, { onDelete: "cascade" }),
    exerciseId: uuid("exercise_id")
      .notNull()
      .references(() => exercises.id),
    position: integer("position").notNull(),
    sets: integer("sets").notNull(),
    reps: integer("reps").notNull(),
  },
  (t) => [primaryKey({ columns: [t.templateId, t.exerciseId] })],
);

export const workoutSessions = pgTable(
  "workout_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    performedOn: date("performed_on").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    note: text("note"),
    templateId: uuid("template_id").references(() => workoutTemplates.id, {
      onDelete: "set null",
    }),
    notifiedAt: timestamp("notified_at", { withTimezone: true }),
    /** Cached AI coach advice `{ title, points, createdAt }`; set once per session. */
    aiAdvice: jsonb("ai_advice").$type<WorkoutAiAdvice>(),
  },
  (t) => [
    uniqueIndex("workout_sessions_one_active_unique")
      .on(t.userId)
      .where(sql`${t.endedAt} is null`),
  ],
);

export const workoutSessionItems = pgTable(
  "workout_session_items",
  {
    sessionId: uuid("session_id")
      .notNull()
      .references(() => workoutSessions.id, { onDelete: "cascade" }),
    exerciseId: uuid("exercise_id")
      .notNull()
      .references(() => exercises.id),
    position: integer("position").notNull(),
    targetSets: integer("target_sets"),
    targetReps: integer("target_reps"),
  },
  (t) => [primaryKey({ columns: [t.sessionId, t.exerciseId] })],
);

export const workoutSets = pgTable(
  "workout_sets",
  {
    sessionId: uuid("session_id")
      .notNull()
      .references(() => workoutSessions.id, { onDelete: "cascade" }),
    exerciseId: uuid("exercise_id")
      .notNull()
      .references(() => exercises.id),
    setIndex: integer("set_index").notNull(),
    reps: integer("reps").notNull(),
    weightKg: numeric("weight_kg", { precision: 5, scale: 1 }).notNull(),
    rpe: numeric("rpe", { precision: 3, scale: 1 }),
    completedAt: timestamp("completed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    restSec: integer("rest_sec"),
  },
  (t) => [
    primaryKey({ columns: [t.sessionId, t.exerciseId, t.setIndex] }),
    check("workout_sets_rest_sec_check", sql`${t.restSec} between 0 and 3600`),
  ],
);

export const cardioEntries = pgTable(
  "cardio_entries",
  {
    sessionId: uuid("session_id")
      .notNull()
      .references(() => workoutSessions.id, { onDelete: "cascade" }),
    exerciseId: uuid("exercise_id")
      .notNull()
      .references(() => exercises.id),
    entryIndex: integer("entry_index").notNull(),
    durationMin: integer("duration_min").notNull(),
    distanceKm: numeric("distance_km", { precision: 5, scale: 2 }),
    inclinePct: numeric("incline_pct", { precision: 3, scale: 1 }),
    speedKmh: numeric("speed_kmh", { precision: 3, scale: 1 }),
    level: integer("level"),
    completedAt: timestamp("completed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.sessionId, t.exerciseId, t.entryIndex] })],
);

export const foods = pgTable(
  "foods",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    source: text("source").notNull(),
    sourceRef: text("source_ref"),
    name: text("name").notNull(),
    aliases: text("aliases"),
    category: text("category"),
    kcalPer100g: numeric("kcal_per_100g", { precision: 6, scale: 1 }).notNull(),
    proteinPer100g: numeric("protein_per_100g", { precision: 6, scale: 1 }),
    carbPer100g: numeric("carb_per_100g", { precision: 6, scale: 1 }),
    fatPer100g: numeric("fat_per_100g", { precision: 6, scale: 1 }),
    servingDesc: text("serving_desc"),
    ownerUserId: uuid("owner_user_id").references(() => users.id, {
      onDelete: "cascade",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("foods_source_source_ref_unique").on(t.source, t.sourceRef),
    check("foods_source_check", sql`${t.source} in (${inList(FOOD_SOURCES)})`),
  ],
);

export const meals = pgTable(
  "meals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    eatenOn: date("eaten_on").notNull(),
    mealType: text("meal_type").notNull(),
    status: text("status").notNull(),
    source: text("source").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
  },
  (t) => [
    index("meals_user_eaten_on_idx").on(t.userId, t.eatenOn),
    check(
      "meals_meal_type_check",
      sql`${t.mealType} in (${inList(MEAL_TYPES)})`,
    ),
    check("meals_status_check", sql`${t.status} in (${inList(MEAL_STATUSES)})`),
    check("meals_source_check", sql`${t.source} in (${inList(MEAL_SOURCES)})`),
  ],
);

export const mealItems = pgTable(
  "meal_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    mealId: uuid("meal_id")
      .notNull()
      .references(() => meals.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    foodId: uuid("food_id").references(() => foods.id, {
      onDelete: "set null",
    }),
    name: text("name").notNull(),
    grams: numeric("grams", { precision: 6, scale: 1 }),
    quantity: numeric("quantity", { precision: 7, scale: 2 }).notNull(),
    unit: text("unit").notNull().default("g"),
    kcal: integer("kcal").notNull(),
    proteinG: numeric("protein_g", { precision: 6, scale: 1 }).notNull(),
    carbG: numeric("carb_g", { precision: 6, scale: 1 }).notNull(),
    fatG: numeric("fat_g", { precision: 6, scale: 1 }).notNull(),
    aiConfidence: numeric("ai_confidence", { precision: 3, scale: 2 }),
  },
  (t) => [
    unique("meal_items_meal_position_unique").on(t.mealId, t.position),
    check(
      "meal_items_unit_check",
      sql.raw(`"unit" in (${MEAL_UNITS.map((u) => `'${u}'`).join(", ")})`),
    ),
    check(
      "meal_items_quantity_check",
      sql.raw(`"quantity" between 0.25 and 2000`),
    ),
  ],
);

export const mealPhotos = pgTable(
  "meal_photos",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    mealId: uuid("meal_id")
      .notNull()
      .references(() => meals.id, { onDelete: "cascade" }),
    objectKey: text("object_key").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("meal_photos_meal_id_idx").on(t.mealId)],
);

export const aiQuotaDaily = pgTable(
  "ai_quota_daily",
  {
    day: date("day").notNull(),
    identity: text("identity").notNull(),
    kind: text("kind").notNull(),
    count: integer("count").notNull(),
  },
  (t) => [primaryKey({ columns: [t.day, t.identity, t.kind] })],
);

export const aiUsageDaily = pgTable(
  "ai_usage_daily",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    kind: text("kind").notNull(),
    count: integer("count").notNull().default(0),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
    cacheCreationTokens: integer("cache_creation_tokens").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.day, t.kind] }),
    check("ai_usage_daily_kind_check", sql`${t.kind} in (${inList(AI_KINDS)})`),
  ],
);

/** ai_usage_daily totals of hard-deleted accounts, with no user column. */
export const aiUsageAnonymousDaily = pgTable(
  "ai_usage_anonymous_daily",
  {
    day: date("day").notNull(),
    kind: text("kind").notNull(),
    count: integer("count").notNull().default(0),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
    cacheCreationTokens: integer("cache_creation_tokens").notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.day, t.kind] }),
    check(
      "ai_usage_anonymous_daily_kind_check",
      sql`${t.kind} in (${inList(AI_KINDS)})`,
    ),
  ],
);

export const aiConversations = pgTable(
  "ai_conversations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    startedAt: timestamp("started_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("ai_conversations_one_active_unique")
      .on(t.userId)
      .where(sql`${t.endedAt} is null`),
  ],
);

export const aiMessages = pgTable(
  "ai_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => aiConversations.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    content: text("content").notNull(),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check("ai_messages_role_check", sql`${t.role} in ('user', 'assistant')`),
    index("ai_messages_conversation_created_idx").on(
      t.conversationId,
      t.createdAt,
    ),
    index("ai_messages_created_idx").on(t.createdAt),
  ],
);

export const coachSettings = pgTable("coach_settings", {
  coachUserId: uuid("coach_user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  selfBookingEnabled: boolean("self_booking_enabled").notNull().default(true),
  inviteCode: text("invite_code").notNull().unique(),
  /** When the coach last viewed the schedule; null until the first view. */
  scheduleSeenAt: timestamp("schedule_seen_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const coachStudents = pgTable(
  "coach_students",
  {
    coachUserId: uuid("coach_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    studentUserId: uuid("student_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    bindingVersion: uuid("binding_version").defaultRandom().notNull(),
    linkedAt: timestamp("linked_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    unlinkedAt: timestamp("unlinked_at", { withTimezone: true }),
    dataShareGrantedAt: timestamp("data_share_granted_at", {
      withTimezone: true,
    }),
    dataShareRevokedAt: timestamp("data_share_revoked_at", {
      withTimezone: true,
    }),
  },
  (t) => [
    primaryKey({ columns: [t.coachUserId, t.studentUserId] }),
    uniqueIndex("coach_students_one_active_coach")
      .on(t.studentUserId)
      .where(sql`${t.unlinkedAt} is null`),
    check(
      "coach_students_not_self",
      sql`${t.coachUserId} <> ${t.studentUserId}`,
    ),
  ],
);

/** Consent history; rows outlive a purged coach (name snapshot). */
export const dataShareEvents = pgTable(
  "data_share_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    coachUserId: uuid("coach_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    coachName: text("coach_name").notNull(),
    studentUserId: uuid("student_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    event: text("event").notNull(),
    privacyVersion: text("privacy_version").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      "data_share_events_event_check",
      sql`${t.event} in ('granted', 'revoked')`,
    ),
    index("data_share_events_student_at_idx").on(t.studentUserId, t.at),
  ],
);

/** Coach reads of student data; same retention rules as data_share_events. */
export const dataAccessLog = pgTable(
  "data_access_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    coachUserId: uuid("coach_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    coachName: text("coach_name").notNull(),
    studentUserId: uuid("student_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    resource: text("resource").notNull(),
    accessedAt: timestamp("accessed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("data_access_log_student_accessed_idx").on(
      t.studentUserId,
      t.accessedAt,
    ),
  ],
);

export const availabilityRules = pgTable(
  "availability_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    coachUserId: uuid("coach_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    weekday: smallint("weekday").notNull(),
    startTime: time("start_time").notNull(),
    endTime: time("end_time").notNull(),
  },
  (t) => [
    check(
      "availability_rules_weekday_check",
      sql`${t.weekday} between 0 and 6`,
    ),
    check(
      "availability_rules_time_order_check",
      sql`${t.endTime} > ${t.startTime}`,
    ),
    index("availability_rules_coach_idx").on(t.coachUserId),
  ],
);

export const availabilityExceptions = pgTable(
  "availability_exceptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    coachUserId: uuid("coach_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    startTime: time("start_time"),
    endTime: time("end_time"),
  },
  (t) => [
    check(
      "availability_exceptions_time_check",
      sql`(${t.startTime} is null and ${t.endTime} is null) or (${t.startTime} is not null and ${t.endTime} is not null and ${t.endTime} > ${t.startTime})`,
    ),
    index("availability_exceptions_coach_date_idx").on(t.coachUserId, t.date),
  ],
);

/**
 * NOTE: migration 0016 also adds two EXCLUDE USING gist constraints
 * (bookings_coach_no_overlap, bookings_student_no_overlap) over
 * (user, during) where status in ('pending','confirmed'). Drizzle cannot
 * express them, so they live only in the SQL migration; drizzle-kit will not
 * drop them on the next generate.
 */
export const bookings = pgTable(
  "bookings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    coachUserId: uuid("coach_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    studentUserId: uuid("student_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    coachName: text("coach_name").notNull(),
    studentName: text("student_name").notNull(),
    during: tstzrange("during").notNull(),
    status: text("status").notNull(),
    createdBy: text("created_by").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    cancelledBy: text("cancelled_by"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    respondedAt: timestamp("responded_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  },
  (t) => [
    check(
      "bookings_status_check",
      sql`${t.status} in ('pending', 'confirmed', 'declined', 'expired', 'cancelled')`,
    ),
    check(
      "bookings_created_by_check",
      sql`${t.createdBy} in ('student', 'coach')`,
    ),
    check(
      "bookings_cancelled_by_check",
      sql`${t.cancelledBy} is null or ${t.cancelledBy} in ('student', 'coach')`,
    ),
    check("bookings_during_not_empty", sql`not isempty(${t.during})`),
    check(
      "bookings_pending_has_expiry",
      sql`${t.status} <> 'pending' or ${t.expiresAt} is not null`,
    ),
    index("bookings_coach_idx").on(t.coachUserId),
    index("bookings_student_idx").on(t.studentUserId),
  ],
);

/** One coach application per user; a resubmission overwrites the row. */
export const coachProfiles = pgTable(
  "coach_profiles",
  {
    userId: uuid("user_id")
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    status: text("status").notNull(),
    fullName: text("full_name").notNull(),
    gym: text("gym").notNull(),
    intro: text("intro").notNull(),
    rejectReason: text("reject_reason"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull(),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewedBy: uuid("reviewed_by").references(() => users.id, {
      onDelete: "set null",
    }),
  },
  (t) => [
    check(
      "coach_profiles_status_check",
      sql`${t.status} in ('pending', 'approved', 'rejected')`,
    ),
  ],
);

/**
 * Comments between a coach and a student. One thread per pair and target: a
 * meal, a finished session, or the notes (both null). `coach_user_id` is the
 * pair's coach whoever wrote it; the name snapshot outlives a purged coach.
 */
export const coachComments = pgTable(
  "coach_comments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    coachUserId: uuid("coach_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    coachName: text("coach_name").notNull(),
    studentUserId: uuid("student_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    author: text("author").notNull(),
    mealId: uuid("meal_id").references(() => meals.id, { onDelete: "cascade" }),
    sessionId: uuid("session_id").references(() => workoutSessions.id, {
      onDelete: "cascade",
    }),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    /** When the other side first read it. */
    readAt: timestamp("read_at", { withTimezone: true }),
  },
  (t) => [
    check(
      "coach_comments_author_check",
      sql`${t.author} in ('coach', 'student')`,
    ),
    check(
      "coach_comments_body_length_check",
      sql`char_length(${t.body}) between 1 and 1000`,
    ),
    check(
      "coach_comments_one_target_check",
      sql`num_nonnulls(${t.mealId}, ${t.sessionId}) <= 1`,
    ),
    index("coach_comments_pair_created_idx").on(
      t.studentUserId,
      t.coachUserId,
      t.createdAt,
    ),
    index("coach_comments_meal_idx").on(t.mealId),
    index("coach_comments_session_idx").on(t.sessionId),
    // A coach's comments across students: the unread badge per student, the
    // coach's export, and the SET NULL scan when the coach is purged.
    index("coach_comments_coach_idx").on(t.coachUserId),
  ],
);

export const webhookEvents = pgTable("webhook_events", {
  eventId: text("event_id").primaryKey(),
  attempt: uuid("attempt").notNull(),
  leaseUntil: timestamp("lease_until", { withTimezone: true }).notNull(),
  completed: boolean("completed").notNull().default(false),
  aiStarted: boolean("ai_started").notNull().default(false),
});
