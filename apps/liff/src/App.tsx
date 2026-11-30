import { useCallback, useState } from "react";
import { failureMessage } from "./api";
import type { AuthState } from "./auth";
import { route } from "./router";
import { Splash } from "./components/Splash";
import { BodyMetrics } from "./pages/BodyMetrics";
import { Profile } from "./pages/Profile";
import { Records } from "./pages/Records";
import { Settings } from "./pages/Settings";
import { MealEdit } from "./pages/meal/MealEdit";
import { WorkoutHistory } from "./pages/WorkoutHistory";
import { WorkoutHome } from "./pages/workout/WorkoutHome";

interface AppProps {
  state: AuthState;
  pathname: string;
  /** `location.search`, e.g. `?id=…` for the meal page. */
  search?: string;
  /** Taipei calendar date (`YYYY-MM-DD`) used for age and target maths. */
  today: string;
  onClose: () => void;
}

export function App({
  state,
  pathname,
  search = "",
  today,
  onClose,
}: AppProps) {
  // `failure` holds the error a page gave up on (null until then).
  const [failure, setFailure] = useState<{ err: unknown } | null>(null);
  const shown: AuthState = failure ? { kind: "error" } : state;
  const onFatal = useCallback((err?: unknown) => setFailure({ err }), []);

  switch (shown.kind) {
    case "loading":
      return <Splash />;
    case "ready":
      switch (route(pathname)) {
        case "profile":
          return (
            <Profile
              today={today}
              initialStep={
                new URLSearchParams(search).get("step") === "1" ? 1 : 2
              }
              onClose={onClose}
              onFatal={onFatal}
            />
          );
        case "settings":
          return <Settings today={today} onClose={onClose} />;
        case "records":
          return <Records onFatal={onFatal} />;
        case "body":
          return <BodyMetrics onFatal={onFatal} />;
        case "workouts":
          return <WorkoutHistory onFatal={onFatal} />;
        case "meal": {
          const params = new URLSearchParams(search);
          return (
            <MealEdit
              id={params.get("id")}
              type={params.get("type")}
              today={today}
              onFatal={onFatal}
            />
          );
        }
        case "workout":
          return <WorkoutHome onFatal={onFatal} onClose={onClose} />;
      }
      break;
    case "consent_required":
      return (
        <main>
          <section className="card">
            <h1>還差一步</h1>
            <p>
              請回到 LINE 聊天室，按下「我已滿 18
              歲，同意並開始」後再打開這個頁面。
            </p>
            <p>
              如果你之前同意過，代表服務條款與隱私權政策已更新，需要重新確認。
            </p>
            <button type="button" onClick={onClose}>
              回到聊天室
            </button>
          </section>
        </main>
      );
    case "error":
      return (
        <main>
          <section className="card">
            <p>
              {failureMessage(failure?.err, "連線出了點問題，請稍後再試。")}
            </p>
            <button type="button" onClick={() => window.location.reload()}>
              重新整理
            </button>
          </section>
        </main>
      );
  }
}
