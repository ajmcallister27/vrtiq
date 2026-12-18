// Saved onboarding choice and routing goal helpers.

export const ONBOARDING_KEY = 'vrtiq_onboarding_v1';
export const ROUTING_GOAL_KEY = 'vrtiq_routing_goal';

export function getOnboardingMode() {
  try {
    const value = typeof localStorage !== 'undefined' ? localStorage.getItem(ONBOARDING_KEY) : null;
    return value === 'location' || value === 'fallback' ? value : null;
  } catch {
    return null;
  }
}

export function setOnboardingMode(mode) {
  const normalized = mode === 'location' ? 'location' : 'fallback';
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(ONBOARDING_KEY, normalized);
  } catch { /* ignore */ }
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('vrtiq:onboarding', { detail: normalized }));
  return normalized;
}

export function resetOnboardingForDemo() {
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(ONBOARDING_KEY);
  } catch { /* ignore */ }
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('vrtiq:onboarding', { detail: null }));
}

export function getRoutingGoal() {
  try {
    const value = typeof localStorage !== 'undefined' ? localStorage.getItem(ROUTING_GOAL_KEY) : null;
    return ['most_vert', 'green_runs', 'blue_runs', 'black_runs', 'double_black_runs', 'terrain_park', 'shortest_lines', 'balanced'].includes(value) ? value : 'balanced';
  } catch {
    return 'balanced';
  }
}

export function setRoutingGoal(goal) {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(ROUTING_GOAL_KEY, goal);
  } catch { /* ignore */ }
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('vrtiq:goal', { detail: goal }));
}
