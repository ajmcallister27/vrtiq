// Lift times: split into Lifts, Resorts (favorite resorts), and Settings tabs so the page stays light.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  BellOff, BellRing, ChevronDown, CloudSnow, List, Loader2, LocateFixed, MapPin, RefreshCw,
  Search, Settings2, SlidersHorizontal, Star, Volume2, VolumeX, X, Route, BatteryWarning, WifiOff, Radio,
} from 'lucide-react';
import { api } from '@/api/client';
import { useDeviceConditions } from '@/lib/DeviceConditions';
import { useTracking } from '@/lib/TrackingContext';
import { cacheBoard, cacheLatestBoard, getCachedBoard } from '@/lib/offlineStore';
import { isOfflineNow, prefersLowData } from '@/lib/deviceState';
import { pickBestOfflineLift } from '@/lib/reachable';
import { startVisibleTimer } from '@/lib/visibleTimer';
import { getOnboardingMode, setOnboardingMode, getRoutingGoal, setRoutingGoal } from '@/lib/onboarding';
import { computePinnedAlerts, getPinnedLiftIds, setAlertLevels, togglePinnedLift } from '@/lib/pins';
import { GOAL_LABELS, forecastDayLabel, formatClockTime, formatRelativeTime, formatShortDate, resortAverageWaitText, waitBadgeClass } from '@/lib/format';
import {
  enableNotifications, getNotificationPermission, notificationsSupported, readNotificationsEnabled,
  showTestNotification, writeNotificationsEnabled,
} from '@/lib/notifications';
import {
  getBackgroundLocationState, isNativeBackgroundSupported, requestBackgroundLocationAccess,
} from '@/lib/backgroundLocation';
import { buildNextLiftCue, buildVoiceStartCue } from '@/lib/cues';
import { queueSideHint, QUEUE_SIDE_HINT } from '@/lib/queue';
import PrivacyModal from '@/components/PrivacyModal';
import ComparisonBanner from '@/components/ComparisonBanner';
import LiftCard from '@/components/LiftCard';
import RunReport from '@/components/RunReport';
import VoicePanel from '@/components/VoicePanel';
import InstallPrompt from '@/components/InstallPrompt';
import { buildLiftsById, runsToTakeForRecommendation } from '@/lib/runChoice';
import { hasOpenLifts as resortHasOpenLifts, sortLifts, sortResorts } from '@/lib/sortLists';

const DEFAULT_RESORTS = ['alpental', 'snoqualmie-west'];
const SELECTED_KEY = 'vrtiq_selected_resorts';
const GOALS = ['balanced', 'most_vert', 'green_runs', 'blue_runs', 'black_runs', 'double_black_runs', 'terrain_park', 'shortest_lines'];
const TABS = [
  { key: 'lifts', label: 'Lifts', icon: List },
  { key: 'resorts', label: 'Resorts', icon: Star },
  { key: 'settings', label: 'Settings', icon: SlidersHorizontal },
];
const HASH_TABS = { '#install-card': 'settings' };

function readInitialTab(searchParams) {
  const param = searchParams.get('tab');
  if (TABS.some((item) => item.key === param)) return param;
  const hashTab = typeof window !== 'undefined' ? HASH_TABS[window.location.hash] : null;
  return hashTab || 'lifts';
}

function readInitialSelection(searchParams) {
  const rawParam = searchParams.get('resorts') || searchParams.get('resort') || '';
  if (rawParam) return [...new Set(rawParam.split(',').map((id) => id.trim()).filter(Boolean))];
  try {
    const saved = JSON.parse(localStorage.getItem(SELECTED_KEY) || 'null');
    if (Array.isArray(saved) && saved.length > 0) return saved.filter((id) => typeof id === 'string');
  } catch { /* ignore */ }
  return DEFAULT_RESORTS;
}

