import { useCallback, useEffect, useState } from "react";
import {
  BOOKING_WINDOW_DAYS,
  addDays,
  taipeiDate,
  type MyBookingsResponse,
  type StudentBooking,
} from "@gac/shared";
import { ApiHttpError } from "../../api";
import {
  acceptInvite,
  book,
  cancelBooking,
  declineInvite,
  getMyBookings,
  getMyCoachAvailability,
  type MyCoachAvailability,
} from "../../bookingApi";
import { getMe } from "../../coachApi";
import { getCommentsInbox } from "../../commentApi";
import { Icon } from "../../components/Icon";
import { Skeleton } from "../../components/Skeleton";
import { CoachHome } from "../coach/CoachHome";
import { bookingLabel } from "../coach/availabilityFormat";
import { isAuthExpired } from "../workout/fields";
import { FindSlots } from "./FindSlots";
import { MyLessons } from "./MyLessons";

interface BookingsProps {
  liffId: string;
  onFatal: (err?: unknown) => void;
}

type Tab = "lessons" | "slots";

type Data =
  | { kind: "loading" }
  | { kind: "coach" }
  | {
      kind: "student";
      bookings: MyBookingsResponse | null;
      availability: MyCoachAvailability | null;
    };

const isConflict = (err: unknown) =>
  err instanceof ApiHttpError && err.status === 409;

/**
 * The way to the coach's comments, with the unread count. Shown with or
 * without a coach: a former coach's comments can still be read.
 */
function CommentsEntry({ unread }: { unread: number }) {
  return (
    <section className="card list comments-entry">
      <a className="row" href="/comments">
        <span className="row-icon">
          <Icon name="chat" size={18} />
        </span>
        <span className="row-name">教練留言</span>
        {unread > 0 && (
          <>
            <span className="comment-count-badge num" aria-hidden="true">
              {unread}
            </span>
            <span className="sr-only">{`，${unread} 則新留言`}</span>
          </>
        )}
        <Icon name="chevronRight" className="row-chevron" />
      </a>
    </section>
  );
}

