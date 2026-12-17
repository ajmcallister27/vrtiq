// The landing page loads the app in a same-origin iframe for the device demo
// at /app/?preview=1. Preview mode keeps demo controls separate from the real
// app's saved settings and skips anonymous presence counting.

let previewFlag = null;

export function isPreviewMode() {
  if (previewFlag !== null) return previewFlag;
  try {
    previewFlag = typeof window !== 'undefined'
      && new URLSearchParams(window.location.search).get('preview') === '1';
  } catch {
    previewFlag = false;
  }
  return previewFlag;
}

/**
 * Replace localStorage with a small in-memory store in preview mode. The
 * values start from URL parameters so a demo reload keeps its settings, but
 * nothing touches the visitor's real vrtIQ preferences on the same origin.
 */
export function installPreviewStorage() {
  if (!isPreviewMode() || typeof window === 'undefined') return false;
  try {
    const params = new URLSearchParams(window.location.search);
    const memory = new Map();
    const seed = {
      vrtiq_onboarding_v1: params.get('onboarding') || 'fallback',
      vrtiq_theme: params.get('theme') || 'system',
      vrtiq_sim_offline: params.get('offline') === '1' ? '1' : '0',
      vrtiq_sim_battery: params.get('battery') || '',
      vrtiq_selected_resorts: params.get('resorts') || JSON.stringify(['alpental', 'snoqualmie-west']),
    };
    for (const [key, value] of Object.entries(seed)) {
      if (value !== null && value !== undefined && value !== '') memory.set(key, String(value));
    }
    const storage = {
      getItem: (key) => (memory.has(String(key)) ? memory.get(String(key)) : null),
      setItem: (key, value) => { memory.set(String(key), String(value)); },
      removeItem: (key) => { memory.delete(String(key)); },
      clear: () => { memory.clear(); },
      key: (index) => [...memory.keys()][index] ?? null,
      get length() { return memory.size; },
    };
    Object.defineProperty(window, 'localStorage', { configurable: true, get: () => storage });
    return true;
  } catch {
    return false;
  }
}
