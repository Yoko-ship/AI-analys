/** Whether the connection can afford pages the reader has not asked for. */
export function canPreload(connection) {
  return !connection?.saveData && !/(^|-)2g$/.test(connection?.effectiveType || "");
}

/** Download pages one after another while the browser is idle. Returns a stop function. */
export function preloadWhenIdle(views, browser = globalThis) {
  if (!canPreload(browser.navigator?.connection)) return () => {};
  let stopped = false;
  // Safari has no requestIdleCallback; a pause after the first screen does the same job.
  const idle = browser.requestIdleCallback
    ? run => browser.requestIdleCallback(run, { timeout: 3000 })
    : run => browser.setTimeout(run, 800);
  const queue = [...views];
  const next = () => {
    const view = queue.shift();
    if (stopped || !view) return;
    // A failed early download is silent: opening the page tries again.
    view.preload().catch(() => {}).then(() => { if (!stopped) idle(next); });
  };
  idle(next);
  return () => { stopped = true; };
}
