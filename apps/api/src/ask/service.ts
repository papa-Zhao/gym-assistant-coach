import type { AskResponse } from "@gac/shared";
import type { Advisor } from "../ai/advisor";
import { withAiUse } from "../ai/usage";
import type { Claim, Commit } from "../internal/webhook-events";
import type { Db } from "../users/repo";
import { createProgram } from "./programs";
import { shapeProgram } from "./program";
import { MEDICAL_NOTICE } from "./safety";
import { getBuiltinLibrary } from "../workouts/library";
import { adviceText, shapeAdvice } from "./advice";
import { buildAskContext, loadAskContext, todayLine } from "./context";
import { appendExchange, recentTurns } from "./repo";

/** One question to the coach: counts a daily use, answers, and keeps the exchange. */
export async function askCoach(
  deps: {
    db: Db;
    commit?: Commit | undefined;
    claim?: Claim | undefined;
    sessionSecret: Uint8Array;
    advisor: Advisor;
    now: () => Date;
  },
  userId: string,
  question: string,
): Promise<AskResponse> {
  const { db, advisor } = deps;
  const commit: Commit = deps.commit ?? ((write) => write(db));
  const now = deps.now();
  await deps.claim?.();

  const library = (await getBuiltinLibrary(db)).filter(
    (e) => e.kind === "strength",
  );

  let data: Awaited<ReturnType<typeof loadAskContext>> | undefined;
  const outcome = await withAiUse(deps, userId, "chat", now, async () => {
    data = await loadAskContext(db, userId, now);
    const history = await recentTurns(db, userId, now);
    return advisor.ask({
      context: buildAskContext(data),
      history,
      question,
      library,
    });
  });

  const end = (r: AskResponse) => commit(async () => r);
  if (outcome.kind !== "done") return end({ outcome: outcome.kind });
  const result = outcome.result;
  if (result.kind === "refused") return end({ outcome: "refused" });
  if (result.kind === "invalid" || !data)
    return end({ outcome: "unavailable" });

  const advice = shapeAdvice(result.advice, {
    question,
    floorKcal: data.floorKcal,
    todayLine: todayLine(data),
  });
  const days = advice.notices.includes(MEDICAL_NOTICE)
    ? []
    : shapeProgram(result.advice.program, library);
  return commit(async (tx): Promise<AskResponse> => {
    if (days.length > 0) {
      const id = await createProgram(
        tx,
        userId,
        days.map((d) => ({
          name: d.name,
          items: d.items.map(({ exerciseId, sets, reps }) => ({
            exerciseId,
            sets,
            reps,
          })),
        })),
        now,
      );
      advice.program = {
        id,
        days: days.map((d) => ({
          name: d.name,
          items: d.items.map(({ nameZh, sets, reps }) => ({
            nameZh,
            sets,
            reps,
          })),
        })),
      };
    }
    await appendExchange(
      tx,
      userId,
      question,
      adviceText(advice),
      { input: result.usage.input, output: result.usage.output },
      now,
    );
    return { outcome: "answer", advice };
  });
}
