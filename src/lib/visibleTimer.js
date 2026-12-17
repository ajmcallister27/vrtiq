// Runs an interval only while the page is visible. Mobile browsers throttle
// timers in hidden tabs, but clear starting and stopping them saves wakeups and
// battery. Use runOnVisible to refresh once when the rider returns to the app.
export function startVisibleTimer(callback, delayMs, { runOnVisible = false } = {}) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {};
  let timer = null;
  const isVisible = () => document.visibilityState !== 'hidden';
  const stop = () => {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };
  const start = () => {
    stop();
    if (isVisible()) timer = setInterval(callback, delayMs);
  };
  const onVisibility = () => {
    if (isVisible()) {
      if (runOnVisible) callback();
      start();
    } else {
      stop();
    }
  };
  start();
  document.addEventListener('visibilitychange', onVisibility);
  return () => {
    stop();
    document.removeEventListener('visibilitychange', onVisibility);
  };
}
