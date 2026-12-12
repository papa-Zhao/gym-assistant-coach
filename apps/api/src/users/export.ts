import type { DataExport } from "@gac/shared";
import { and, asc, desc, eq, inArray, or, sql } from "drizzle-orm";
import type { StoredProgramDay } from "../ask/programs";
import {
  aiConversations,
  aiMessages,
  aiPrograms,
  aiUsageDaily,
  bodyMetrics,
  bookings,
  cardioEntries,
  coachComments,
  coachProfiles,
  coachSettings,
  coachStudents,
  consents,
  dataAccessLog,
  dataShareEvents,
  exercises,
  foods,
  mealItems,
  meals,
  templateItems,
  userProfiles,
  users,
  workoutSessionItems,
  workoutSessions,
  workoutSets,
  workoutTemplates,
} from "../db/schema";
import { visibleFood } from "../meals/repo";
import type { Db } from "./repo";

const FALLBACK_NAME = "LINE 使用者";
const iso = (d: Date | null) => (d === null ? null : d.toISOString());
const num = (v: string | null) => (v === null ? null : Number(v));

/** Groups rows by `key`, keeping each group in query order. */
function groupBy<T, K>(rows: T[], key: (row: T) => K): Map<K, T[]> {
  const out = new Map<K, T[]>();
  for (const row of rows) {
    const k = key(row);
    const list = out.get(k);
    if (list) list.push(row);
    else out.set(k, [row]);
  }
  return out;
}

/**
 * Everything the user has stored, for GET /me/export. One query per table,
 * each filtered to the user; built-in exercises and foods appear only as
 * names. Internal ids, the LINE id and photo keys are left out.
 */
