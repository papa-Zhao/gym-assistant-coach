import { useCallback, useState } from "react";
import { failureMessage } from "./api";
import type { AuthState, ConsentResult } from "./auth";
import { route } from "./router";
import { Splash } from "./components/Splash";
import { AdminApplications } from "./pages/AdminApplications";
import { Apply } from "./pages/Apply";
import { BodyMetrics } from "./pages/BodyMetrics";
import { CoachComments } from "./pages/CoachComments";
import { Consent } from "./pages/Consent";
import { Profile } from "./pages/Profile";
import { Records } from "./pages/Records";
import { Join } from "./pages/Join";
import { Settings } from "./pages/Settings";
import { Bookings } from "./pages/bookings/Bookings";
import { CoachHome } from "./pages/coach/CoachHome";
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
  /** LIFF id, used to build invite links. */
  liffId?: string;
  onClose: () => void;
  /** Records consent from the consent page; `ready` swaps in the page. */
  onConsent?: () => Promise<ConsentResult>;
}

export function recordDate(search: string, today: string) {
  const date = new URLSearchParams(search).get("date");
  if (
    !date ||
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    date < "0001-01-01" ||
    date > today
  )
    return today;
  const parsed = new Date(date + "T00:00:00Z");
  return Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === date
    ? date
    : today;
}
export function App({
  state,
  pathname,
  search = "",
  today,
  liffId = "",
  onClose,
  onConsent = async () => ({ kind: "failed" }),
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
          return <Settings today={today} onClose={onClose} onFatal={onFatal} />;
        case "records":
          return (
            <Records
              onFatal={onFatal}
              today={today}
              initialDate={recordDate(search, today)}
            />
          );
        case "body":
          return <BodyMetrics onFatal={onFatal} />;
        case "workouts":
          return <WorkoutHistory onFatal={onFatal} />;
        case "meal": {
          const params = new URLSearchParams(search);
          return (
            <MealEdit
              commentFocus={
                params.get("focus") === "comments"
                  ? Math.max(
                      0,
                      Number.parseInt(params.get("unread") ?? "", 10) || 0,
                    )
                  : null
              }
              id={params.get("id")}
              type={params.get("type")}
              today={recordDate(search, today)}
              onDone={() => {
                const date = recordDate(search, today);
                window.location.assign(
                  date === today ? "/records" : `/records?date=${date}`,
                );
              }}
              onFatal={onFatal}
            />
          );
        }
        case "workout":
          return <WorkoutHome onFatal={onFatal} onClose={onClose} />;
        case "join":
          return (
            <Join
              code={new URLSearchParams(search).get("code")}
              onClose={onClose}
              onFatal={onFatal}
            />
          );
        case "coach":
          return <CoachHome liffId={liffId} onFatal={onFatal} />;
        case "bookings":
          return <Bookings liffId={liffId} onFatal={onFatal} />;
        case "comments":
          return <CoachComments onFatal={onFatal} />;
        case "apply":
          return <Apply onFatal={onFatal} />;
        case "admin":
          return <AdminApplications onFatal={onFatal} />;
      }
      break;
    case "consent_required":
      return <Consent onAccept={onConsent} />;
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
