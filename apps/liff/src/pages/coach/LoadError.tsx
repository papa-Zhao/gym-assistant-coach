/** A load that failed for an ordinary reason, with a way to try again. */
export function LoadError({ onRetry }: { onRetry: () => void }) {
  return (
    <section className="card stack load-error">
      <p className="error-text" role="alert">
        沒有成功，請稍後再試。
      </p>
      <button type="button" className="secondary" onClick={onRetry}>
        重試
      </button>
    </section>
  );
}
