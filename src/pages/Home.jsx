// At a glance: the best lift now, pinned lifts, one large alerts toggle, offline state, and the Lift times link.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, BatteryWarning, BellOff, BellRing, Clock3, Loader2, Route, Star, WifiOff } from 'lucide-react';
import { api } from '@/api/client';
import { useDeviceConditions } from '@/lib/DeviceConditions';
import { useTracking } from '@/lib/TrackingContext';
import { cacheBoard, cacheLatestBoard, getCachedBoard, getLatestCachedBoard } from '@/lib/offlineStore';
import { isOfflineNow, prefersLowData } from '@/lib/deviceState';
import { startVisibleTimer } from '@/lib/visibleTimer';
import { getOnboardingMode, getRoutingGoal, setOnboardingMode } from '@/lib/onboarding';
import { getPinnedLiftIds } from '@/lib/pins';
import { GOAL_LABELS, formatClockTime, provenanceText } from '@/lib/format';
import { pickBestOfflineLift } from '@/lib/reachable';
import { liftStatusRank, sortLifts } from '@/lib/sortLists';
import { buildAlertsTestCue, buildNextLiftCue } from '@/lib/cues';
import {
  enableNotifications, getNotificationPermission, notificationsSupported, readNotificationsEnabled, writeNotificationsEnabled,
} from '@/lib/notifications';
import { getQueueSideEntries, pickFasterQueueSide, queueSideHint, QUEUE_SIDE_HINT } from '@/lib/queue';
import { WaitBadge, LiftStatusPill, LiftMotionBadge } from '@/components/Badges';
import PrivacyModal from '@/components/PrivacyModal';

const DEFAULT_RESORTS = ['alpental', 'snoqualmie-west'];
const SELECTED_KEY = 'vrtiq_selected_resorts';
const RESORT_NAMES = {
  alpental: 'Alpental',
  'snoqualmie-central': 'Summit at Snoqualmie-Central',
  'snoqualmie-west': 'Summit at Snoqualmie-West',
};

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
  const [board, setBoard] = useState(null);
  const [cachedAt, setCachedAt] = useState(null);
  const [recommendation, setRecommendation] = useState(null);
  const [recommendationLoading, setRecommendationLoading] = useState(true);
  const [goal, setGoalState] = useState(getRoutingGoal);
  const [pinned, setPinned] = useState(getPinnedLiftIds);
  const [now, setNow] = useState(() => new Date());
  const [onboarding, setOnboardingState] = useState(getOnboardingMode);
  const [notificationsOn, setNotificationsOn] = useState(() => readNotificationsEnabled());
  const [notificationPermission, setNotificationPermission] = useState(() => getNotificationPermission());
  const [alertMessage, setAlertMessage] = useState('');
  const persistedRouteRef = useRef('');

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

  const loadBoard = useCallback(async () => {
    if (isOfflineNow()) {
      const cached = await getCachedBoard(boardResortIds);
      if (cached) {
        setBoard(cached.data);
        setCachedAt(cached.cachedAt);
        return;
      }
      const latest = await getLatestCachedBoard();
      if (latest?.data?.resorts?.some((resort) => boardResortIds.includes(resort.id))) {
        setBoard({ ...latest.data, resorts: latest.data.resorts.filter((resort) => boardResortIds.includes(resort.id)) });
        setCachedAt(latest.cachedAt);
      } else {
        setBoard(null);
        setCachedAt(null);
      }
      return;
    }
    try {
      const data = await api.board(boardResortIds);
      setBoard(data);
      setCachedAt(null);
      cacheBoard(boardResortIds, data).catch(() => {});
      cacheLatestBoard(data).catch(() => {});
    } catch {
      const cached = await getCachedBoard(boardResortIds);
      if (cached) {
        setBoard(cached.data);
        setCachedAt(cached.cachedAt);
      } else {
        setBoard(null);
        setCachedAt(null);
      }
    }
  }, [boardResortIds]);

  useEffect(() => { loadBoard(); }, [loadBoard, isOffline]);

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
  useEffect(() => {
    let cancelled = false;
    if (isOfflineNow()) {
      setRecommendationLoading(false);
      setRecommendation(board ? pickBestOfflineLift({ board, resortId, goal }) : null);
      return undefined;
    }
    setRecommendationLoading(true);
    // Count this rider once for each resort and goal. Later board refreshes use
    // preview mode so polling does not inflate the active-rider count.
    const routeKey = `${resortId}|${goal}`;
    const persist = persistedRouteRef.current !== routeKey;
    api.routing.recommend({ resort_id: resortId, goal, count: 1, preview: !persist })
      .then((result) => {
        if (cancelled) return;
        if (persist) persistedRouteRef.current = routeKey;
        setRecommendation(result);
      })
      .catch(() => {
        if (cancelled) return;
        setRecommendation(board ? pickBestOfflineLift({ board, resortId, goal }) : null);
      })
      .finally(() => { if (!cancelled) setRecommendationLoading(false); });
    return () => { cancelled = true; };
  }, [resortId, goal, board, isOffline]);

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

      {/* Best lift now: one large answer for a quick look on the hill. */}
      <section className="mt-5 rounded-[2rem] border border-line bg-surface p-6 shadow-card sm:mt-7 sm:p-10" data-testid="glance-recommendation">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-bold uppercase tracking-[0.18em] text-skytext sm:text-base">
            <Route className="h-5 w-5" />
            Best lift now
          </div>
          <span className="rounded-full border border-line bg-canvas px-3 py-1.5 text-sm font-semibold text-muted">
            {GOAL_LABELS[goal]}
          </span>
        </div>

        {recommendationLoading && !recommendation ? (
          <p className="mt-6 inline-flex items-center gap-3 text-2xl font-semibold text-muted sm:text-3xl">
            <Loader2 className="h-7 w-7 animate-spin" />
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

      {/* Pinned lifts only, in large cards. */}
      <section className="mt-8" aria-label="Pinned lifts">
        <div className="mb-3 flex items-center gap-2 text-sm font-bold uppercase tracking-[0.18em] text-muted sm:text-base">
          <Star className="h-5 w-5 fill-amber-400 text-amber-400" />
          Pinned lifts
        </div>
        {pinnedRows.length === 0 ? (
          <div className="rounded-[2rem] border-2 border-dashed border-line bg-surface/60 p-8 text-center text-xl font-semibold leading-snug text-muted sm:p-10 sm:text-2xl">
            No pinned lifts yet. Star a lift on Lift times to see it here at a glance.
          </div>
        ) : (
          <div className="space-y-3">
            {pinnedRows.map(({ lift, resort }) => {
              const state = lift.state || {};
              const open = lift.status === 'open';
              const compact = liftStatusRank(lift.status) > 0;
              const queueSides = open ? getQueueSideEntries(lift) : [];
              const fasterSide = queueSides.length >= 2 ? pickFasterQueueSide(lift) : null;
              if (compact) {
                // Closed and on-hold pins sit at the bottom in a compact row.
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
                        <LiftStatusPill status={lift.status} liftId={`glance-${lift.id}`} />
                        <LiftMotionBadge motion={lift.motion} liftId={`glance-${lift.id}`} />
                      </div>
                      <div className="mt-1 text-xs font-semibold text-muted sm:text-sm">
                        {resort.name} · {resort.region}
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
                    <div className="mt-2 text-sm font-semibold text-muted sm:text-lg">
                      {resort.name} · {resort.region}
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
    </div>
  );
}
