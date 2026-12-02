/**
 * An unread number badge. The number is hidden from screen readers, which
 * read 「，N 則新留言」 instead. Renders nothing at 0.
 */
export function UnreadCount({ count }: { count: number }) {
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