export async function exportUserData(
  db: Db,
  userId: string,
  now: Date,
): Promise<DataExport> {
  const [
    account,
    consentRows,
    profileRows,
    metricRows,
    sessionRows,
    sessionItemRows,
    setRows,
    cardioRows,
    templateRows,
    templateItemRows,
    customExerciseRows,
    mealRows,
    mealItemRows,
    customFoodRows,
    conversationRows,
    messageRows,
    programRows,
    usageRows,
    coachRows,
    studentRows,
    settingsRows,
    bookingRows,
    shareEventRows,
    accessRows,
    applicationRows,
    commentRows,
    coachCommentRows,
  ] = await Promise.all([
    db
      .select({ displayName: users.displayName, createdAt: users.createdAt })
      .from(users)
      .where(eq(users.id, userId)),
    db
      .select({
        doc: consents.doc,
        version: consents.version,
        agreedAt: consents.agreedAt,
      })
      .from(consents)
      .where(eq(consents.userId, userId))
      .orderBy(asc(consents.agreedAt), asc(consents.doc)),
    db.select().from(userProfiles).where(eq(userProfiles.userId, userId)),
    db
      .select()
      .from(bodyMetrics)
      .where(eq(bodyMetrics.userId, userId))
      .orderBy(asc(bodyMetrics.createdAt), asc(bodyMetrics.measuredOn)),
    db
      .select({
        id: workoutSessions.id,
        performedOn: workoutSessions.performedOn,
        startedAt: workoutSessions.startedAt,
        endedAt: workoutSessions.endedAt,
        note: workoutSessions.note,
        aiAdvice: workoutSessions.aiAdvice,
        template: workoutTemplates.name,
      })
      .from(workoutSessions)
      .leftJoin(
        workoutTemplates,
        eq(workoutTemplates.id, workoutSessions.templateId),
      )
      .where(eq(workoutSessions.userId, userId))
      .orderBy(asc(workoutSessions.startedAt)),
    db
      .select({
        sessionId: workoutSessionItems.sessionId,
        exercise: exercises.nameZh,
        position: workoutSessionItems.position,
        targetSets: workoutSessionItems.targetSets,
        targetReps: workoutSessionItems.targetReps,
      })
      .from(workoutSessionItems)
      .innerJoin(
        workoutSessions,
        eq(workoutSessions.id, workoutSessionItems.sessionId),
      )
      .innerJoin(exercises, eq(exercises.id, workoutSessionItems.exerciseId))
      .where(eq(workoutSessions.userId, userId))
      .orderBy(asc(workoutSessionItems.position)),
    db
      .select({
        sessionId: workoutSets.sessionId,
        exercise: exercises.nameZh,
        setIndex: workoutSets.setIndex,
        reps: workoutSets.reps,
        weightKg: workoutSets.weightKg,
        rpe: workoutSets.rpe,
        restSec: workoutSets.restSec,
        completedAt: workoutSets.completedAt,
      })
      .from(workoutSets)
      .innerJoin(workoutSessions, eq(workoutSessions.id, workoutSets.sessionId))
      .innerJoin(exercises, eq(exercises.id, workoutSets.exerciseId))
      .where(eq(workoutSessions.userId, userId))
      .orderBy(asc(workoutSets.completedAt), asc(workoutSets.setIndex)),
    db
      .select({
        sessionId: cardioEntries.sessionId,
        exercise: exercises.nameZh,
        entryIndex: cardioEntries.entryIndex,
        durationMin: cardioEntries.durationMin,
        distanceKm: cardioEntries.distanceKm,
        inclinePct: cardioEntries.inclinePct,
        speedKmh: cardioEntries.speedKmh,
        level: cardioEntries.level,
        completedAt: cardioEntries.completedAt,
      })
      .from(cardioEntries)
      .innerJoin(
        workoutSessions,
        eq(workoutSessions.id, cardioEntries.sessionId),
      )
      .innerJoin(exercises, eq(exercises.id, cardioEntries.exerciseId))
      .where(eq(workoutSessions.userId, userId))
      .orderBy(asc(cardioEntries.completedAt), asc(cardioEntries.entryIndex)),
    db
      .select({
        id: workoutTemplates.id,
        name: workoutTemplates.name,
        createdAt: workoutTemplates.createdAt,
        assignedByCoachName: workoutTemplates.assignedByCoachName,
      })
      .from(workoutTemplates)
      .where(eq(workoutTemplates.userId, userId))
      .orderBy(asc(workoutTemplates.createdAt)),
    db
      .select({
        templateId: templateItems.templateId,
        exercise: exercises.nameZh,
        position: templateItems.position,
        sets: templateItems.sets,
        reps: templateItems.reps,
      })
      .from(templateItems)
      .innerJoin(
        workoutTemplates,
        eq(workoutTemplates.id, templateItems.templateId),
      )
      .innerJoin(exercises, eq(exercises.id, templateItems.exerciseId))
      .where(eq(workoutTemplates.userId, userId))
      .orderBy(asc(templateItems.position)),
    db
      .select({
        nameZh: exercises.nameZh,
        nameEn: exercises.nameEn,
        kind: exercises.kind,
        muscleGroup: exercises.muscleGroup,
        equipment: exercises.equipment,
        archivedAt: exercises.archivedAt,
      })
      .from(exercises)
      .where(eq(exercises.ownerUserId, userId))
      .orderBy(asc(exercises.nameZh)),
    db
      .select({
        id: meals.id,
        eatenOn: meals.eatenOn,
        mealType: meals.mealType,
        status: meals.status,
        source: meals.source,
        createdAt: meals.createdAt,
        updatedAt: meals.updatedAt,
        confirmedAt: meals.confirmedAt,
      })
      .from(meals)
      .where(eq(meals.userId, userId))
      .orderBy(asc(meals.createdAt)),
    db
      .select({
        mealId: mealItems.mealId,
        position: mealItems.position,
        name: mealItems.name,
        food: foods.name,
        grams: mealItems.grams,
        quantity: mealItems.quantity,
        unit: mealItems.unit,
        kcal: mealItems.kcal,
        proteinG: mealItems.proteinG,
        carbG: mealItems.carbG,
        fatG: mealItems.fatG,
        aiConfidence: mealItems.aiConfidence,
      })
      .from(mealItems)
      .innerJoin(meals, eq(meals.id, mealItems.mealId))
      .leftJoin(foods, and(eq(foods.id, mealItems.foodId), visibleFood(userId)))
      .where(eq(meals.userId, userId))
      .orderBy(asc(mealItems.position)),
    db
      .select({
        name: foods.name,
        aliases: foods.aliases,
        category: foods.category,
        kcalPer100g: foods.kcalPer100g,
        proteinPer100g: foods.proteinPer100g,
        carbPer100g: foods.carbPer100g,
        fatPer100g: foods.fatPer100g,
        servingDesc: foods.servingDesc,
        createdAt: foods.createdAt,
      })
      .from(foods)
      .where(eq(foods.ownerUserId, userId))
      .orderBy(asc(foods.createdAt)),
    db
      .select({
        id: aiConversations.id,
        startedAt: aiConversations.startedAt,
        endedAt: aiConversations.endedAt,
      })
      .from(aiConversations)
      .where(eq(aiConversations.userId, userId))
      .orderBy(asc(aiConversations.startedAt)),
    db
      .select({
        conversationId: aiMessages.conversationId,
        role: aiMessages.role,
        content: aiMessages.content,
        createdAt: aiMessages.createdAt,
      })
      .from(aiMessages)
      .innerJoin(
        aiConversations,
        eq(aiConversations.id, aiMessages.conversationId),
      )
      .where(eq(aiConversations.userId, userId))
      // On a time tie the question ("user") goes before its answer.
      .orderBy(asc(aiMessages.createdAt), desc(aiMessages.role)),
    db
      .select({ days: aiPrograms.days, createdAt: aiPrograms.createdAt })
      .from(aiPrograms)
      .where(eq(aiPrograms.userId, userId))
      .orderBy(asc(aiPrograms.createdAt)),
    db
      .select({
        day: aiUsageDaily.day,
        kind: aiUsageDaily.kind,
        count: aiUsageDaily.count,
      })
      .from(aiUsageDaily)
      .where(eq(aiUsageDaily.userId, userId))
      .orderBy(asc(aiUsageDaily.day), asc(aiUsageDaily.kind)),
    // Links where this user is the student: the other party is the coach.
    db
      .select({
        otherName: users.displayName,
        linkedAt: coachStudents.linkedAt,
        unlinkedAt: coachStudents.unlinkedAt,
      })
      .from(coachStudents)
      .innerJoin(users, eq(users.id, coachStudents.coachUserId))
      .where(eq(coachStudents.studentUserId, userId)),
    // Links where this user is the coach: the other party is the student.
    db
      .select({
        otherName: users.displayName,
        linkedAt: coachStudents.linkedAt,
        unlinkedAt: coachStudents.unlinkedAt,
      })
      .from(coachStudents)
      .innerJoin(users, eq(users.id, coachStudents.studentUserId))
      .where(eq(coachStudents.coachUserId, userId)),
    // The invite code is an access credential, so it is not selected.
    db
      .select({
        selfBookingEnabled: coachSettings.selfBookingEnabled,
        updatedAt: coachSettings.updatedAt,
      })
      .from(coachSettings)
      .where(eq(coachSettings.coachUserId, userId)),
    // Names are the snapshots stored on the booking, not current profiles.
    db
      .select({
        coachName: bookings.coachName,
        studentName: bookings.studentName,
        isStudent: eq(bookings.studentUserId, userId),
        startsAt: sql<Date>`lower(${bookings.during})`.mapWith(
          (v) => new Date(v),
        ),
        endsAt: sql<Date>`upper(${bookings.during})`.mapWith(
          (v) => new Date(v),
        ),
        status: bookings.status,
        createdBy: bookings.createdBy,
        cancelledBy: bookings.cancelledBy,
        createdAt: bookings.createdAt,
      })
      .from(bookings)
      .where(
        or(
          eq(bookings.studentUserId, userId),
          eq(bookings.coachUserId, userId),
        ),
      )
      .orderBy(asc(sql`lower(${bookings.during})`)),
    // Student side only; the coach name is the snapshot stored on the row.
    db
      .select({
        coachName: dataShareEvents.coachName,
        event: dataShareEvents.event,
        privacyVersion: dataShareEvents.privacyVersion,
        at: dataShareEvents.at,
      })
      .from(dataShareEvents)
      .where(eq(dataShareEvents.studentUserId, userId))
      .orderBy(asc(dataShareEvents.at)),
    db
      .select({
        coachName: dataAccessLog.coachName,
        resource: dataAccessLog.resource,
        accessedAt: dataAccessLog.accessedAt,
      })
      .from(dataAccessLog)
      .where(eq(dataAccessLog.studentUserId, userId))
      .orderBy(asc(dataAccessLog.accessedAt)),
    // Who reviewed it is another user's id, so it is not selected.
    db
      .select({
        status: coachProfiles.status,
        fullName: coachProfiles.fullName,
        gym: coachProfiles.gym,
        intro: coachProfiles.intro,
        rejectReason: coachProfiles.rejectReason,
        submittedAt: coachProfiles.submittedAt,
        reviewedAt: coachProfiles.reviewedAt,
      })
      .from(coachProfiles)
      .where(eq(coachProfiles.userId, userId)),
    // As the student: every coach's threads on the student's own data.
    db
      .select({
        author: coachComments.author,
        coachName: coachComments.coachName,
        mealDate: meals.eatenOn,
        sessionDate: workoutSessions.performedOn,
        body: coachComments.body,
        createdAt: coachComments.createdAt,
        readAt: coachComments.readAt,
      })
      .from(coachComments)
      .leftJoin(meals, eq(meals.id, coachComments.mealId))
      .leftJoin(
        workoutSessions,
        eq(workoutSessions.id, coachComments.sessionId),
      )
      .where(eq(coachComments.studentUserId, userId))
      .orderBy(asc(coachComments.createdAt), asc(coachComments.id)),
    // As the coach: only what the coach wrote, nothing about the student.
    db
      .select({
        mealId: coachComments.mealId,
        sessionId: coachComments.sessionId,
        body: coachComments.body,
        createdAt: coachComments.createdAt,
      })
      .from(coachComments)
      .where(
        and(
          eq(coachComments.coachUserId, userId),
          eq(coachComments.author, "coach"),
        ),
      )
      .orderBy(asc(coachComments.createdAt), asc(coachComments.id)),
  ]);

  const [user] = account;
  if (!user) throw new Error("exportUserData: unknown user");

  // Program days store exercise ids; export their names instead.
  const programs = programRows.map((p) => ({
    createdAt: p.createdAt,
    days: p.days as StoredProgramDay[],
  }));
  const programExerciseIds = [
    ...new Set(
      programs.flatMap((p) =>
        p.days.flatMap((d) => d.items.map((i) => i.exerciseId)),
      ),
    ),
  ];
  const exerciseNames = new Map(
    programExerciseIds.length === 0
      ? []
      : (
          await db
            .select({ id: exercises.id, nameZh: exercises.nameZh })
            .from(exercises)
            .where(inArray(exercises.id, programExerciseIds))
        ).map((e) => [e.id, e.nameZh] as const),
  );

  const itemsBySession = groupBy(sessionItemRows, (r) => r.sessionId);
  const setsBySession = groupBy(setRows, (r) => r.sessionId);
  const cardioBySession = groupBy(cardioRows, (r) => r.sessionId);
  const itemsByTemplate = groupBy(templateItemRows, (r) => r.templateId);
  const itemsByMeal = groupBy(mealItemRows, (r) => r.mealId);
  const messagesByConversation = groupBy(messageRows, (r) => r.conversationId);

  const [profile] = profileRows;
  const [settings] = settingsRows;
  const [application] = applicationRows;
  const bookingList = bookingRows.map((b) => ({
    role: b.isStudent ? ("coach" as const) : ("student" as const),
    otherName: (b.isStudent ? b.coachName : b.studentName) || FALLBACK_NAME,
    startsAt: b.startsAt.toISOString(),
    endsAt: b.endsAt.toISOString(),
    status: b.status,
    createdBy: b.createdBy,
    cancelledBy: b.cancelledBy,
    createdAt: b.createdAt.toISOString(),
  }));
  const coachLinks = [
    ...coachRows.map((l) => ({ role: "coach" as const, ...l })),
    ...studentRows.map((l) => ({ role: "student" as const, ...l })),
  ]
    .sort((x, y) => x.linkedAt.getTime() - y.linkedAt.getTime())
    .map((l) => ({
      role: l.role,
      otherName: l.otherName ?? FALLBACK_NAME,
      linkedAt: l.linkedAt.toISOString(),
      unlinkedAt: iso(l.unlinkedAt),
    }));

  return {
    exportedAt: now.toISOString(),
    account: {
      displayName: user.displayName,
      createdAt: user.createdAt.toISOString(),
    },
    consents: consentRows.map((c) => ({
      doc: c.doc,
      version: c.version,
      agreedAt: c.agreedAt.toISOString(),
    })),
    profile: profile
      ? {
          sex: profile.sex,
          birthYear: profile.birthYear,
          heightCm: Number(profile.heightCm),
          activityLevel: profile.activityLevel,
          goal: profile.goal,
          goalNote: profile.goalNote,
          targetKcal: profile.targetKcal,
          targetProteinG: profile.targetProteinG,
          targetCarbG: profile.targetCarbG,
          targetFatG: profile.targetFatG,
          targetsOverridden: profile.targetsOverridden,
          updatedAt: profile.updatedAt.toISOString(),
        }
      : null,
    bodyMetrics: metricRows.map((m) => ({
      measuredOn: m.measuredOn,
      weightKg: num(m.weightKg),
      bodyFatPct: num(m.bodyFatPct),
      waistCm: num(m.waistCm),
      createdAt: m.createdAt.toISOString(),
    })),
    workoutSessions: sessionRows.map((s) => ({
      performedOn: s.performedOn,
      startedAt: s.startedAt.toISOString(),
      endedAt: iso(s.endedAt),
      note: s.note,
      template: s.template,
      aiAdvice: s.aiAdvice,
      items: (itemsBySession.get(s.id) ?? []).map((i) => ({
        exercise: i.exercise,
        position: i.position,
        targetSets: i.targetSets,
        targetReps: i.targetReps,
      })),
      sets: (setsBySession.get(s.id) ?? []).map((x) => ({
        exercise: x.exercise,
        setIndex: x.setIndex,
        reps: x.reps,
        weightKg: Number(x.weightKg),
        rpe: num(x.rpe),
        restSec: x.restSec,
        completedAt: x.completedAt.toISOString(),
      })),
      cardio: (cardioBySession.get(s.id) ?? []).map((c) => ({
        exercise: c.exercise,
        entryIndex: c.entryIndex,
        durationMin: c.durationMin,
        distanceKm: num(c.distanceKm),
        inclinePct: num(c.inclinePct),
        speedKmh: num(c.speedKmh),
        level: c.level,
        completedAt: c.completedAt.toISOString(),
      })),
    })),
    workoutTemplates: templateRows.map((t) => ({
      name: t.name,
      createdAt: t.createdAt.toISOString(),
      assignedByCoachName: t.assignedByCoachName,
      items: (itemsByTemplate.get(t.id) ?? []).map((i) => ({
        exercise: i.exercise,
        position: i.position,
        sets: i.sets,
        reps: i.reps,
      })),
    })),
    customExercises: customExerciseRows.map((e) => ({
      ...e,
      archivedAt: iso(e.archivedAt),
    })),
    meals: mealRows.map((m) => ({
      eatenOn: m.eatenOn,
      mealType: m.mealType,
      status: m.status,
      source: m.source,
      createdAt: m.createdAt.toISOString(),
      updatedAt: m.updatedAt.toISOString(),
      confirmedAt: iso(m.confirmedAt),
      items: (itemsByMeal.get(m.id) ?? []).map((i) => ({
        position: i.position,
        name: i.name,
        food: i.food,
        quantity: Number(i.quantity),
        unit: i.unit,
        grams: i.grams === null ? null : Number(i.grams),
        kcal: i.kcal,
        proteinG: Number(i.proteinG),
        carbG: Number(i.carbG),
        fatG: Number(i.fatG),
        aiConfidence: num(i.aiConfidence),
      })),
    })),
    customFoods: customFoodRows.map((f) => ({
      name: f.name,
      aliases: f.aliases,
      category: f.category,
      kcalPer100g: Number(f.kcalPer100g),
      proteinPer100g: num(f.proteinPer100g),
      carbPer100g: num(f.carbPer100g),
      fatPer100g: num(f.fatPer100g),
      servingDesc: f.servingDesc,
      createdAt: f.createdAt.toISOString(),
    })),
    aiConversations: conversationRows.map((c) => ({
      startedAt: c.startedAt.toISOString(),
      endedAt: iso(c.endedAt),
      messages: (messagesByConversation.get(c.id) ?? []).map((m) => ({
        role: m.role,
        content: m.content,
        createdAt: m.createdAt.toISOString(),
      })),
    })),
    aiPrograms: programs.map((p) => ({
      createdAt: p.createdAt.toISOString(),
      days: p.days.map((d) => ({
        name: d.name,
        items: d.items.map((i) => ({
          exercise: exerciseNames.get(i.exerciseId) ?? null,
          sets: i.sets,
          reps: i.reps,
        })),
      })),
    })),
    aiUsage: usageRows,
    coachLinks,
    dataShareEvents: shareEventRows.map((e) => ({
      coachName: e.coachName,
      // Limited to these two by data_share_events_event_check.
      event: e.event as "granted" | "revoked",
      privacyVersion: e.privacyVersion,
      at: e.at.toISOString(),
    })),
    dataAccessLog: accessRows.map((a) => ({
      coachName: a.coachName,
      resource: a.resource,
      accessedAt: a.accessedAt.toISOString(),
    })),
    bookings: bookingList,
    coachSettings: settings
      ? {
          selfBookingEnabled: settings.selfBookingEnabled,
          updatedAt: settings.updatedAt.toISOString(),
        }
      : null,
    coachApplication: application
      ? {
          ...application,
          submittedAt: application.submittedAt.toISOString(),
          reviewedAt: iso(application.reviewedAt),
        }
      : null,
    comments: commentRows.map((c) => ({
      // Limited to these two by coach_comments_author_check.
      author: c.author as "coach" | "student",
      coachName: c.coachName,
      target:
        c.mealDate !== null
          ? { kind: "meal" as const, date: c.mealDate }
          : c.sessionDate !== null
            ? { kind: "session" as const, date: c.sessionDate }
            : { kind: "notes" as const },
      body: c.body,
      createdAt: c.createdAt.toISOString(),
      readAt: iso(c.readAt),
    })),
    commentsAsCoach: coachCommentRows.map((c) => ({
      author: "coach" as const,
      kind:
        c.mealId !== null
          ? ("meal" as const)
          : c.sessionId !== null
            ? ("session" as const)
            : ("notes" as const),
      body: c.body,
      createdAt: c.createdAt.toISOString(),
    })),
  };
}
