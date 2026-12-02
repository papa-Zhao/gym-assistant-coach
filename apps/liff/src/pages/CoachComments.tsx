import { useEffect, useId, useState, type ReactNode } from "react";
import type {
  StudentCommentsInbox,
  StudentNotesResponse,
  ThreadSummary,
} from "@gac/shared";
import { shortDate } from "../bodyMetricsView";
import {
  addMyNote,
  deleteMyComment,
  getCommentsInbox,
  getMyNotes,
} from "../commentApi";
import { CommentThread } from "../components/CommentThread";
import { Icon } from "../components/Icon";
import { Skeleton } from "../components/Skeleton";
import { STUDENT_EMPTY, fatalOnly, myRecordThread } from "./MyRecordComments";
import { isAuthExpired } from "./workout/fields";

interface CoachCommentsProps {
  onFatal: (err?: unknown) => void;
}

interface Data {
  inbox: StudentCommentsInbox;
  notes: StudentNotesResponse;
}

type Group = StudentNotesResponse["groups"][number];
type InboxRecord = StudentCommentsInbox["records"][number];

/** The unread number on a row, hidden from screen readers in favour of text. */
function Unread({ count }: { count: number }) {
  if (count === 0) return null;
  return (
    <>
      <span className="comment-count-badge num" aria-hidden="true">
        {count}
      </span>
      <span className="sr-only">{`，${count} 則新留言`}</span>
    </>
  );
}

/** A row that opens a thread in place below it. */
function ThreadRow({
  name,
  detail,
  unread = 0,
  open,
  onToggle,
  children,
}: {
  name: string;
  detail: string;
  unread?: number;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const panelId = useId();
  return (
    <div className="comment-row">
      <button
        type="button"
        className="row"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={onToggle}
      >
        <span className="row-name comment-row-name">
          <span className="num">{name}</span>
          <span className="muted">{detail}</span>
        </span>
        <Unread count={unread} />
        <Icon
          name={open ? "chevronUp" : "chevronDown"}
          className="row-chevron"
        />
      </button>
      {open && (
        <div id={panelId} className="comment-row-panel">
          {children}
        </div>
      )}
    </div>
  );
}

const resolved = (group: Group) => () => Promise.resolve(group.thread);

/**
 * The student's 「教練留言」 page: the current coach's notes, the comments on
 * their records, then former coaches' notes (read-only). Every thread's
 * composer follows the thread.
 */
export function CoachComments({ onFatal }: CoachCommentsProps) {
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // One row open at a time: `meal:<id>`, `session:<id>` or `coach:<index>`.
  const [openKey, setOpenKey] = useState<string | null>(null);
  // Record threads opened on this page: all read, their own count.
  const [seen, setSeen] = useState<Partial<Record<string, ThreadSummary>>>({});

  useEffect(() => {
    let live = true;
    // The inbox first: reading the notes marks them read.
    getCommentsInbox()
      .then(async (inbox) => ({ inbox, notes: await getMyNotes() }))
      .then(
        (res) => {
          if (live) setData(res);
        },
        (err: unknown) => {
          if (!live) return;
          if (isAuthExpired(err)) onFatal(err);
          else setFailed(true);
        },
      );
    return () => {
      live = false;
    };
  }, [attempt, onFatal]);

  const toggle = (key: string) =>
    setOpenKey((open) => (open === key ? null : key));

  const head = (
    <>
      <a className="back-link" href="/bookings">
        <Icon name="chevronLeft" size={18} />
        約課
      </a>
      <h1>教練留言</h1>
    </>
  );

  if (data === null)
    return (
      <main className="coach-comments">
        {head}
        {failed ? (
          <section className="card stack">
            <p className="error-text" role="alert">
              載入失敗，請稍後再試。
            </p>
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setFailed(false);
                setAttempt((a) => a + 1);
              }}
            >
              重新載入
            </button>
          </section>
        ) : (
          <Skeleton layout="rows" />
        )}
      </main>
    );

  const { inbox, notes } = data;
  const current = notes.groups.find((g) => g.current);
  const former = notes.groups.filter((g) => !g.current);
  const report = fatalOnly(onFatal);

  const recordRow = (r: InboxRecord) => {
    const key = `${r.kind}:${r.id}`;
    const { count, unread } = seen[key] ?? r;
    const name = `${shortDate(r.date)}・${r.title}`;
    return (
      <ThreadRow
        key={key}
        name={name}
        detail={`${count} 則留言`}
        unread={unread}
        open={openKey === key}
        onToggle={() => toggle(key)}
      >
        <CommentThread
          {...myRecordThread(r.kind, r.id, onFatal)}
          collapse
          unread={r.unread}
          label={`${name}的留言`}
          composerLabel={r.kind === "meal" ? "回覆這一餐" : "回覆這次訓練"}
          onComments={(comments) =>
            setSeen((s) => ({
              ...s,
              [key]: { count: comments.length, unread: 0 },
            }))
          }
        />
      </ThreadRow>
    );
  };

  return (
    <main className="coach-comments">
      {head}
      {current && (
        <>
          <h2 className="section-label">{`整體備註・${current.coachName}`}</h2>
          <section className="card">
            <CommentThread
              load={resolved(current)}
              send={addMyNote}
              remove={deleteMyComment}
              report={report}
              collapse
              unread={inbox.notesUnread}
              label={`和${current.coachName}的整體備註`}
              composerLabel={`寫給${current.coachName}`}
              placeholder="想問教練的事…"
              otherParty="教練"
              empty={STUDENT_EMPTY}
            />
          </section>
        </>
      )}
      <h2 className="section-label">紀錄上的留言</h2>
      <section className="card list comment-rows">
        {inbox.records.length === 0
          ? STUDENT_EMPTY
          : inbox.records.map(recordRow)}
      </section>
      {former.length > 0 && (
        <>
          <h2 className="section-label">以前的教練</h2>
          <section className="card list comment-rows">
            {former.map((g, i) => (
              <ThreadRow
                key={`coach:${i}`}
                name={`整體備註・${g.coachName}`}
                detail={`${g.thread.comments.length} 則・只能閱讀`}
                open={openKey === `coach:${i}`}
                onToggle={() => toggle(`coach:${i}`)}
              >
                <CommentThread
                  load={resolved(g)}
                  send={addMyNote}
                  remove={deleteMyComment}
                  report={report}
                  collapse
                  label={`和${g.coachName}的整體備註`}
                  composerLabel={`寫給${g.coachName}`}
                  otherParty="教練"
                  empty={STUDENT_EMPTY}
                />
              </ThreadRow>
            ))}
          </section>
        </>
      )}
    </main>
  );
}
