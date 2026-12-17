/** Asks again, and says so while it waits. It stays focusable: a disabled
 *  button would drop the keyboard reader back to the top of the page. */
export function RetryButton({ busy, label, waiting, onRetry }) {
  return <button type="button" className="landing-button landing-button--small" aria-disabled={busy || undefined}
    onClick={() => { if (!busy) onRetry(); }}>{busy ? waiting : label}</button>;
}
