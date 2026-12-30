// At a glance: the best lift now (tap to change mode), pinned lifts, one large alerts toggle, offline state, and the Lift times link.
// Saved data stays on screen while fresh data loads, so the page never blanks.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, BatteryWarning, BellOff, BellRing, Check, ChevronDown, Clock3, MapPin, Route, Star, WifiOff, X } from 'lucide-react';
import { api } from '@/api/client';
import { useDeviceConditions } from '@/lib/DeviceConditions';
import { useTracking } from '@/lib/TrackingContext';
import { cacheBoard, cacheLatestBoard, getCachedBoard, getLatestCachedBoard } from '@/lib/offlineStore';
import { isOfflineNow, prefersLowData } from '@/lib/deviceState';
import { startVisibleTimer } from '@/lib/visibleTimer';
import { getOnboardingMode, getRoutingGoal, setOnboardingMode, setRoutingGoal } from '@/lib/onboarding';
import { getPinnedLiftIds } from '@/lib/pins';
import { GOAL_DESCRIPTIONS, GOAL_LABELS, formatClockTime, formatLiftSchedule, provenanceText } from '@/lib/format';
import { pickBestOfflineLift } from '@/lib/reachable';
import { liftStatusRank, sortLifts } from '@/lib/sortLists';
import { buildAlertsTestCue, buildNextLiftCue } from '@/lib/cues';
import {
  enableNotifications, getNotificationPermission, notificationsSupported, readNotificationsEnabled, writeNotificationsEnabled,
} from '@/lib/notifications';
import { getQueueSideEntries, pickFasterQueueSide, queueSideHint, QUEUE_SIDE_HINT } from '@/lib/queue';
import { WaitBadge, LiftStatusPill, LiftMotionBadge } from '@/components/Badges';
import CurrentRideCard from '@/components/CurrentRideCard';
import PrivacyModal from '@/components/PrivacyModal';

const DEFAULT_RESORTS = ['alpental', 'snoqualmie-west'];
const SELECTED_KEY = 'vrtiq_selected_resorts';
const RESORT_NAMES = {
  alpental: 'Alpental',
  'snoqualmie-central': 'Summit at Snoqualmie-Central',
  'snoqualmie-west': 'Summit at Snoqualmie-West',
};
const MODE_GOALS = ['balanced', 'most_vert', 'green_runs', 'blue_runs', 'black_runs', 'double_black_runs', 'terrain_park', 'shortest_lines'];

// Keep the last At a glance data in memory so moving between pages shows the
// current text at once while fresh data loads in the background.
let glanceBoardCache = null;
const glanceRecommendationCache = new Map();

