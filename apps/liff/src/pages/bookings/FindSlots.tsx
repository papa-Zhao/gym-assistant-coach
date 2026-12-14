import { useState } from "react";
import { taipeiDate } from "@gac/shared";
import { failureMessage } from "../../api";
import type { MyCoachAvailability } from "../../bookingApi";
import {
  bookingLabel,
  dateLabel,
  timeLabel,
} from "../coach/availabilityFormat";
import { ConfirmRow } from "../workout/ConfirmRow";

interface FindSlotsProps {
  availability: MyCoachAvailability;
  /** Resolves "slot_taken" on a 409; rejects on any other failure. */
  onBook: (startsAt: string) => Promise<"ok" | "slot_taken">;
}

const FAILED = "沒有成功，請稍後再試。";

function groupByDay(slots: string[]): { date: string; slots: string[] }[] {
  const days = new Map<string, string[]>();
  for (const s of slots) {
    const date = taipeiDate(new Date(s));
    days.set(date, [...(days.get(date) ?? []), s]);
  }
  return [...days].map(([date, list]) => ({ date, slots: list }));
}

export function FindSlots({ availability, onBook }: FindSlotsProps) {
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { coach, slots } = availability;

  if (!coach)
    return (
      <section className="card">
        <p className="muted">還沒有加入教練，請向教練索取邀請連結</p>
      </section>
    );
  if (!coach.selfBookingEnabled)
    return (
      <section className="card">
        <p className="muted">目前由教練幫你排課</p>
      </section>
    );

  const confirm = async (startsAt: string) => {
    setBusy(true);
    setError(null);
    try {
      const result = await onBook(startsAt);
      if (result === "slot_taken") setError("這個時段剛被約走了");
      setPicked(null);
    } catch (err) {
      setError(failureMessage(err, FAILED));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}
      {slots.length === 0 ? (
        <section className="card">
          <p className="muted">這兩週沒有可預約的時段</p>
        </section>
      ) : (
        <section className="card stack">
          {groupByDay(slots).map((day) => (
            <div key={day.date} className="slot-day">
              <h2>{dateLabel(day.date)}</h2>
              <div className="chips">
                {day.slots.map((s) => (
                  <button
                    key={s}
                    type="button"
                    className="chip num"
                    disabled={busy}
                    aria-pressed={picked === s}
                    onClick={() => {
                      setError(null);
                      setPicked(s);
                    }}
                  >
                    {timeLabel(s)}
                  </button>
                ))}
              </div>
              {picked && day.slots.includes(picked) && (
                <ConfirmRow
                  label="確認預約"
                  message={`預約 ${bookingLabel(picked)}？`}
                  confirmLabel="預約"
                  busy={busy}
                  onConfirm={() => void confirm(picked)}
                  onCancel={() => setPicked(null)}
                />
              )}
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
