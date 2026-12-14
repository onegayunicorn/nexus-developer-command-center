// Screen Wake Lock: keeps the device display awake while long AI audits,
// telemetry monitoring, or build generations run. Auto-reacquires when the tab
// becomes visible again and degrades gracefully if the browser restricts it.
export function initWakeLock({ onState, onError }) {
  let wakeLock = null;
  let active = false;
  let supported = typeof navigator !== 'undefined' && 'wakeLock' in navigator;

  async function request() {
    if (!supported) { onError?.('unsupported'); return false; }
    try {
      wakeLock = await navigator.wakeLock.request('screen');
      active = true;
      onState?.(true);
      // Auto-release handled by browser; reacquire on visibility change.
      return true;
    } catch (e) {
      active = false;
      onError?.(e?.name || 'denied');
      return false;
    }
  }

  async function release() {
    if (wakeLock) {
      try { await wakeLock.release(); } catch (e) { /* already released */ }
    }
    wakeLock = null;
    active = false;
    onState?.(false);
  }

  async function toggle() {
    if (active) { await release(); return false; }
    return await request();
  }

  // Re-request when the tab becomes visible again (lock was auto-released).
  if (document.visibilitychange !== undefined) {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && active) request();
    });
  }

  return {
    get active() { return active; },
    get supported() { return supported; },
    request,
    release,
    toggle,
  };
}
