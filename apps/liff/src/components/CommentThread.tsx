import {
  Fragment,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  COMMENT_LIMITS,
  taipeiDate,
  type Comment,
  type CommentThread as ThreadData,
} from "@gac/shared";
import { failureMessage } from "../api";
import { shortDate } from "../bodyMetricsView";
import { ConfirmRow } from "../pages/workout/ConfirmRow";
import { Icon } from "./Icon";

/** The call that failed. */
export type ThreadOp = "load" | "send" | "remove";

/**
 * What a failed call means, decided before `report` sees it:
 * - `report`: hand it to `report` (and show the usual failure if unhandled);
 * - `gone`: the record was deleted; the thread shows that instead;
 * - `reload`: load the thread again (say, replying just closed);
 * - `removed`: the comment was already deleted; drop it as if deleted now;
 * - `failed`: show the usual failure without `report`.
 */
export type Recovery = "report" | "gone" | "reload" | "removed" | "failed";

export interface CommentThreadProps {
  load: () => Promise<ThreadData>;
  /** Loads the thread again for a `reload` recovery; defaults to `load`. */
  reload?: () => Promise<ThreadData>;
  send: (body: string, binding?: ThreadData["binding"]) => Promise<Comment>;
  remove: (commentId: string) => Promise<void>;
  /** 404/403 and auth errors go here; the component shows its own retry for the rest. */
  report: (err: unknown) => boolean; // true = handled by the parent
  /** Looks at a failed call first; without it every failure goes to `report`. */
  recover?: (err: unknown, op: ThreadOp) => Promise<Recovery>;
  /** Shown instead of the composer when `canReply` is false. */
  closedReason?: ReactNode;
  /** Accessible name of the thread, e.g. 「午餐的留言」. */
  label: string;
  /** The composer's visible label, e.g. 「回覆這一餐」. */
  composerLabel: string;
  placeholder?: string;
  /** Name on the other party's comments; defaults to the comment's coach name. */
  theirName?: string;
  /** Who also loses a deleted comment: 「學員」 or 「教練」. */
  otherParty: string;
  /** Shown while the thread has no comments. */
  empty: ReactNode;
  /** The other party's unread comments when the thread was opened. */
  unread?: number;
  scrollOnOpen?: boolean;
  /** "bottom" pins the composer to the bottom of the screen (one thread per page). */
  composer?: "inline" | "bottom";
  /** Show only the newest few, with a button for the earlier ones. */
  collapse?: boolean;
  /** Called with the comments after each load, send and delete. */
  onComments?: (comments: Comment[]) => void;
}

/** Comments shown by a collapsed thread. */
const SHOWN = 3;
/** The character count shows from here on. */
const COUNT_FROM = 900;
/** How long 「已刪除」 stays on screen. */
const TOAST_MS = 3000;
const FAILED = "沒有成功，請稍後再試。";
const SEND_FAILED = "沒有送出，請檢查網路後再試一次。留言內容還在。";
const GONE = "這筆紀錄已刪除。";

const thousands = (n: number) => n.toLocaleString("en-US");

const clockFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Taipei",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
/** ISO instant -> Taipei `HH:mm`. */
const clock = (iso: string) => clockFormat.format(new Date(iso));
/** ISO instant -> Taipei `M/D`. */
const dayOf = (iso: string) => shortDate(taipeiDate(new Date(iso)));

/**
 * The first of the other party's `unread` newest comments. Reading a thread
 * marks all of them read, so the unread ones are always their newest.
 */
function firstUnread(comments: Comment[], unread: number): string | null {
  let seen = 0;
  let id: string | null = null;
  for (let i = comments.length - 1; i >= 0 && seen < unread; i--) {
    const c = comments[i]!;
    if (!c.mine) {
      seen++;
      id = c.id;
    }
  }
  return id;
}

/**
 * One comment thread: the comments oldest first with a day marker per day,
 * a 「以下是新留言」 line above the first unread one, and a composer. The
 * viewer may delete their own comments after confirming.
 */