export function Bookings({ liffId, onFatal }: BookingsProps) {
  const [data, setData] = useState<Data>({ kind: "loading" });
  const [tab, setTab] = useState<Tab>("lessons");
  const [booked, setBooked] = useState<string | null>(null);
  const [bookingsFailed, setBookingsFailed] = useState(false);
  const [availabilityFailed, setAvailabilityFailed] = useState(false);
  const [unread, setUnread] = useState(0);

  const patch = useCallback(
    (next: {
      bookings?: MyBookingsResponse;
      availability?: MyCoachAvailability;
    }) => setData((d) => (d.kind === "student" ? { ...d, ...next } : d)),
    [],
  );

  const loadBookings = useCallback(async () => {
    try {
      patch({ bookings: await getMyBookings() });
      setBookingsFailed(false);
    } catch (err) {
      if (isAuthExpired(err)) onFatal(err);
      else setBookingsFailed(true);
    }
  }, [onFatal, patch]);

  const loadAvailability = useCallback(async () => {
    try {
      const from = taipeiDate(new Date());
      patch({
        availability: await getMyCoachAvailability(
          from,
          addDays(from, BOOKING_WINDOW_DAYS - 1),
        ),
      });
      setAvailabilityFailed(false);
    } catch (err) {
      if (isAuthExpired(err)) onFatal(err);
      else setAvailabilityFailed(true);
    }
  }, [onFatal, patch]);

  // A failure only hides the number.
  const loadUnread = useCallback(async () => {
    try {
      setUnread((await getCommentsInbox()).unread);
    } catch (err) {
      if (isAuthExpired(err)) onFatal(err);
    }
  }, [onFatal]);

  useEffect(() => {
    let live = true;
    getMe().then(
      (me) => {
        if (!live) return;
        if (me.role === "coach") return setData({ kind: "coach" });
        setData({ kind: "student", bookings: null, availability: null });
        void loadBookings();
        void loadAvailability();
        void loadUnread();
      },
      (err: unknown) => {
        if (live) onFatal(err);
      },
    );
    return () => {
      live = false;
    };
  }, [onFatal, loadBookings, loadAvailability, loadUnread]);

  if (data.kind === "coach")
    return <CoachHome liffId={liffId} onFatal={onFatal} />;

  const retry = () => {
    void loadBookings();
    void loadAvailability();
  };
  const failure = (bookingsFailed || availabilityFailed) && (
    <section className="card stack">
      <p className="error-text" role="alert">
        載入失敗，請稍後再試。
      </p>
      <button type="button" className="secondary" onClick={retry}>
        重新載入
      </button>
    </section>
  );

  const entry = data.kind === "student" && <CommentsEntry unread={unread} />;

  if (data.kind === "loading" || !data.bookings || !data.availability)
    return failure ? (
      <main>
        {entry}
        {failure}
      </main>
    ) : (
      <main>
        {entry}
        <Skeleton layout="rows" />
      </main>
    );

  const { bookings, availability } = data;
  const lessonCount = bookings.upcoming.filter(
    (b) => b.status === "confirmed" || b.status === "pending",
  ).length;

  const guard = async <T,>(action: () => Promise<T>): Promise<T> => {
    try {
      return await action();
    } catch (err) {
      if (isAuthExpired(err)) onFatal(err);
      throw err;
    }
  };

  const cancel = (id: string) =>
    guard(async () => {
      setBooked(null);
      let result: "ok" | "too_late" = "ok";
      try {
        await cancelBooking(id);
      } catch (err) {
        if (!isConflict(err)) {
          // e.g. 404: already cancelled elsewhere. Show the error, then refresh.
          await loadBookings();
          throw err;
        }
        result = "too_late";
      }
      await loadBookings();
      return result;
    });

  // A 409 here can only be invite_expired. The list is reloaded either way.
  const respond = (
    id: string,
    action: (id: string) => Promise<unknown>,
    done?: string,
  ) =>
    guard(async () => {
      setBooked(null);
      try {
        await action(id);
      } catch (err) {
        if (isAuthExpired(err)) throw err;
        await loadBookings();
        if (!isConflict(err)) throw err;
        return "expired" as const;
      }
      if (done) setBooked(done);
      await loadBookings();
      return "ok" as const;
    });

  const accept = (b: StudentBooking) =>
    respond(b.id, acceptInvite, `已接受 ${bookingLabel(b.startsAt)}`);
  const decline = (b: StudentBooking) => respond(b.id, declineInvite);

  const reserve = (startsAt: string) =>
    guard(async () => {
      try {
        await book(startsAt);
      } catch (err) {
        // Expired session: guard goes fatal once; skip the reload.
        if (isAuthExpired(err)) throw err;
        // 409 slot_taken, or e.g. 403 when the coach just turned booking off.
        await loadAvailability();
        if (!isConflict(err)) throw err;
        return "slot_taken" as const;
      }
      setBooked(`已預約 ${bookingLabel(startsAt)}`);
      setTab("lessons");
      await Promise.all([loadBookings(), loadAvailability()]);
      return "ok" as const;
    });

  const select = (next: Tab) => {
    setTab(next);
    setBooked(null);
  };

  return (
    <main className="bookings-page">
      <h1>約課</h1>
      {entry}
      <div className="segmented">
        <button
          type="button"
          aria-pressed={tab === "lessons"}
          onClick={() => select("lessons")}
        >
          我的課・{lessonCount}
        </button>
        <button
          type="button"
          aria-pressed={tab === "slots"}
          onClick={() => select("slots")}
        >
          找空檔
        </button>
      </div>
      {failure}
      {booked && (
        <p className="status-pill" role="status">
          {booked}
        </p>
      )}
      {tab === "lessons" ? (
        <MyLessons
          upcoming={bookings.upcoming}
          history={bookings.history}
          onCancel={cancel}
          onAccept={accept}
          onDecline={decline}
          onFindSlots={() => select("slots")}
        />
      ) : (
        <FindSlots availability={availability} onBook={reserve} />
      )}
    </main>
  );
}