function SnowReport({ resort }) {
  const snow = resort.snow || {};
  const forecast = Array.isArray(snow.forecast) ? snow.forecast : [];
  const sourceLabel = snow.source && snow.source !== 'seed' ? 'Live weather data' : 'Latest snow report';
  const updatedLabel = snow.fetched_at ? `updated ${formatRelativeTime(snow.fetched_at)}` : (snow.recorded_date ? `report for ${formatShortDate(snow.recorded_date)}` : '');
  return (
    <div className="card mb-3 p-4" data-testid={`snow-summary-${resort.id}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-skyfill text-skytext"><CloudSnow className="h-4 w-4" /></span>
          <div>
            <div className="text-sm font-bold text-ink">Snow report</div>
            <div className="text-[11px] text-muted">
              {sourceLabel}{snow.temperature_f !== null && snow.temperature_f !== undefined ? ` · ${Math.round(Number(snow.temperature_f))}°F` : ''}{updatedLabel ? ` · ${updatedLabel}` : ''}
            </div>
          </div>
        </div>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="rounded-xl border border-line bg-canvas/60 px-3 py-2">
          <div className="text-[10px] font-bold uppercase tracking-wide text-muted">New snow (24h)</div>
          <div className="mt-0.5 text-base font-bold tabular-nums text-ink">{Number(snow.new_snow_24h_inches || 0)} <span className="text-xs font-semibold text-muted">in</span></div>
        </div>
        <div className="rounded-xl border border-line bg-canvas/60 px-3 py-2">
          <div className="text-[10px] font-bold uppercase tracking-wide text-muted">Base depth</div>
          <div className="mt-0.5 text-base font-bold tabular-nums text-ink">{Number(snow.base_depth_inches || 0)} <span className="text-xs font-semibold text-muted">in</span></div>
        </div>
        <div className="rounded-xl border border-line bg-canvas/60 px-3 py-2">
          <div className="text-[10px] font-bold uppercase tracking-wide text-muted">Surface</div>
          <div className="mt-0.5 text-sm font-bold text-ink">{snow.surface_condition || 'No report'}</div>
        </div>
        <div className="rounded-xl border border-line bg-canvas/60 px-3 py-2">
          <div className="text-[10px] font-bold uppercase tracking-wide text-muted">Wind</div>
          <div className="mt-0.5 text-base font-bold tabular-nums text-ink">{Number(snow.wind_mph || 0)} <span className="text-xs font-semibold text-muted">mph</span></div>
        </div>
      </div>
      {forecast.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3" data-testid={`snow-forecast-${resort.id}`}>
          {forecast.slice(0, 3).map((day) => (
            <span key={day.date} className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-ink">
              <span className="text-muted">{forecastDayLabel(day.date)}</span>
              {Number(day.snowfall_inches || 0)} in snow
              {day.high_f !== null && day.high_f !== undefined && (
                <span className="font-medium text-muted">{Math.round(Number(day.high_f))}° / {Math.round(Number(day.low_f ?? day.high_f))}°</span>
              )}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export default function LiftBoard() {
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    isOffline, batterySaver, batteryLevel, audioEnabled, setAudioEnabled,
    pendingCount, speak, stopSpeaking, unlockAudio, neuralVoiceState, selectedVoice, selectedProvider, neuralSupported,
    prefetchNeuralCue, isCueReady,
  } = useDeviceConditions();
  const tracking = useTracking();

  const [selectedResorts, setSelectedResorts] = useState(() => readInitialSelection(searchParams));
  const [resortSearch, setResortSearch] = useState('');
  const [allResorts, setAllResorts] = useState([]);
  const [board, setBoard] = useState(null);
  const hasBoardRef = useRef(false);
  const persistedRouteRef = useRef('');
  const [loading, setLoading] = useState(true);
  const [boardError, setBoardError] = useState(null);
  const [fromCache, setFromCache] = useState(false);
  const [cachedAt, setCachedAt] = useState(null);
  const [goal, setGoalState] = useState(getRoutingGoal);
  const [recommendation, setRecommendation] = useState(null);
  const [recommendationLoading, setRecommendationLoading] = useState(false);
  const [recommendationError, setRecommendationError] = useState(null);
  const [pinned, setPinned] = useState(getPinnedLiftIds);
  const [pinnedAlerts, setPinnedAlerts] = useState([]);
  const [onboarding, setOnboardingState] = useState(getOnboardingMode);
  const [showPrivacy, setShowPrivacy] = useState(false);
  const [tab, setTab] = useState(() => readInitialTab(searchParams));
  const [showVoicePanel, setShowVoicePanel] = useState(false);
  const [notificationsOn, setNotificationsOn] = useState(() => readNotificationsEnabled());
  const [notificationPermission, setNotificationPermission] = useState(() => getNotificationPermission());
  const [notificationMessage, setNotificationMessage] = useState('');
  const [bgState, setBgState] = useState({ native: isNativeBackgroundSupported(), granted: false, mode: 'browser' });
  const [bgMessage, setBgMessage] = useState('');
  const nativeBackground = bgState.native;

  // Persist resort selection and keep it in the URL.
  useEffect(() => {
    try { localStorage.setItem(SELECTED_KEY, JSON.stringify(selectedResorts)); } catch { /* ignore */ }
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      if (selectedResorts.length > 0) next.set('resorts', selectedResorts.join(','));
      else next.delete('resorts');
      return next;
    }, { replace: true });
  }, [selectedResorts, setSearchParams]);

  // Keep the active tab in sync with the URL (?tab=lifts|resorts|settings) and #install-card.
  useEffect(() => {
    const requested = searchParams.get('tab');
    const hashTab = typeof window !== 'undefined' ? HASH_TABS[window.location.hash] : null;
    const nextTab = TABS.some((item) => item.key === requested) ? requested : (hashTab || 'lifts');
    setTab((previous) => (previous === nextTab ? previous : nextTab));
  }, [searchParams]);

  // Load the public mountain directory when online.
  useEffect(() => {
    if (isOffline) return undefined;
    let cancelled = false;
    api.resorts()
      .then((data) => { if (!cancelled) setAllResorts(data.resorts || []); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [isOffline]);

  // Remove stale selections once the directory is known.
  useEffect(() => {
    if (allResorts.length === 0) return;
    setSelectedResorts((previous) => {
      if (previous.length === 0) return previous;
      const valid = previous.filter((id) => allResorts.some((resort) => resort.id === id));
      if (valid.length === previous.length) return previous;
      if (valid.length > 0) return valid;
      return allResorts.slice(0, 2).map((resort) => resort.id);
    });
  }, [allResorts]);

  const loadBoard = useCallback(async () => {
    if (selectedResorts.length === 0) {
      hasBoardRef.current = false;
      setBoard(null);
      setBoardError(null);
      setFromCache(false);
      setCachedAt(null);
      setLoading(false);
      return;
    }
    // Only show the full-page spinner on the first load. Later refreshes stay
    // quiet so the board does not flash or spin every 20 seconds.
    if (!isOfflineNow() && !hasBoardRef.current) setLoading(true);
    if (isOfflineNow()) {
      const cached = await getCachedBoard(selectedResorts);
      if (cached) {
        hasBoardRef.current = true;
        setBoard(cached.data);
        setCachedAt(cached.cachedAt);
        setFromCache(true);
        setBoardError(null);
        setAllResorts((previous) => previous.length > 0 ? previous : (cached.data.resorts || []).map((resort) => ({
          id: resort.id, name: resort.name, region: resort.region, pass_tier: resort.pass_tier,
        })));
      } else {
        hasBoardRef.current = false;
        setBoard(null);
        setCachedAt(null);
        setFromCache(false);
        setBoardError('You are offline and no saved board is stored for these mountains yet.');
      }
      setLoading(false);
      return;
    }
    try {
      const data = await api.board(selectedResorts);
      hasBoardRef.current = true;
      setBoard(data);
      setBoardError(null);
      setFromCache(false);
      setCachedAt(null);
      cacheBoard(selectedResorts, data).catch(() => {});
      cacheLatestBoard(data).catch(() => {});
    } catch (error) {
      const cached = await getCachedBoard(selectedResorts);
      if (cached) {
        hasBoardRef.current = true;
        setBoard(cached.data);
        setCachedAt(cached.cachedAt);
        setFromCache(true);
        setBoardError(null);
      } else {
        hasBoardRef.current = false;
        setBoard(null);
        setCachedAt(null);
        setFromCache(false);
        setBoardError(error?.message || 'Could not load the lift board.');
      }
    } finally {
      setLoading(false);
    }
  }, [selectedResorts]);

  useEffect(() => { loadBoard(); }, [loadBoard, isOffline]);

  useEffect(() => {
    if (isOffline) return undefined;
    const delay = (batterySaver || prefersLowData()) ? 60_000 : 20_000;
    return startVisibleTimer(() => {
      if (!isOfflineNow()) loadBoard();
    }, delay, { runOnVisible: true });
  }, [isOffline, batterySaver, loadBoard]);

  // Onboarding state.
  useEffect(() => {
    const handler = (event) => setOnboardingState(event.detail || null);
    window.addEventListener('vrtiq:onboarding', handler);
    return () => window.removeEventListener('vrtiq:onboarding', handler);
  }, []);

  // Keep local notification state current when the rider returns to the app.
  useEffect(() => {
    const syncNotifications = () => {
      setNotificationsOn(readNotificationsEnabled());
      setNotificationPermission(getNotificationPermission());
    };
    window.addEventListener('vrtiq:notifications', syncNotifications);
    window.addEventListener('focus', syncNotifications);
    document.addEventListener('visibilitychange', syncNotifications);
    return () => {
      window.removeEventListener('vrtiq:notifications', syncNotifications);
      window.removeEventListener('focus', syncNotifications);
      document.removeEventListener('visibilitychange', syncNotifications);
    };
  }, []);

  const refreshBackgroundState = useCallback(async () => {
    if (!isNativeBackgroundSupported()) {
      setBgState({ native: false, granted: false, mode: 'browser' });
      return;
    }
    const state = await getBackgroundLocationState();
    setBgState({ native: true, granted: Boolean(state.granted), mode: state.mode || 'unknown' });
    if (state.granted) setBgMessage('Background location is on. vrtIQ can time lifts while the app is closed.');
  }, []);

  useEffect(() => {
    if (tracking.onboardingMode === 'location' && nativeBackground) refreshBackgroundState();
  }, [tracking.onboardingMode, nativeBackground, refreshBackgroundState]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible' && tracking.onboardingMode === 'location' && nativeBackground) {
        refreshBackgroundState();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [tracking.onboardingMode, nativeBackground, refreshBackgroundState]);

  // Pinned lift state + threshold alerts.
  useEffect(() => {
    const handler = (event) => setPinned(Array.isArray(event.detail) ? event.detail : getPinnedLiftIds());
    const storageHandler = (event) => { if (event.key === 'vrtiq_pinned_lifts') setPinned(getPinnedLiftIds()); };
    window.addEventListener('vrtiq:pins', handler);
    window.addEventListener('storage', storageHandler);
    return () => {
      window.removeEventListener('vrtiq:pins', handler);
      window.removeEventListener('storage', storageHandler);
    };
  }, []);

  useEffect(() => {
    if (!board?.resorts) return;
    const { alerts, nextLevels } = computePinnedAlerts(board.resorts, pinned);
    setAlertLevels(nextLevels);
    setPinnedAlerts(alerts);
  }, [board, pinned]);

  const handleTogglePin = useCallback((liftId) => {
    const next = togglePinnedLift(liftId);
    setPinned(next);
  }, []);

  // Routing for the first selected mountain, or from the lift the rider is on.
  const boardResorts = useMemo(() => board?.resorts || [], [board]);
  const atResortId = tracking.onboardingMode === 'location' && tracking.snapshot?.resort_id
    && tracking.snapshot.state !== 'OUTSIDE_RESORT'
    ? tracking.snapshot.resort_id
    : null;
  const pinnedLiftRows = useMemo(() => {
    if (!atResortId) return [];
    const rows = [];
    for (const resort of boardResorts) {
      for (const lift of resort.lifts || []) {
        if (pinned.includes(lift.id)) rows.push({ lift, resort });
      }
    }
    const sorted = sortLifts(rows.map((row) => row.lift));
    const order = new Map(sorted.map((lift, index) => [lift.id, index]));
    return rows.sort((a, b) => order.get(a.lift.id) - order.get(b.lift.id));
  }, [atResortId, boardResorts, pinned]);
  const liftsById = useMemo(() => buildLiftsById(boardResorts), [boardResorts]);
  const primaryResort = useMemo(() => {
    if (!board?.resorts) return null;
    return board.resorts.find((resort) => resort.id === selectedResorts[0]) || board.resorts[0] || null;
  }, [board, selectedResorts]);
  const ridingLiftId = tracking.snapshot?.state === 'RIDING_LIFT' ? tracking.snapshot.lift_id : null;
  const ridingLiftName = useMemo(() => {
    if (!ridingLiftId) return null;
    return liftsById.get(ridingLiftId)?.name || null;
  }, [liftsById, ridingLiftId]);

  // Add the run to take from the lift just ridden to the recommended next lift.
  const recommendationPrimary = useMemo(() => {
    const primary = recommendation?.primary || null;
    if (!primary || !ridingLiftId) return primary;
    const runsToTake = runsToTakeForRecommendation({ primary, fromLiftId: ridingLiftId, liftsById, goal });
    return runsToTake.length > 0 ? { ...primary, runs_to_take: runsToTake } : primary;
  }, [recommendation?.primary, ridingLiftId, liftsById, goal]);

  const nextCueText = useMemo(
    () => buildNextLiftCue({ primary: recommendationPrimary, fromLiftName: ridingLiftName }),
    [recommendationPrimary, ridingLiftName]
  );

  // Make the visible next-lift cue in advance only when voice cues are on, so
  // silent users do not spend CPU and battery making clips on every refresh.
  useEffect(() => {
    if (!audioEnabled || batterySaver || recommendationLoading || recommendationError || !recommendation) return;
    prefetchNeuralCue(nextCueText);
  }, [audioEnabled, batterySaver, nextCueText, recommendation, recommendationLoading, recommendationError, prefetchNeuralCue]);

  useEffect(() => {
    if (!primaryResort?.id && !ridingLiftId) {
      setRecommendation(null);
      setRecommendationError(null);
      setRecommendationLoading(false);
      return undefined;
    }
    // Offline: use the saved board for resort picks, with the same reachability
    // and wait goals as the online recommendation. A from-lift pick needs the
    // live connection map, so wait until the connection returns.
    if (isOffline) {
      const offline = board && !ridingLiftId
        ? pickBestOfflineLift({ board, resortId: primaryResort?.id || selectedResorts[0], goal })
        : null;
      setRecommendation(offline);
      setRecommendationError(offline ? null : 'The best lift updates when you are back online.');
      setRecommendationLoading(false);
      return undefined;
    }
    let cancelled = false;
    setRecommendationLoading(true);
    setRecommendationError(null);
    // Count a rider once per ride or resort and goal. Background board
    // refreshes use preview mode so polling does not inflate active riders.
    const routeKey = ridingLiftId ? `lift:${ridingLiftId}|${goal}` : `resort:${primaryResort.id}|${goal}`;
    const persist = persistedRouteRef.current !== routeKey;
    const payload = ridingLiftId
      ? { from_lift_id: ridingLiftId, goal, count: 1, preview: !persist }
      : { resort_id: primaryResort.id, goal, count: 1, preview: !persist };
    api.routing.recommend(payload)
      .then((result) => {
        if (cancelled) return;
        if (persist) persistedRouteRef.current = routeKey;
        setRecommendation(result);
      })
      .catch((error) => {
        if (cancelled) return;
        const fallback = board && !ridingLiftId
          ? pickBestOfflineLift({ board, resortId: primaryResort?.id || selectedResorts[0], goal })
          : null;
        if (fallback) {
          setRecommendation(fallback);
          setRecommendationError(null);
        } else {
          setRecommendation(null);
          setRecommendationError(error?.message || 'A suggestion is not available right now.');
        }
      })
      .finally(() => { if (!cancelled) setRecommendationLoading(false); });
    return () => { cancelled = true; };
    // board refreshes are the trigger that keeps the best lift current.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [goal, primaryResort?.id, ridingLiftId, isOffline, board]);

  const handleGoal = (nextGoal) => {
    setRoutingGoal(nextGoal);
    setGoalState(nextGoal);
  };

  const handleTab = (nextTab) => {
    if (nextTab === tab) return;
    setTab(nextTab);
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      next.set('tab', nextTab);
      return next;
    }, { replace: true });
  };

  const resortMeta = useMemo(() => {
    const map = new Map();
    for (const resort of allResorts) map.set(resort.id, resort);
    for (const resort of board?.resorts || []) {
      map.set(resort.id, { ...(map.get(resort.id) || {}), ...resort });
    }
    return map;
  }, [allResorts, board]);

  const searchOptions = useMemo(() => {
    const query = resortSearch.trim().toLowerCase();
    return allResorts
      .filter((resort) => !selectedResorts.includes(resort.id))
      .filter((resort) => !query || resort.name.toLowerCase().includes(query) || (resort.region || '').toLowerCase().includes(query))
      .slice(0, 8);
  }, [allResorts, resortSearch, selectedResorts]);

  const addResort = (id) => {
    setSelectedResorts((previous) => (previous.includes(id) ? previous : [...previous, id]));
    setResortSearch('');
  };

  const removeResort = (id) => {
    setSelectedResorts((previous) => previous.filter((item) => item !== id));
  };

  const handleOnboardingChoice = (choice) => {
    setOnboardingMode(choice);
    setOnboardingState(choice);
    setShowPrivacy(false);
    setBgMessage('');
  };

  const handleManualRefresh = () => {
    loadBoard();
  };

  const handleVoiceToggle = () => {
    const next = !audioEnabled;
    setAudioEnabled(next);
    if (next) {
      // The tap unlocks audio for later cues and plays a short confirmation.
      // The voice loads on demand if it is not ready yet.
      if (!batterySaver) speak(buildVoiceStartCue(), { force: true }).catch(() => {});
    } else {
      stopSpeaking();
    }
  };

  const handleNotificationsToggle = async () => {
    setNotificationMessage('');
    if (notificationsOn && notificationPermission === 'granted') {
      writeNotificationsEnabled(false);
      setNotificationsOn(false);
      return;
    }
    const result = await enableNotifications();
    setNotificationPermission(result.permission);
    if (result.enabled) {
      setNotificationsOn(true);
      setNotificationMessage('Next-lift notifications are on for this device.');
      showTestNotification();
    } else if (result.permission === 'unsupported') {
      setNotificationMessage('This browser does not support notifications. Voice cues still work.');
    } else if (result.permission === 'denied') {
      setNotificationMessage('Notifications are blocked. Allow them in your browser site settings and try again.');
    } else {
      setNotificationMessage('Notification permission was not granted.');
    }
  };

  const handleBackgroundPrompt = async () => {
    setBgMessage('');
    const result = await requestBackgroundLocationAccess();
    if (result.native) {
      setBgState((previous) => ({ ...previous, granted: Boolean(result.granted), mode: result.mode || previous.mode }));
      if (result.granted) setBgMessage('Background location is on. vrtIQ can time lifts while the app is closed.');
      else if (result.opened_settings) setBgMessage('In phone settings, open Location and choose Allow all the time, then come back to vrtIQ.');
      else if (result.error) setBgMessage(result.error);
      else setBgMessage('Choose Allow all the time (Always Allow on iPhone). You can check again after returning to vrtIQ.');
    } else {
      setBgMessage('Open the vrtIQ phone app for all-the-time background timing. In this browser, location works while the page is open.');
    }
  };

  // Cached snapshots from an older app version may miss summary fields, so read them safely.
  const summaryOf = (resort) => resort.summary || {};
  const totalOpenLifts = boardResorts.reduce((sum, resort) => sum + (Number(summaryOf(resort).open_lifts_count) || 0), 0);
  const modalOpen = onboarding === null || showPrivacy;
  const notificationsActive = notificationsOn && notificationPermission === 'granted';
  const voiceLoading = selectedProvider === 'kokoro' && neuralVoiceState.status === 'loading';
  const voiceCuePending = selectedProvider === 'kokoro' && neuralSupported
    && audioEnabled && !batterySaver
    && neuralVoiceState.status === 'ready'
    && Boolean(recommendation) && !recommendationLoading && !recommendationError
    && !isCueReady(nextCueText);

  return (
    <div className="pb-10">
      {modalOpen && (
        <PrivacyModal
          onChoose={handleOnboardingChoice}
          onClose={onboarding !== null ? () => setShowPrivacy(false) : undefined}
        />
      )}

      <div className="mx-auto max-w-6xl px-4 pt-5 lg:px-6">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-ink sm:text-3xl">Lift times &amp; controls</h1>
            <p className="mt-1 max-w-2xl text-sm text-muted">
              Live waits and forecasts. Use the tabs for resorts and settings, including voice cues, notifications, location, and install.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="refresh-board"
              onClick={handleManualRefresh}
              disabled={loading || isOffline}
              className="btn-secondary !min-h-[44px] !px-3.5 !py-2"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {/* Status strip */}
        <div className="mb-4 flex flex-wrap items-center gap-2">
          {onboarding === 'location' && (
            <span data-testid="tracking-status" className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold ${
              tracking.status === 'active' ? 'border-line bg-walkon text-walkontext' : tracking.status === 'error' ? 'border-line bg-peakfill text-peaktext' : 'border-line bg-surface text-muted'
            }`}>
              <Radio className="h-3.5 w-3.5" />
              {tracking.status === 'active' ? `Location on · ${tracking.statusLabel}` : tracking.status === 'starting' ? 'Starting location…' : tracking.status === 'error' ? 'Location unavailable' : 'Location idle'}
            </span>
          )}
          {onboarding === 'fallback' && (
            <span data-testid="fallback-mode-chip" className="chip">
              <LocateFixed className="h-3.5 w-3.5" />
              Location off
            </span>
          )}
          {batterySaver && (
            <span data-testid="battery-saver-indicator" className="inline-flex items-center gap-1.5 rounded-full border border-line bg-modfill px-3 py-1.5 text-xs font-semibold text-modtext">
              <BatteryWarning className="h-3.5 w-3.5" />
              Battery saver on · {batteryLevel}% · slower refresh, sync paused
            </span>
          )}
          {(isOffline || fromCache) && (
            <span data-testid="offline-indicator" className="inline-flex items-center gap-1.5 rounded-full border border-line bg-ink px-3 py-1.5 text-xs font-semibold text-onink">
              <WifiOff className="h-3.5 w-3.5" />
              {isOffline ? 'Offline · showing saved data' : `Saved data · updated ${cachedAt ? formatClockTime(cachedAt) : 'earlier'}`}
            </span>
          )}
          {pendingCount > 0 && (
            <span data-testid="pending-sync-count" className="chip">
              <RefreshCw className="h-3.5 w-3.5" />
              {pendingCount} wait update{pendingCount === 1 ? '' : 's'} waiting to send
            </span>
          )}
          {onboarding === 'location' && tracking.error && (
            <span className="text-xs font-medium text-peaktext">{tracking.error}</span>
          )}
        </div>

        {pinnedAlerts.length > 0 && (
          <div className="mb-4 space-y-2" data-testid="pinned-alerts" aria-live="polite">
            {pinnedAlerts.map((alert) => (
              <div
                key={alert.lift_id}
                data-testid={`pinned-alert-${alert.lift_id}`}
                className={`flex items-start gap-3 rounded-2xl border px-4 py-3 ${
                  alert.level === 'walk_on' ? 'border-line bg-walkon text-walkontext' : 'border-line bg-peakfill text-peaktext'
                }`}
              >
                <BellRing className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <div className="text-sm font-bold">{alert.title}</div>
                  <div className="text-xs font-medium opacity-90">{alert.message}</div>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Tabs split the crowded page into lifts, favorite resorts, and settings. */}
        <div className="mb-4 flex flex-wrap gap-1.5 rounded-2xl border border-line bg-canvas/70 p-1.5" role="tablist" aria-label="Lift times tabs">
          {TABS.map(({ key, label, icon: Icon }) => (
            <button
              key={key}
              type="button"
              role="tab"
              id={`lift-tab-${key}`}
              aria-selected={tab === key}
              aria-controls={`lift-panel-${key}`}
              data-testid={`lift-tab-${key}`}
              onClick={() => handleTab(key)}
              className={`inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold transition ${
                tab === key ? 'bg-surface text-ink shadow-sm ring-1 ring-line' : 'text-muted hover:text-ink'
              }`}
            >
              <Icon className="h-4 w-4" /> {label}
            </button>
          ))}
        </div>

        {tab === 'settings' && (
        <div role="tabpanel" id="lift-panel-settings" aria-labelledby="lift-tab-settings">
        {/* All extra controls live here, keeping At a glance simple and large. */}
        <section id="controls" className="mb-5 scroll-mt-24" aria-label="App controls" data-testid="lift-controls">
          <div className="mb-2 text-[11px] font-bold uppercase tracking-[0.18em] text-muted">
            Voice, alerts, location &amp; install
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 md:items-start">
            {/* Voice cues and voice settings live in one card. */}
            <div className="card p-4 sm:p-5" data-testid="controls-voice-card">
              <div className="flex items-start gap-3">
                <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${audioEnabled && !batterySaver ? 'bg-skyfill text-skytext' : 'bg-canvas text-muted'}`}>
                  {audioEnabled && !batterySaver ? <Volume2 className="h-5 w-5" /> : <VolumeX className="h-5 w-5" />}
                </span>
                <div>
                  <div className="text-sm font-bold text-ink">Voice cues</div>
                  <p className="mt-0.5 text-xs leading-relaxed text-muted">
                    When you get off a lift, vrtIQ calls out the best next lift you can reach.
                  </p>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="audio-toggle"
                  aria-pressed={audioEnabled}
                  onClick={handleVoiceToggle}
                  className={audioEnabled ? 'btn-secondary !min-h-[44px] !px-4 !py-2' : 'btn-primary !min-h-[44px] !px-4 !py-2'}
                >
                  {batterySaver ? 'Voice paused' : audioEnabled ? 'Voice cues on' : 'Start voice cues'}
                </button>
                <button
                  type="button"
                  data-testid="voice-settings-toggle"
                  aria-expanded={showVoicePanel}
                  onClick={() => {
                    if (!showVoicePanel) unlockAudio();
                    setShowVoicePanel((open) => !open);
                  }}
                  className="btn-secondary !min-h-[44px] !px-4 !py-2"
                >
                  <Settings2 className="h-4 w-4" />
                  {showVoicePanel ? 'Hide voice settings' : 'Voice settings'}
                </button>
              </div>
              <p className="mt-2 text-[11px] font-medium text-muted" data-testid="controls-voice-status">
                {batterySaver
                  ? 'Voice cues are paused by battery saver.'
                  : voiceLoading
                    ? neuralVoiceState.percent !== null && neuralVoiceState.percent < 100
                      ? `Loading ${selectedVoice?.name || 'voice'} neural voice (${neuralVoiceState.percent}%)…`
                      : `Preparing ${selectedVoice?.name || 'voice'} neural voice…`
                    : selectedProvider === 'kokoro' && neuralSupported
                      ? neuralVoiceState.status === 'error'
                        ? `${selectedVoice?.name || 'Heart'} could not load. Tap Start voice cues to try again.`
                        : neuralVoiceState.status === 'ready'
                          ? voiceCuePending
                            ? `${selectedVoice?.name || 'Heart'} neural voice · preparing the next-lift cue…`
                            : `${selectedVoice?.name || 'Heart'} neural voice · loaded and ready · offline`
                          : `${selectedVoice?.name || 'Heart'} neural voice · offline · free`
                      : 'Using a device voice.'}
              </p>
              {showVoicePanel && (
                <VoicePanel
                  primary={recommendationPrimary}
                  fromLiftName={ridingLiftName}
                  onClose={() => setShowVoicePanel(false)}
                />
              )}
            </div>

            {/* Next-lift notifications */}
            <div className="card p-4 sm:p-5" data-testid="controls-notifications-card">
              <div className="flex items-start gap-3">
                <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${notificationsActive ? 'bg-skyfill text-skytext' : 'bg-canvas text-muted'}`}>
                  {notificationsActive ? <BellRing className="h-5 w-5" /> : <BellOff className="h-5 w-5" />}
                </span>
                <div>
                  <div className="text-sm font-bold text-ink">Next-lift notifications</div>
                  <p className="mt-0.5 text-xs leading-relaxed text-muted">
                    A quiet alert with the next reachable lift and wait time when you reach the top.
                  </p>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="controls-notifications-toggle"
                  aria-pressed={notificationsActive}
                  onClick={handleNotificationsToggle}
                  disabled={!notificationsSupported()}
                  className={notificationsActive ? 'btn-secondary !min-h-[44px] !px-4 !py-2' : 'btn-primary !min-h-[44px] !px-4 !py-2'}
                >
                  {notificationsActive ? 'Notifications on' : 'Turn on notifications'}
                </button>
                <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${notificationsActive ? 'bg-walkon text-walkontext' : 'bg-canvas text-muted'}`}>
                  {notificationsActive ? 'On' : notificationPermission === 'denied' ? 'Blocked' : notificationPermission === 'unsupported' ? 'Unavailable' : 'Off'}
                </span>
              </div>
              <p className="mt-2 text-[11px] font-medium text-muted" data-testid="controls-notifications-status">
                {notificationMessage || (notificationsActive
                  ? 'On for this device. You will get alerts even when the screen is off.'
                  : 'Alerts stay on your phone. No account or push server is needed.')}
              </p>
            </div>

            {/* Location and background timing */}
            <div className="card p-4 sm:p-5" data-testid="controls-location-card">
              <div className="flex items-start gap-3">
                <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${tracking.onboardingMode === 'location' ? 'bg-skyfill text-skytext' : 'bg-canvas text-muted'}`}>
                  <LocateFixed className="h-5 w-5" />
                </span>
                <div>
                  <div className="text-sm font-bold text-ink">Location &amp; background timing</div>
                  <p className="mt-0.5 text-xs leading-relaxed text-muted">
                    {tracking.onboardingMode === 'location'
                      ? 'Location timing is on. Choose Allow all the time so vrtIQ can collect lift waits while the app is closed.'
                      : 'Turn on location to time lift waits automatically. Allow all the time for background timing.'}
                  </p>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {tracking.onboardingMode === 'location' ? (
                  <>
                    {nativeBackground && (
                      <button
                        type="button"
                        data-testid="controls-background-enable"
                        onClick={handleBackgroundPrompt}
                        className={bgState.granted ? 'btn-secondary !min-h-[44px] !px-4 !py-2' : 'btn-primary !min-h-[44px] !px-4 !py-2'}
                      >
                        {bgState.granted ? 'All-the-time location on' : 'Allow all the time'}
                      </button>
                    )}
                    <button
                      type="button"
                      data-testid="controls-location-settings"
                      onClick={() => setShowPrivacy(true)}
                      className="btn-secondary !min-h-[44px] !px-3.5 !py-2 !text-xs"
                    >
                      <Settings2 className="h-4 w-4" />
                      Location settings
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    data-testid="controls-enable-location"
                    onClick={() => setShowPrivacy(true)}
                    className="btn-primary !min-h-[44px] !px-4 !py-2"
                  >
                    <LocateFixed className="h-4 w-4" />
                    Turn on location
                  </button>
                )}
              </div>
              <p className="mt-2 text-[11px] font-medium text-muted" data-testid="controls-location-status">
                {bgMessage || (tracking.onboardingMode === 'location'
                  ? nativeBackground
                    ? 'Choose Allow all the time in phone settings for background timing.'
                    : 'Browsers only share location while this app is open. Install the phone app for all-the-time timing.'
                  : 'No raw location is stored or sent.')}
              </p>
            </div>

            {/* Install */}
            <InstallPrompt />
          </div>
        </section>
        </div>
        )}

        {tab !== 'settings' && (loading && !board ? (
          <div className="card flex items-center justify-center gap-2 py-16 text-sm font-medium text-muted">
            <Loader2 className="h-5 w-5 animate-spin" />
            Loading lift waits…
          </div>
        ) : boardError && !board ? (
          <div className="card p-8 text-center">
            <p className="font-semibold text-ink">Lift board unavailable</p>
            <p className="mt-1 text-sm text-muted">{boardError}</p>
            <button type="button" onClick={loadBoard} className="btn-primary mt-4">Try again</button>
          </div>
        ) : (
          <>
            {tab === 'lifts' && (
              <div role="tabpanel" id="lift-panel-lifts" aria-labelledby="lift-tab-lifts">
                {/* Best lift now */}
                <section className="card mb-5 p-4" data-testid="recommendation-card" aria-label="Best lift right now">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-muted">Best lift right now</div>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {GOALS.map((item) => (
                          <button
                            key={item}
                            type="button"
                            data-testid={`goal-${item}`}
                            aria-pressed={goal === item}
                            onClick={() => handleGoal(item)}
                            className={`rounded-full px-3 py-2 text-xs font-semibold transition sm:text-sm ${
                              goal === item ? 'bg-ink text-onink shadow-sm' : 'border border-line bg-surface text-muted hover:text-ink'
                            }`}
                          >
                            {GOAL_LABELS[item]}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="mt-3 rounded-2xl border border-line bg-canvas/70 p-4">
                    {recommendationLoading && !recommendation ? (
                      <span className="inline-flex items-center gap-2 text-sm font-medium text-muted"><Loader2 className="h-4 w-4 animate-spin" /> Finding the best lift…</span>
                    ) : recommendationError ? (
                      <span className="text-sm font-medium leading-relaxed text-muted">{recommendationError}</span>
                    ) : recommendationPrimary ? (
                      <div className="flex items-start gap-3">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-ink text-onink">
                          <Route className="h-4 w-4" />
                        </div>
                        <div>
                          <div className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                            {recommendationPrimary.via_lift_name ? `Final goal at ${recommendation.resort_name}` : `Recommended at ${recommendation.resort_name}`}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-2">
                            <span data-testid="recommendation-lift-name" className="font-display text-lg font-bold text-ink">{recommendationPrimary.lift_name}</span>
                            {recommendationPrimary.via_lift_name && (
                              <span data-testid="recommendation-final-goal" className="rounded-full bg-skyfill px-2.5 py-1 text-xs font-bold text-skytext">
                                Final goal
                              </span>
                            )}
                            <span className="rounded-full bg-surface px-2.5 py-1 text-xs font-bold tabular-nums text-ink ring-1 ring-line">
                              about {recommendationPrimary.predicted_arrival_wait_minutes} min at the bottom
                            </span>
                          </div>
                          {recommendationPrimary.queue_side_label && (
                            <div className="mt-2">
                              <div data-testid="recommendation-queue-side" className="inline-flex items-center gap-1.5 rounded-full bg-skyfill px-3 py-1.5 text-sm font-bold text-skytext">
                                Use the {recommendationPrimary.queue_side_label.toLowerCase()}
                              </div>
                              <div data-testid="recommendation-queue-side-hint" className="mt-1 text-xs font-semibold text-muted">
                                {queueSideHint(recommendationPrimary.queue_side) || QUEUE_SIDE_HINT}
                              </div>
                            </div>
                          )}
                          {!recommendationPrimary.queue_side && recommendationPrimary.queue_lines?.mode === 'dual' && (
                            <div className="mt-2">
                              <div data-testid="recommendation-queue-even" className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-muted">
                                Both lines look even — pick either
                              </div>
                              <div data-testid="recommendation-queue-side-hint" className="mt-1 text-xs font-semibold text-muted">
                                {QUEUE_SIDE_HINT}
                              </div>
                            </div>
                          )}
                          {recommendationPrimary.via_lift_name && (
                            <p data-testid="recommendation-route" className="mt-1.5 text-sm font-semibold leading-relaxed text-ink">
                              Take {recommendationPrimary.via_lift_name} first, then go to {recommendationPrimary.lift_name}. Your final goal is {recommendationPrimary.lift_name}.
                            </p>
                          )}
                          {recommendationPrimary.runs_to_take?.length > 0 && (
                            <p data-testid="recommendation-runs" className="mt-1.5 text-sm font-semibold leading-relaxed text-skytext">
                              {recommendationPrimary.runs_to_take
                                .map((item, index) => `${index === 0 ? 'Take' : 'then'} ${item.run_name} to ${item.to_lift_name}`)
                                .join(', ')}.
                            </p>
                          )}
                          <p className="mt-1 text-xs text-muted">{recommendationPrimary.reason} · {GOAL_LABELS[goal]}</p>
                        </div>
                      </div>
                    ) : recommendation ? (
                      <p className="py-0.5 text-sm font-medium leading-relaxed text-muted">{recommendation.message}</p>
                    ) : (
                      <p className="py-0.5 text-sm font-medium leading-relaxed text-muted">Choose a mountain to get a suggestion.</p>
                    )}
                  </div>
                </section>

                {atResortId && pinnedLiftRows.length > 0 && (
                  <section className="mb-5" data-testid="board-pinned-lifts" aria-label="Pinned lifts">
                    <div className="mb-3 flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.14em] text-muted">
                      <Star className="h-4 w-4 fill-amber-400 text-amber-400" />
                      Pinned lifts
                    </div>
                    <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 2xl:grid-cols-3">
                      {pinnedLiftRows.map(({ lift, resort }) => (
                        <LiftCard
                          key={lift.id}
                          lift={lift}
                          resortName={resort.name}
                          pinned
                          onTogglePin={handleTogglePin}
                          snow={resort.snow}
                        />
                      ))}
                    </div>
                  </section>
                )}

                {boardResorts.length === 0 ? (
                  <div className="card p-10 text-center">
                    <p className="font-display text-lg font-bold text-ink">Add a favorite resort</p>
                    <p className="mt-1 text-sm text-muted">Open the Resorts tab to pick a favorite mountain.</p>
                  </div>
                ) : (
                  sortResorts(boardResorts).map((resort) => {
                    const summary = summaryOf(resort);
                    const lifts = sortLifts(Array.isArray(resort.lifts) ? resort.lifts : []);
                    const hasOpenLifts = resortHasOpenLifts(resort);
                    return (
                      <details
                        key={resort.id}
                        open={hasOpenLifts}
                        data-testid={`resort-section-${resort.id}`}
                        data-closed={hasOpenLifts ? undefined : 'true'}
                        className={`group scroll-mt-24 overflow-hidden rounded-3xl border border-line bg-surface/60 ${hasOpenLifts ? 'mb-5' : 'mb-3'}`}
                      >
                        <summary className={`flex cursor-pointer list-none items-start justify-between gap-3 transition hover:bg-canvas/50 [&::-webkit-details-marker]:hidden ${hasOpenLifts ? 'p-4 sm:p-5' : 'p-3 sm:p-4'}`}>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
                              <h2 className={`font-display font-bold text-ink ${hasOpenLifts ? 'text-xl sm:text-2xl' : 'text-lg sm:text-xl'}`}>{resort.name}</h2>
                              {resortAverageWaitText(summary) ? (
                                <span data-testid={`resort-avg-wait-${resort.id}`} className={`rounded-full px-2.5 py-1 text-xs font-bold ${waitBadgeClass(summary.avg_wait_minutes)}`}>
                                  {resortAverageWaitText(summary)}
                                </span>
                              ) : (
                                <span data-testid={`resort-avg-wait-${resort.id}`} className="rounded-full bg-canvas px-2.5 py-1 text-xs font-semibold text-muted">
                                  No open lifts
                                </span>
                              )}
                            </div>
                            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                              <span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5" />{resort.region}</span>
                              {hasOpenLifts && (
                                <span>{summary.open_lifts_count} of {summary.total_lifts_count ?? lifts.length} lifts open</span>
                              )}
                              {Number(resort.runs?.summary?.total || 0) > 0 && (
                                <span data-testid={`resort-runs-count-${resort.id}`}>
                                  {resort.runs.summary.open} of {resort.runs.summary.total} run{Number(resort.runs.summary.total) === 1 ? '' : 's'} open
                                </span>
                              )}
                              {resort.local_hour !== undefined && resort.local_hour !== null && (
                                <span>{resort.local_hour}:00 local time</span>
                              )}
                            </div>
                          </div>
                          <span aria-hidden="true" className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-muted transition group-open:rotate-180">
                            <ChevronDown className="h-4 w-4" />
                          </span>
                        </summary>
                        <div className="border-t border-line p-4 sm:p-5">
                          {lifts.length === 0 ? (
                            <p className="text-sm text-muted">No lift data for this resort yet.</p>
                          ) : (
                            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 2xl:grid-cols-3">
                              {lifts.map((lift) => (
                                <LiftCard
                                  key={lift.id}
                                  lift={lift}
                                  resortName={resort.name}
                                  pinned={pinned.includes(lift.id)}
                                  onTogglePin={handleTogglePin}
                                  snow={resort.snow}
                                />
                              ))}
                            </div>
                          )}
                        </div>
                      </details>
                    );
                  })
                )}
              </div>
            )}

            {tab === 'resorts' && (
              <div role="tabpanel" id="lift-panel-resorts" aria-labelledby="lift-tab-resorts">
                <ComparisonBanner resorts={boardResorts} bestPickResortId={board?.best_pick_resort_id} />

                {/* Favorite resorts picker */}
                <section className="card mb-4 p-4" aria-label="Choose favorite resorts">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-muted">Your favorite resorts</div>
                    <span className="text-[11px] font-medium text-muted">{totalOpenLifts} lifts open</span>
                  </div>
                  {selectedResorts.length > 0 && (
                    <div className="mb-3 flex flex-wrap gap-2">
                      {selectedResorts.map((id) => {
                        const meta = resortMeta.get(id);
                        if (!meta) return null;
                        return (
                          <span
                            key={id}
                            data-testid={`resort-chip-${id}`}
                            className="inline-flex items-center gap-1.5 rounded-full border border-skyborder bg-skyfill px-3 py-1.5 text-sm font-semibold text-skytext"
                          >
                            {meta.name}
                            <button
                              type="button"
                              data-testid={`remove-resort-${id}`}
                              aria-label={`Remove ${meta.name} from favorites`}
                              onClick={() => removeResort(id)}
                              className="rounded-full p-1 transition hover:bg-surface/70"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </span>
                        );
                      })}
                    </div>
                  )}
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
                    <input
                      value={resortSearch}
                      onChange={(event) => setResortSearch(event.target.value)}
                      placeholder="Add a favorite resort…"
                      aria-label="Add a favorite resort"
                      data-testid="resort-search"
                      className="field pl-9"
                    />
                  </div>
                  {searchOptions.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {searchOptions.map((resort) => (
                        <button
                          key={resort.id}
                          type="button"
                          data-testid={`resort-option-${resort.id}`}
                          onClick={() => addResort(resort.id)}
                          className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-2 text-sm font-medium text-ink transition hover:border-skyborder hover:bg-skyfill/50"
                        >
                          <MapPin className="h-3.5 w-3.5 text-muted" />
                          {resort.name}
                          <span className="text-xs font-medium text-muted">{resort.region}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </section>

                {boardResorts.length === 0 ? (
                  <div className="card p-10 text-center">
                    <p className="font-display text-lg font-bold text-ink">No favorite resorts yet</p>
                    <p className="mt-1 text-sm text-muted">Search above to add a favorite mountain.</p>
                  </div>
                ) : (
                  sortResorts(boardResorts).map((resort) => {
                    const summary = summaryOf(resort);
                    const lifts = Array.isArray(resort.lifts) ? resort.lifts : [];
                    const hasOpenLifts = resortHasOpenLifts(resort);
                    return (
                      <details
                        key={resort.id}
                        data-testid={`favorite-resort-${resort.id}`}
                        data-closed={hasOpenLifts ? undefined : 'true'}
                        className={`group card mb-3 scroll-mt-24 overflow-hidden ${hasOpenLifts ? '' : 'bg-surface/70'}`}
                      >
                        <summary className={`flex cursor-pointer list-none items-start justify-between gap-3 transition hover:bg-canvas/50 [&::-webkit-details-marker]:hidden ${hasOpenLifts ? 'p-4 sm:p-5' : 'p-3 sm:p-4'}`}>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
                              <h2 className={`font-display font-bold text-ink ${hasOpenLifts ? 'text-lg sm:text-xl' : 'text-base sm:text-lg'}`}>{resort.name}</h2>
                              {resortAverageWaitText(summary) ? (
                                <span data-testid={`resort-avg-wait-${resort.id}`} className={`rounded-full px-2.5 py-1 text-xs font-bold ${waitBadgeClass(summary.avg_wait_minutes)}`}>
                                  {resortAverageWaitText(summary)}
                                </span>
                              ) : (
                                <span data-testid={`resort-avg-wait-${resort.id}`} className="rounded-full bg-canvas px-2.5 py-1 text-xs font-semibold text-muted">
                                  No open lifts
                                </span>
                              )}
                            </div>
                            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                              <span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5" />{resort.region}</span>
                              {hasOpenLifts && (
                                <span>{summary.open_lifts_count} of {summary.total_lifts_count ?? lifts.length} lifts open</span>
                              )}
                              {Number(resort.runs?.summary?.total || 0) > 0 && (
                                <span data-testid={`resort-runs-count-${resort.id}`}>
                                  {resort.runs.summary.open} of {resort.runs.summary.total} run{Number(resort.runs.summary.total) === 1 ? '' : 's'} open
                                </span>
                              )}
                              {resort.local_hour !== undefined && resort.local_hour !== null && (
                                <span>{resort.local_hour}:00 local time</span>
                              )}
                            </div>
                          </div>
                          <span aria-hidden="true" className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-muted transition group-open:rotate-180">
                            <ChevronDown className="h-4 w-4" />
                          </span>
                        </summary>
                        <div className="border-t border-line p-4">
                          <SnowReport resort={resort} />
                          <RunReport resort={resort} />
                        </div>
                      </details>
                    );
                  })
                )}
              </div>
            )}
          </>
        ))}
      </div>
    </div>
  );
}