function sameJson(a, b) {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

async function readCachedBoard(resortIds) {
  const cached = await getCachedBoard(resortIds);
  if (cached?.data) return cached;
  const latest = await getLatestCachedBoard();
  if (!latest?.data?.resorts?.some((resort) => resortIds.includes(resort.id))) return null;
  return {
    data: { ...latest.data, resorts: latest.data.resorts.filter((resort) => resortIds.includes(resort.id)) },
    cachedAt: latest.cachedAt,
  };
}

function readSelectedResorts() {
  try {
    const saved = JSON.parse(localStorage.getItem(SELECTED_KEY) || 'null');
    if (Array.isArray(saved) && saved.length > 0) {
      const valid = saved.filter((id) => typeof id === 'string' && id);
      if (valid.length > 0) return [...new Set(valid)];
    }
  } catch { /* ignore */ }
  return DEFAULT_RESORTS;
}

/**
 * At a glance is the big, simple view for cold hands and quick looks:
 * the best lift now, pinned lifts, and one large button to Lift times.
 * Every control lives on the Lift times page.
 */
export default function Home() {
  const {
    isOffline, batterySaver, batteryLevel, audioEnabled, setAudioEnabled, pendingCount, prefetchNeuralCue, speak, stopSpeaking,
  } = useDeviceConditions();
  const tracking = useTracking();
  const [selectedResorts] = useState(readSelectedResorts);

  // Follow the resort the rider is actually at. Otherwise show the first
  // mountain on their Lift times board. Mountains are chosen on Lift times.
  const trackingResortId = tracking.onboardingMode === 'location' && tracking.snapshot?.resort_id
    && tracking.snapshot.state !== 'OUTSIDE_RESORT'
    ? tracking.snapshot.resort_id
    : null;
  const resortId = trackingResortId || selectedResorts[0] || DEFAULT_RESORTS[0];
  const boardResortIds = useMemo(
    () => [...new Set([resortId, ...selectedResorts])],
    [resortId, selectedResorts]
  );
  const boardKey = boardResortIds.join(',');
  const [goal, setGoalState] = useState(getRoutingGoal);
  const [board, setBoard] = useState(() => (glanceBoardCache?.key === boardKey ? glanceBoardCache.data : null));
  const [cachedAt, setCachedAt] = useState(() => (glanceBoardCache?.key === boardKey ? glanceBoardCache.cachedAt : null));
  const [recommendation, setRecommendation] = useState(
    () => glanceRecommendationCache.get(`${resortId}|${goal}`) || null
  );
  const [recommendationLoading, setRecommendationLoading] = useState(true);
  const [pinned, setPinned] = useState(getPinnedLiftIds);
  const [now, setNow] = useState(() => new Date());
  const [onboarding, setOnboardingState] = useState(getOnboardingMode);
  const [notificationsOn, setNotificationsOn] = useState(() => readNotificationsEnabled());
  const [notificationPermission, setNotificationPermission] = useState(() => getNotificationPermission());
  const [alertMessage, setAlertMessage] = useState('');
  const [modeOpen, setModeOpen] = useState(false);
  const persistedRouteRef = useRef('');
  const boardRef = useRef(board);
  const boardKeyRef = useRef(boardKey);
  const recommendationRef = useRef(recommendation);
  const recommendationKeyRef = useRef(recommendation ? `${resortId}|${goal}` : '');
  const modeDialogRef = useRef(null);
  boardKeyRef.current = boardKey;

  useEffect(() => {
    const handler = (event) => setGoalState(event.detail || getRoutingGoal());
    window.addEventListener('vrtiq:goal', handler);
    return () => window.removeEventListener('vrtiq:goal', handler);
  }, []);

  useEffect(() => {
    const sync = (event) => setPinned(Array.isArray(event?.detail) ? event.detail : getPinnedLiftIds());
    const onStorage = (event) => { if (event.key === 'vrtiq_pinned_lifts') setPinned(getPinnedLiftIds()); };
    window.addEventListener('vrtiq:pins', sync);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('vrtiq:pins', sync);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  useEffect(() => {
    const handler = (event) => setOnboardingState(event.detail ?? null);
    window.addEventListener('vrtiq:onboarding', handler);
    return () => window.removeEventListener('vrtiq:onboarding', handler);
  }, []);

  useEffect(() => {
    const syncNotifications = () => {
      setNotificationsOn(readNotificationsEnabled());
      setNotificationPermission(getNotificationPermission());
    };
    window.addEventListener('vrtiq:notifications', syncNotifications);
    window.addEventListener('focus', syncNotifications);
    return () => {
      window.removeEventListener('vrtiq:notifications', syncNotifications);
      window.removeEventListener('focus', syncNotifications);
    };
  }, []);

  const applyBoard = useCallback((data, nextCachedAt = null) => {
    if (!data) return;
    glanceBoardCache = { key: boardKeyRef.current, data, cachedAt: nextCachedAt };
    if (sameJson(boardRef.current, data)) {
      setCachedAt(nextCachedAt);
      return;
    }
    boardRef.current = data;
    setBoard(data);
    setCachedAt(nextCachedAt);
  }, []);

  const applyRecommendation = useCallback((result, key, { cache = false } = {}) => {
    if (!result) return;
    if (cache) glanceRecommendationCache.set(key, result);
    const sameKey = recommendationKeyRef.current === key;
    recommendationKeyRef.current = key;
    if (sameKey && sameJson(recommendationRef.current, result)) return;
    recommendationRef.current = result;
    setRecommendation(result);
  }, []);

  const loadBoard = useCallback(async () => {
    if (isOfflineNow()) {
      const cached = await readCachedBoard(boardResortIds);
      if (cached?.data) applyBoard(cached.data, cached.cachedAt);
      return;
    }
    try {
      const data = await api.board(boardResortIds);
      applyBoard(data, null);
      cacheBoard(boardResortIds, data).catch(() => {});
      cacheLatestBoard(data).catch(() => {});
    } catch {
      // Keep the current text on screen. Use saved data only when nothing is shown yet.
      if (boardRef.current) return;
      const cached = await readCachedBoard(boardResortIds);
      if (cached?.data) applyBoard(cached.data, cached.cachedAt);
    }
  }, [boardResortIds, applyBoard]);

  useEffect(() => { loadBoard(); }, [loadBoard, isOffline]);

  // Show saved At a glance data at once on a fresh load, then refresh quietly.
  useEffect(() => {
    let cancelled = false;
    if (boardRef.current) return undefined;
    readCachedBoard(boardResortIds).then((cached) => {
      if (cancelled || boardRef.current || !cached?.data) return;
      applyBoard(cached.data, cached.cachedAt);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [boardResortIds, applyBoard]);

  useEffect(() => {
    const delay = (batterySaver || prefersLowData()) ? 60_000 : 30_000;
    const tick = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      setNow(new Date());
      if (!isOfflineNow()) loadBoard();
    };
    return startVisibleTimer(tick, delay, { runOnVisible: true });
  }, [loadBoard, batterySaver]);

  // Best lift at the current resort. Offline picks come only from the saved
  // board for this resort, so they never point to an unreachable mountain.
  // Keep the last lift on screen while a new pick loads, then swap the text.
  useEffect(() => {
    let cancelled = false;
    const routeKey = `${resortId}|${goal}`;
    const saved = glanceRecommendationCache.get(routeKey);
    if (saved) {
      applyRecommendation(saved, routeKey);
    } else if ((recommendationKeyRef.current !== routeKey || !recommendationRef.current) && boardRef.current) {
      const fallback = pickBestOfflineLift({ board: boardRef.current, resortId, goal });
      if (fallback) applyRecommendation(fallback, routeKey);
    }

    if (isOffline) {
      if (boardRef.current) {
        const offline = pickBestOfflineLift({ board: boardRef.current, resortId, goal });
        if (offline) applyRecommendation(offline, routeKey);
      }
      setRecommendationLoading(false);
      return undefined;
    }

    setRecommendationLoading(true);
    // Count this rider once for each resort and goal. Later board refreshes use
    // preview mode so polling does not inflate the active-rider count.
    const persist = persistedRouteRef.current !== routeKey;
    api.routing.recommend({ resort_id: resortId, goal, count: 1, preview: !persist })
      .then((result) => {
        if (cancelled) return;
        if (persist) persistedRouteRef.current = routeKey;
        applyRecommendation(result, routeKey, { cache: true });
      })
      .catch(() => {
        if (cancelled) return;
        if (recommendationKeyRef.current === routeKey && recommendationRef.current) return;
        const fallback = boardRef.current ? pickBestOfflineLift({ board: boardRef.current, resortId, goal }) : null;
        if (fallback) applyRecommendation(fallback, routeKey);
      })
      .finally(() => { if (!cancelled) setRecommendationLoading(false); });
    return () => { cancelled = true; };
  }, [resortId, goal, board, isOffline, applyRecommendation]);

  useEffect(() => {
    if (!modeOpen) return undefined;
    const previousFocus = typeof document !== 'undefined' ? document.activeElement : null;
    const selected = modeDialogRef.current?.querySelector('button[aria-pressed="true"]') || modeDialogRef.current?.querySelector('button');
    selected?.focus?.();
    const onKeyDown = (event) => { if (event.key === 'Escape') setModeOpen(false); };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (previousFocus && typeof previousFocus.focus === 'function') previousFocus.focus();
    };
  }, [modeOpen]);

  const handleModeSelect = (nextGoal) => {
    setModeOpen(false);
    if (nextGoal === goal) return;
    setGoalState(nextGoal);
    setRoutingGoal(nextGoal);
  };

  const handleChooseLocation = (choice) => {
    setOnboardingState(choice);
    setOnboardingMode(choice);
  };

  const handleToggleAlerts = async () => {
    setAlertMessage('');
    if (audioEnabled) {
      setAudioEnabled(false);
      stopSpeaking();
      writeNotificationsEnabled(false);
      setNotificationsOn(false);
      setAlertMessage('Alerts are off.');
      return;
    }
    setAudioEnabled(true);
    // Play one test so the rider knows what an alert sounds like.
    speak(buildAlertsTestCue(), { force: true }).catch(() => {});
    setAlertMessage('Alerts are on. This is what alerts will sound like.');
    if (notificationsSupported()) {
      if (getNotificationPermission() === 'granted') {
        writeNotificationsEnabled(true);
        setNotificationsOn(true);
      } else {
        try {
          const result = await enableNotifications();
          setNotificationPermission(result.permission);
          if (result.enabled) setNotificationsOn(true);
          else setAlertMessage('Voice alerts are on. Notifications are blocked in browser settings.');
        } catch { /* keep voice alerts on */ }
      }
    }
  };

  const currentResort = board?.resorts?.find((item) => item.id === resortId)
    || board?.resorts?.[0]
    || { id: resortId, name: RESORT_NAMES[resortId] || 'At a glance' };

  const pinnedRows = useMemo(() => {
    const byId = new Map();
    for (const resort of board?.resorts || []) {
      for (const lift of resort.lifts || []) byId.set(lift.id, { lift, resort });
    }
    const rows = pinned.map((id) => byId.get(id)).filter(Boolean);
    const sorted = sortLifts(rows.map((row) => row.lift));
    const order = new Map(sorted.map((lift, index) => [lift.id, index]));
    return rows.sort((a, b) => order.get(a.lift.id) - order.get(b.lift.id));
  }, [board, pinned]);

  const atResort = Boolean(trackingResortId);
  const resortRows = useMemo(() => {
    if (!atResort) return [];
    const lifts = sortLifts(Array.isArray(currentResort?.lifts) ? currentResort.lifts : []);
    return lifts.map((lift) => ({ lift, resort: currentResort }));
  }, [atResort, currentResort]);
  const glanceRows = atResort ? resortRows : pinnedRows;

  const best = recommendation?.primary || null;
  const nextCueText = useMemo(() => buildNextLiftCue({ primary: recommendation?.primary || null }), [recommendation]);

  // Pre-make the next-lift cue only when voice cues are on, so silent users
  // do not spend CPU and battery making clips after every board refresh.
  useEffect(() => {
    if (!audioEnabled || batterySaver || recommendationLoading || !recommendation) return;
    prefetchNeuralCue(nextCueText);
  }, [audioEnabled, batterySaver, nextCueText, recommendation, recommendationLoading, prefetchNeuralCue]);

  return (
    <div className="mx-auto max-w-5xl px-4 pt-5 pb-8 sm:px-6 sm:pt-7 lg:px-8">
      {onboarding === null && <PrivacyModal onChoose={handleChooseLocation} />}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-bold tracking-tight text-ink sm:text-3xl">
          {currentResort?.name || 'At a glance'}
        </h1>
        <div className="flex flex-wrap items-center gap-2">
          {batterySaver && (
            <span data-testid="glance-battery-saver" className="inline-flex items-center gap-1.5 rounded-full border border-line bg-modfill px-4 py-2 text-sm font-bold text-modtext">
              <BatteryWarning className="h-4 w-4" />
              Battery saver on · {batteryLevel}%
            </span>
          )}
          {isOffline && (
            <span data-testid="glance-offline" className="inline-flex items-center gap-1.5 rounded-full border border-line bg-ink px-4 py-2 text-sm font-bold text-onink">
              <WifiOff className="h-4 w-4" />
              Offline · saved {cachedAt ? formatClockTime(cachedAt) : 'data'}{pendingCount > 0 ? ` · ${pendingCount} waiting` : ''}
            </span>
          )}
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-4 py-2 text-base font-bold text-ink">
            <Clock3 className="h-4 w-4" />
            {now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
          </span>
        </div>
      </div>

      <CurrentRideCard className="mt-5 sm:mt-6" />

      {/* Best lift now: one large answer for a quick look on the hill. Tap the
          whole card to pick a different mode without losing the current lift. */}
      <section
        className="mt-5 cursor-pointer rounded-[2rem] border border-line bg-surface p-6 text-left shadow-card transition hover:border-skyborder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-skytext focus-visible:ring-offset-2 focus-visible:ring-offset-canvas sm:mt-7 sm:p-10"
        data-testid="glance-recommendation"
        role="button"
        tabIndex={0}
        aria-haspopup="dialog"
        aria-expanded={modeOpen}
        aria-label={best
          ? `Best lift now for ${GOAL_LABELS[goal]}: ${best.lift_name}, about ${Math.round(Number(best.predicted_arrival_wait_minutes) || 0)} minutes at the bottom. Change mode.`
          : `Best lift now for ${GOAL_LABELS[goal]}. Change mode.`}
        onClick={() => setModeOpen(true)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            setModeOpen(true);
          }
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-bold uppercase tracking-[0.18em] text-skytext sm:text-base">
            <Route className="h-5 w-5" />
            Best lift now
          </div>
          <span className="inline-flex items-center gap-1 rounded-full border border-line bg-canvas px-3 py-1.5 text-sm font-semibold text-muted">
            {GOAL_LABELS[goal]}
            <ChevronDown className="h-4 w-4" aria-hidden="true" />
          </span>
        </div>

        {recommendationLoading && !recommendation ? (
          <p className="mt-6 text-2xl font-semibold leading-tight text-muted sm:text-4xl" data-testid="glance-recommendation-message">
            Finding the best lift…
          </p>
        ) : best ? (
          <div className="mt-6 flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
            <div className="min-w-0">
              <div
                className="break-words font-display text-5xl font-bold leading-[0.95] tracking-tight text-ink sm:text-7xl lg:text-8xl"
                data-testid="glance-recommendation-lift"
              >
                {best.lift_name}
              </div>
              <div className="mt-3 text-xl font-semibold text-muted sm:text-3xl">
                {best.resort_name || recommendation?.resort_name || currentResort?.name}
              </div>
              {best.via_lift_name && (
                <div data-testid="glance-recommendation-route" className="mt-2 text-base font-semibold text-ink sm:text-lg">
                  Take {best.via_lift_name} first · Final goal: {best.lift_name}
                </div>
              )}
              {best.queue_side_label && (
                <div className="mt-3">
                  <div data-testid="glance-queue-side" className="inline-flex rounded-full bg-skyfill px-4 py-2 text-lg font-bold text-skytext sm:text-xl">
                    Use the {best.queue_side_label.toLowerCase()}
                  </div>
                  <div data-testid="glance-queue-side-hint" className="mt-1 text-sm font-semibold text-muted sm:text-base">
                    {queueSideHint(best.queue_side) || QUEUE_SIDE_HINT}
                  </div>
                </div>
              )}
              {!best.queue_side && best.queue_lines?.mode === 'dual' && (
                <div className="mt-3">
                  <div data-testid="glance-queue-even" className="inline-flex rounded-full border border-line bg-canvas px-4 py-2 text-base font-semibold text-muted sm:text-lg">
                    Both lines look even — pick either
                  </div>
                  <div data-testid="glance-queue-side-hint" className="mt-1 text-sm font-semibold text-muted sm:text-base">
                    {QUEUE_SIDE_HINT}
                  </div>
                </div>
              )}
              {best.reason && (
                <div className="mt-2 text-base font-medium text-muted sm:text-lg">{best.reason}</div>
              )}
            </div>
            <div className="shrink-0 lg:text-right">
              <div className="font-display text-7xl font-bold leading-none tabular-nums text-ink sm:text-8xl lg:text-9xl">
                {Math.round(Number(best.predicted_arrival_wait_minutes) || 0)}
              </div>
              <div className="mt-2 text-sm font-bold uppercase tracking-widest text-muted sm:text-base">
                min at the bottom
              </div>
            </div>
          </div>
        ) : (
          <p className="mt-6 text-2xl font-semibold leading-tight text-muted sm:text-4xl" data-testid="glance-recommendation-message">
            {isOffline && !board
              ? 'The best lift updates when you are back online.'
              : recommendation?.message || 'No open lift is available right now.'}
          </p>
        )}
      </section>

      {/* At a resort: all lifts at that resort. Otherwise: pinned lifts. */}
      <section
        className="mt-8"
        aria-label={atResort ? 'Lifts at this resort' : 'Pinned lifts'}
        data-testid={atResort ? 'glance-resort-lifts' : 'glance-pinned-lifts'}
      >
        <div className="mb-3 flex items-center gap-2 text-sm font-bold uppercase tracking-[0.18em] text-muted sm:text-base">
          {atResort
            ? <MapPin className="h-5 w-5 text-skytext" />
            : <Star className="h-5 w-5 fill-amber-400 text-amber-400" />}
          {atResort ? 'Lifts at this resort' : 'Pinned lifts'}
        </div>
        {glanceRows.length === 0 ? (
          <div className="rounded-[2rem] border-2 border-dashed border-line bg-surface/60 p-8 text-center text-xl font-semibold leading-snug text-muted sm:p-10 sm:text-2xl">
            {atResort
              ? (board ? 'No lift data for this resort yet.' : 'Loading lifts…')
              : (pinned.length > 0 && !board
                ? 'Loading pinned lifts…'
                : 'No pinned lifts yet. Star a lift on Lift times to see it here at a glance.')}
          </div>
        ) : (
          <div className="space-y-3">
            {glanceRows.map(({ lift, resort }) => {
              const state = lift.state || {};
              const open = lift.status === 'open';
              const compact = liftStatusRank(lift.status) > 0;
              const scheduleText = formatLiftSchedule(lift.schedule);
              const queueSides = open ? getQueueSideEntries(lift) : [];
              const fasterSide = queueSides.length >= 2 ? pickFasterQueueSide(lift) : null;
              if (compact) {
                // Closed and on-hold lifts sit at the bottom in a compact row.
                // The wait badge already says Closed or Hold, so no second flag.
                return (
                  <div
                    key={lift.id}
                    data-testid={`glance-lift-${lift.id}`}
                    data-compact="true"
                    className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface/70 px-4 py-3 text-ink"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="break-words font-display text-xl font-bold leading-tight tracking-tight text-ink sm:text-2xl">
                          {lift.name}
                        </h2>
                        <LiftMotionBadge motion={lift.motion} liftId={`glance-${lift.id}`} />
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-semibold text-muted sm:text-sm">
                        <span>{resort.name} · {resort.region}</span>
                        {scheduleText && (
                          <span data-testid={`glance-schedule-${lift.id}`} className="inline-flex items-center gap-1">
                            <Clock3 className="h-3.5 w-3.5" />
                            {scheduleText}
                          </span>
                        )}
                      </div>
                    </div>
                    <WaitBadge
                      minutes={state.displayed_wait_minutes}
                      status={lift.status}
                      liftId={`glance-wait-${lift.id}`}
                    />
                  </div>
                );
              }
              return (
                <div
                  key={lift.id}
                  data-testid={`glance-lift-${lift.id}`}
                  className="flex flex-col gap-4 rounded-[2rem] border border-line bg-surface p-4 text-ink shadow-card sm:p-6 lg:flex-row lg:flex-wrap lg:items-center lg:justify-between"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="break-words font-display text-3xl font-bold leading-none tracking-tight text-ink sm:text-4xl">
                        {lift.name}
                      </h2>
                      <LiftStatusPill status={lift.status} liftId={`glance-${lift.id}`} />
                      <LiftMotionBadge motion={lift.motion} liftId={`glance-${lift.id}`} />
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm font-semibold text-muted sm:text-lg">
                      <span>{resort.name} · {resort.region}</span>
                      {scheduleText && (
                        <span data-testid={`glance-schedule-${lift.id}`} className="inline-flex items-center gap-1 text-sm font-semibold text-skytext sm:text-base">
                          <Clock3 className="h-4 w-4" />
                          {scheduleText}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 text-xs font-medium text-muted sm:text-sm">
                      {provenanceText(state)}
                    </div>
                    {queueSides.length >= 2 && (
                      <div data-testid={`glance-queue-lines-${lift.id}`} className="mt-2">
                        <div className="flex flex-wrap items-center gap-2 text-xs font-semibold sm:text-sm">
                          {queueSides.map((side) => (
                            <span key={side.side} className={`rounded-full px-3 py-1 ${fasterSide?.side === side.side ? 'bg-skyfill font-bold text-skytext' : 'border border-line bg-canvas text-muted'}`}>
                              {side.label} {side.predicted_wait_minutes} min
                            </span>
                          ))}
                          <span className="font-bold text-skytext">
                            {fasterSide ? `Use the ${fasterSide.label.toLowerCase()}` : 'Lines look even'}
                          </span>
                        </div>
                        <div data-testid={`glance-queue-hint-${lift.id}`} className="mt-1 text-[11px] font-medium text-muted">
                          {QUEUE_SIDE_HINT}
                        </div>
                      </div>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3 sm:justify-start lg:justify-end lg:gap-5">
                    <div className="text-left lg:text-right">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-muted sm:text-xs">At the bottom</div>
                      <div className="font-display text-2xl font-bold tabular-nums text-ink sm:text-3xl">
                        {open ? `about ${state.predicted_arrival_wait_minutes} min` : '—'}
                      </div>
                    </div>
                    <WaitBadge
                      minutes={state.displayed_wait_minutes}
                      status={lift.status}
                      liftId={`glance-wait-${lift.id}`}
                      size="xl"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* One large alerts button. Alert text and sound follow the same goal. */}
      <div className="mt-6 sm:mt-8">
        <button
          type="button"
          data-testid="glance-alerts-toggle"
          aria-pressed={audioEnabled}
          onClick={handleToggleAlerts}
          className={`flex min-h-[68px] w-full items-center justify-center gap-3 rounded-[2rem] border px-6 py-5 text-center text-lg font-bold shadow-card transition sm:text-xl ${
            audioEnabled
              ? 'border-line bg-surface text-ink hover:bg-canvas'
              : 'border-transparent bg-skyfill text-skytext hover:opacity-90'
          }`}
        >
          {audioEnabled ? <BellRing className="h-6 w-6 shrink-0" /> : <BellOff className="h-6 w-6 shrink-0" />}
          {audioEnabled ? 'Turn alerts off' : 'Turn alerts on'}
        </button>
        <p data-testid="glance-alerts-status" aria-live="polite" className="mt-2 text-center text-sm font-semibold text-muted sm:text-base">
          {alertMessage || (audioEnabled
            ? (notificationsOn && notificationPermission === 'granted'
              ? 'Alerts are on. Voice cues and notifications tell you the next lift and run.'
              : 'Alerts are on. Voice cues tell you the next lift and run.')
            : 'Voice cues and notifications are off.')}
        </p>
      </div>

      {/* One large, glove-friendly way to the board and all controls. */}
      <Link
        to="/lifts"
        data-testid="glance-controls-link"
        className="mt-4 flex min-h-[68px] w-full items-center justify-center gap-3 rounded-[2rem] bg-ink px-6 py-5 text-center text-lg font-bold text-onink shadow-card transition hover:opacity-90 sm:text-xl"
      >
        Lift times &amp; controls
        <ArrowRight className="h-6 w-6 shrink-0" />
      </Link>

      {modeOpen && (
        <div
          className="fixed inset-0 z-[80] flex items-end justify-center bg-ink/55 p-3 backdrop-blur-sm sm:items-center sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-labelledby="glance-mode-title"
          data-testid="glance-mode-dialog"
          onClick={(event) => { if (event.target === event.currentTarget) setModeOpen(false); }}
        >
          <div ref={modeDialogRef} className="max-h-[calc(100dvh-1.5rem)] w-full max-w-xl overflow-y-auto rounded-3xl border border-line bg-surface shadow-2xl sm:max-h-[calc(100dvh-3rem)]">
            <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4 sm:px-6">
              <div>
                <h2 id="glance-mode-title" className="font-display text-xl font-bold text-ink sm:text-2xl">Choose your mode</h2>
                <p className="mt-1 text-sm font-medium text-muted">The best lift updates for this mode.</p>
              </div>
              <button
                type="button"
                data-testid="glance-mode-close"
                onClick={() => setModeOpen(false)}
                aria-label="Close mode picker"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-muted transition hover:text-ink"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="grid grid-cols-1 gap-2 p-4 sm:grid-cols-2 sm:p-5">
              {MODE_GOALS.map((item) => {
                const selected = goal === item;
                return (
                  <button
                    key={item}
                    type="button"
                    data-testid={`glance-mode-${item}`}
                    aria-pressed={selected}
                    onClick={() => handleModeSelect(item)}
                    className={`flex min-h-[64px] w-full items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-left transition ${
                      selected
                        ? 'border-transparent bg-ink text-onink shadow-sm'
                        : 'border-line bg-canvas/60 text-ink hover:border-skyborder hover:bg-skyfill/40'
                    }`}
                  >
                    <span className="min-w-0">
                      <span className="block text-base font-bold">{GOAL_LABELS[item]}</span>
                      <span className={`mt-0.5 block text-xs font-medium leading-snug ${selected ? 'text-onink/80' : 'text-muted'}`}>
                        {GOAL_DESCRIPTIONS[item]}
                      </span>
                    </span>
                    {selected && <Check className="h-5 w-5 shrink-0" aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