export function CommentThread({
  load,
  reload,
  send,
  remove,
  report,
  recover,
  closedReason,
  label,
  composerLabel,
  placeholder,
  theirName,
  otherParty,
  empty,
  unread = 0,
  scrollOnOpen = true,
  composer = "inline",
  collapse = false,
  onComments,
}: CommentThreadProps) {
  const [thread, setThread] = useState<ThreadData | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // Fixed when the thread loads, so the line stays while it is open.
  const [newFrom, setNewFrom] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [draft, setDraft] = useState("");
  // The body being sent, shown faded at the end of the thread.
  const [pending, setPending] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleted, setDeleted] = useState(false);
  // The record was deleted while the thread was open.
  const [gone, setGone] = useState(false);
  const id = useId();
  const dividerRef = useRef<HTMLParagraphElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const scrolled = useRef(false);
  // A send or delete that settles after the thread closed does nothing.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  /** Runs `recover` (or says `report`) for a failed call. */
  const recoveryFor = (err: unknown, op: ThreadOp): Promise<Recovery> =>
    recover
      ? recover(err, op).catch(() => "failed" as const)
      : Promise.resolve("report");

  const fetchThread = useEffectEvent(() => load());
  const recoverLoad = useEffectEvent((err: unknown) =>
    recoveryFor(err, "load"),
  );
  const reportLoad = useEffectEvent((err: unknown) => report(err));
  const unreadAtOpen = useEffectEvent(() => unread);
  useEffect(() => {
    let live = true;
    fetchThread().then(
      (res) => {
        if (!live) return;
        setNewFrom(firstUnread(res.comments, unreadAtOpen()));
        setThread(res);
      },
      async (err: unknown) => {
        if (!live) return;
        const next = await recoverLoad(err);
        if (!live) return;
        if (next === "gone") setGone(true);
        else if (next === "failed" || !reportLoad(err)) setLoadFailed(true);
      },
    );
    return () => {
      live = false;
    };
  }, [attempt]);

  // On open: to the first unread comment, or else to the newest.
  useEffect(() => {
    if (!scrollOnOpen || thread === null || scrolled.current) return;
    scrolled.current = true;
    const divider = dividerRef.current;
    if (divider) divider.scrollIntoView?.({ block: "center" });
    else endRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [thread, scrollOnOpen]);

  // The 「已刪除」 toast goes away by itself.
  useEffect(() => {
    if (!deleted) return;
    const timer = setTimeout(() => setDeleted(false), TOAST_MS);
    return () => clearTimeout(timer);
  }, [deleted]);

  const notify = useEffectEvent((comments: Comment[]) =>
    onComments?.(comments),
  );
  const comments = thread?.comments;
  useEffect(() => {
    if (comments) notify(comments);
  }, [comments]);

  if (gone)
    return (
      <p className="muted comment-gone" role="status">
        {GONE}
      </p>
    );

  if (thread === null)
    return loadFailed ? (
      <div className="comment-load-error">
        <p className="error-text" role="alert">
          {FAILED}
        </p>
        <button
          type="button"
          className="secondary"
          onClick={() => {
            setLoadFailed(false);
            setAttempt((a) => a + 1);
          }}
        >
          重試
        </button>
      </div>
    ) : (
      <p className="muted comment-loading">載入留言中…</p>
    );

  const body = draft.trim();
  const over = body.length - COMMENT_LIMITS.bodyMax;
  const sending = pending !== null;
  const countId = `${id}-count`;
  const errorId = `${id}-error`;
  const describedBy =
    [over > 0 && errorId, body.length > COUNT_FROM && countId]
      .filter(Boolean)
      .join(" ") || undefined;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (sending || body.length === 0 || over > 0) return;
    setPending(body);
    setSendError(null);
    setDeleted(false);
    try {
      const added = await (thread?.binding
        ? send(body, thread.binding)
        : send(body));
      if (!mounted.current) return;
      setThread((t) => t && { ...t, comments: [...t.comments, added] });
      setDraft("");
    } catch (err) {
      const next = await recoveryFor(err, "send");
      if (!mounted.current) return;
      if (next === "gone") setGone(true);
      else if (next === "reload") await reloadAfterSend();
      else if (next === "failed" || !report(err))
        setSendError(failureMessage(err, SEND_FAILED));
    } finally {
      if (mounted.current) setPending(null);
    }
  };

  /** Loads the thread again after a refused send; the draft stays. */
  const reloadAfterSend = async () => {
    try {
      const res = await (reload ?? load)();
      if (!mounted.current) return;
      if (
        thread?.binding &&
        res.binding &&
        res.binding.bindingVersion !== thread.binding.bindingVersion
      ) {
        setThread({ ...thread, canReply: false });
        setSendError("教練綁定已變更，請重新整理後再留言。");
      } else {
        setThread(res);
      }
    } catch (err) {
      if (mounted.current && !report(err)) setSendError(SEND_FAILED);
    }
  };

  const dropComment = (commentId: string) => {
    setThread(
      (t) =>
        t && { ...t, comments: t.comments.filter((c) => c.id !== commentId) },
    );
    setConfirming(null);
    setDeleted(true);
  };

  const removeOne = async (commentId: string) => {
    setDeleting(true);
    setDeleteError(null);
    setDeleted(false);
    try {
      await remove(commentId);
      if (!mounted.current) return;
      dropComment(commentId);
    } catch (err) {
      const next = await recoveryFor(err, "remove");
      if (!mounted.current) return;
      if (next === "removed") dropComment(commentId);
      else if (next === "gone") setGone(true);
      else if (next === "failed" || !report(err))
        setDeleteError(failureMessage(err, FAILED));
    } finally {
      if (mounted.current) setDeleting(false);
    }
  };

  const all = thread.comments;
  const dividerAt =
    newFrom === null ? -1 : all.findIndex((c) => c.id === newFrom);
  let start = collapse && !expanded ? Math.max(0, all.length - SHOWN) : 0;
  // Never hide the first unread comment.
  if (dividerAt >= 0) start = Math.min(start, dividerAt);
  const shown = all.slice(start);

  return (
    <div
      className={
        composer === "bottom"
          ? "comment-thread composer-bottom"
          : "comment-thread"
      }
    >
      <div className="comment-log" role="log" aria-label={label}>
        {start > 0 && (
          <button
            type="button"
            className="text-button comment-earlier"
            onClick={() => setExpanded(true)}
          >
            {`顯示較早的 ${start} 則`}
          </button>
        )}
        {all.length === 0 && pending === null && (
          <div className="comment-empty">{empty}</div>
        )}
        {shown.map((c, i) => {
          const day = dayOf(c.createdAt);
          const prev = shown[i - 1];
          const bubbleId = `${id}-${c.id}`;
          return (
            <Fragment key={c.id}>
              {(prev === undefined || dayOf(prev.createdAt) !== day) && (
                <p className="comment-day">
                  <span className="num">{day}</span>
                </p>
              )}
              {c.id === newFrom && (
                <p className="comment-new-divider" ref={dividerRef}>
                  以下是新留言
                </p>
              )}
              <div className={c.mine ? "comment mine" : "comment theirs"}>
                <p className="comment-meta">
                  {!c.mine && (
                    <span className="comment-who">
                      {theirName ?? c.coachName}
                    </span>
                  )}
                  <span className="num">{clock(c.createdAt)}</span>
                </p>
                <p className="comment-bubble" id={bubbleId}>
                  {c.body}
                </p>
                {c.mine &&
                  (confirming === c.id ? (
                    <ConfirmRow
                      label="確認刪除"
                      message={`刪除這則留言？刪除後${otherParty}也看不到。`}
                      confirmLabel="刪除"
                      busy={deleting}
                      onConfirm={() => void removeOne(c.id)}
                      onCancel={() => setConfirming(null)}
                    />
                  ) : (
                    <button
                      type="button"
                      className="text-button comment-delete"
                      aria-describedby={bubbleId}
                      onClick={() => {
                        setDeleteError(null);
                        setConfirming(c.id);
                      }}
                    >
                      刪除
                    </button>
                  ))}
              </div>
            </Fragment>
          );
        })}
        {pending !== null && (
          <div className="comment mine pending">
            <p className="comment-meta">
              <span>送出中…</span>
            </p>
            <p className="comment-bubble">{pending}</p>
          </div>
        )}
        <div className="comment-end" ref={endRef} />
      </div>
      <p className="comment-toast" role="status">
        {deleted ? "已刪除" : ""}
      </p>
      {deleteError && (
        <p className="error-text comment-error" role="alert">
          {deleteError}
        </p>
      )}
      {thread.canReply ? (
        <form
          className={
            composer === "bottom"
              ? "bottom-bar comment-bar comment-composer"
              : "comment-composer"
          }
          onSubmit={(e) => void submit(e)}
        >
          <label htmlFor={`${id}-box`}>{composerLabel}</label>
          <div className="comment-field-row">
            <textarea
              id={`${id}-box`}
              rows={composer === "bottom" ? 1 : 2}
              value={draft}
              placeholder={placeholder}
              disabled={sending}
              aria-invalid={over > 0 || undefined}
              aria-describedby={describedBy}
              onChange={(e) => {
                setDraft(e.target.value);
                setSendError(null);
              }}
            />
            <button
              type="submit"
              disabled={sending || body.length === 0 || over > 0}
            >
              {sending ? "送出中…" : sendError ? "再試一次" : "送出"}
            </button>
          </div>
          {body.length > COUNT_FROM && (
            <p
              id={countId}
              className={
                over > 0 ? "comment-count over num" : "comment-count num"
              }
            >
              {`${thousands(body.length)} / ${thousands(COMMENT_LIMITS.bodyMax)}`}
            </p>
          )}
          {over > 0 && (
            <p id={errorId} className="field-error error-text">
              <Icon name="alert" size={16} />
              {`留言最多 ${thousands(COMMENT_LIMITS.bodyMax)} 字，請刪掉 ${thousands(over)} 字。`}
            </p>
          )}
          {sendError && (
            <p className="error-text comment-error" role="alert">
              <Icon name="alert" size={16} />
              {sendError}
            </p>
          )}
        </form>
      ) : (
        closedReason && (
          <div className="comment-closed" role="note">
            <Icon name="info" size={16} />
            <div>{closedReason}</div>
          </div>
        )
      )}
    </div>
  );
}
