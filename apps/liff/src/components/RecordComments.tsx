import { useId, useState } from "react";
import type { ThreadSummary } from "@gac/shared";
import { CommentThread, type CommentThreadProps } from "./CommentThread";
import { Icon } from "./Icon";

interface RecordCommentsProps extends Omit<
  CommentThreadProps,
  "collapse" | "composer" | "onComments" | "unread"
> {
  /** From the record list; absent when the record has no comments. */
  summary: ThreadSummary | undefined;
  open: boolean;
  onToggle: () => void;
}

/**
 * The 「留言」 toggle at the bottom of a meal or session card, and the card's
 * thread when open (newest few first, composer inline).
 */
export function RecordComments({
  summary,
  open,
  onToggle,
  ...thread
}: RecordCommentsProps) {
  // Once opened, the thread itself is the truth: all read, its own count.
  const [opened, setOpened] = useState<ThreadSummary | null>(null);
  const shown = opened ?? summary;
  const count = shown?.count ?? 0;
  const unread = shown?.unread ?? 0;
  const panelId = useId();

  return (
    <div className="record-comments">
      <button
        type="button"
        className="comment-toggle"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={onToggle}
      >
        <Icon name="chat" size={16} />
        {count > 0 ? `留言 ${count}` : "留言"}
        {unread > 0 && (
          <>
            <span className="comment-dot" aria-hidden="true" />
            <span className="sr-only">{`，${unread} 則新留言`}</span>
          </>
        )}
      </button>
      {open && (
        <div id={panelId} className="record-comments-panel">
          <CommentThread
            {...thread}
            collapse
            unread={unread}
            onComments={(comments) =>
              setOpened({ count: comments.length, unread: 0 })
            }
          />
        </div>
      )}
    </div>
  );
}
