import { useEffect, useState } from "react";
import type { DataShareStatus, ThreadSummary } from "@gac/shared";
import { ApiHttpError, isNotFound } from "../api";
import { getDataShare } from "../coachApi";
import {
  addMyRecordComment,
  deleteMyComment,
  getMyRecordThread,
  type RecordKind,
} from "../commentApi";
import type {
  CommentThreadProps,
  Recovery,
  ThreadOp,
} from "../components/CommentThread";
import { RecordComments } from "../components/RecordComments";
import { isAuthExpired } from "./workout/fields";

/** The student-side empty thread text. */
export const STUDENT_EMPTY = <p className="muted">教練還沒有留言。</p>;

/**
 * Why the student cannot reply to a record thread: sharing is off (with a
 * link to turn it back on) or there is no current coach. Asks the API only
 * when shown, which is only when `canReply` is false.
 */
function ClosedReason({ onFatal }: { onFatal: (err?: unknown) => void }) {
  const [share, setShare] = useState<DataShareStatus | "failed" | null>(null);
  useEffect(() => {
    let live = true;
    getDataShare().then(
      (res) => {
        if (live) setShare(res);
      },
      (err: unknown) => {
        if (!live) return;
        if (isAuthExpired(err)) onFatal(err);
        else setShare("failed");
      },
    );
    return () => {
      live = false;
    };
  }, [onFatal]);

  if (share === null) return null;
  if (share !== "failed" && share.coach && !share.granted)
    return (
      <>
        <p>分享已關閉，教練看不到新留言。重新開啟分享就能回覆。</p>
        <a href="/settings">前往設定</a>
      </>
    );
  if (share !== "failed" && !share.coach)
    return <p>已解除綁定，無法回覆。你仍然可以閱讀和刪除自己的留言。</p>;
  return <p>現在無法回覆。</p>;
}

/** An expired session goes to `onFatal`; the thread shows the rest itself. */
export const fatalOnly =
  (onFatal: (err?: unknown) => void) =>
  (err: unknown): boolean => {
    if (!isAuthExpired(err)) return false;
    onFatal(err);
    return true;
  };

/**
 * A student record thread's `recover`. A 403 on send means replying just
 * closed (sharing off, or no coach): load again so the reason shows. A 404
 * means the record is gone (it never depends on the link), or on delete that
 * the comment already is.
 */
export async function recoverRecord(
  err: unknown,
  op: ThreadOp,
): Promise<Recovery> {
  if (op === "send" && err instanceof ApiHttpError && err.status === 403)
    return "reload";
  if (isNotFound(err)) return op === "remove" ? "removed" : "gone";
  return "report";
}

/**
 * The student's notes' `recover`: a 403 on send means the coach is no longer
 * linked; a 404 on delete that the comment is already gone.
 */
export async function recoverNotes(
  err: unknown,
  op: ThreadOp,
): Promise<Recovery> {
  if (op === "send" && err instanceof ApiHttpError && err.status === 403)
    return "reload";
  if (op === "remove" && isNotFound(err)) return "removed";
  return "report";
}

type ThreadCalls = Pick<
  CommentThreadProps,
  | "load"
  | "send"
  | "remove"
  | "report"
  | "recover"
  | "closedReason"
  | "otherParty"
  | "empty"
>;

/** The thread calls and student copy for one of the student's records. */
export function myRecordThread(
  kind: RecordKind,
  id: string,
  onFatal: (err?: unknown) => void,
): ThreadCalls {
  return {
    load: () => getMyRecordThread(kind, id),
    send: (body, binding) => addMyRecordComment(kind, id, body, binding),
    remove: deleteMyComment,
    report: fatalOnly(onFatal),
    recover: recoverRecord,
    closedReason: <ClosedReason onFatal={onFatal} />,
    otherParty: "教練",
    empty: STUDENT_EMPTY,
  };
}

interface MyRecordCommentsProps {
  kind: RecordKind;
  id: string;
  /** Names the record, e.g. 「10/5・推日」. */
  title: string;
  /** The composer label, e.g. 「回覆這次訓練」. */
  replyLabel: string;
  placeholder: string;
  summary: ThreadSummary | undefined;
  open: boolean;
  onToggle: () => void;
  onFatal: (err?: unknown) => void;
}

/** The 「留言」 toggle and thread on one of the student's own records. */
export function MyRecordComments({
  kind,
  id,
  title,
  replyLabel,
  placeholder,
  summary,
  open,
  onToggle,
  onFatal,
}: MyRecordCommentsProps) {
  return (
    <RecordComments
      {...myRecordThread(kind, id, onFatal)}
      summary={summary}
      open={open}
      onToggle={onToggle}
      label={`${title}的留言`}
      composerLabel={replyLabel}
      placeholder={placeholder}
    />
  );
}
