import { useState } from "react";
import { failureMessage } from "../../api";
import { setSelfBooking } from "../../coachApi";
import { isAuthExpired } from "../workout/fields";
import { ExceptionsEditor } from "./ExceptionsEditor";
import { WeeklyRulesEditor } from "./WeeklyRulesEditor";

interface CoachSettingsProps {
  selfBookingEnabled: boolean;
  onChange: (enabled: boolean) => void;
  onFatal: (err?: unknown) => void;
}

export function CoachSettings({
  selfBookingEnabled,
  onChange,
  onFatal,
}: CoachSettingsProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggle = async (enabled: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const next = await setSelfBooking(enabled);
      onChange(next.selfBookingEnabled);
    } catch (err) {
      if (isAuthExpired(err)) return onFatal(err);
      setError(failureMessage(err, "沒有成功，請稍後再試。"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <section className="card stack">
        <div className="switch-row">
          <label htmlFor="self-booking">學員可自行預約</label>
          <input
            id="self-booking"
            type="checkbox"
            role="switch"
            checked={selfBookingEnabled}
            disabled={busy}
            onChange={(e) => void toggle(e.target.checked)}
          />
        </div>
        <p className="muted">關閉後，學員只能由你排課</p>
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}
      </section>
      <WeeklyRulesEditor onFatal={onFatal} />
      <ExceptionsEditor onFatal={onFatal} />
    </>
  );
}
