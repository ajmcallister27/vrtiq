import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight, BatteryWarning, BellRing, BellOff, CheckCircle2, Clock3, Loader2, LocateFixed, MapPin,
  RefreshCw, Route, Settings2, Star, Volume2, VolumeX, WifiOff,
} from 'lucide-react';
import { api } from '@/api/client';
import { useDeviceConditions } from '@/lib/DeviceConditions';
import { useTracking } from '@/lib/TrackingContext';
import { cacheBoard, cacheLatestBoard, getCachedBoard, getLatestCachedBoard } from '@/lib/offlineStore';
import { isOfflineNow } from '@/lib/deviceState';
import { getOnboardingMode, getRoutingGoal, setOnboardingMode, setRoutingGoal } from '@/lib/onboarding';
import { getPinnedLiftIds } from '@/lib/pins';
import { GOAL_LABELS, formatClockTime, formatRelativeTime, provenanceText } from '@/lib/format';
import {
  enableNotifications, getNotificationPermission, notificationsSupported, readNotificationsEnabled,
  showTestNotification, writeNotificationsEnabled,
} from '@/lib/notifications';
import {
  getBackgroundLocationState, isNativeBackgroundSupported, requestBackgroundLocationAccess,
} from '@/lib/backgroundLocation';
import { pickBestOfflineLift } from '@/lib/reachable';
import { buildVoiceStartCue } from '@/lib/cues';
import { WaitBadge, LiftStatusPill, LiftMotionBadge } from '@/components/Badges';
import PrivacyModal from '@/components/PrivacyModal';
import VoicePanel from '@/components/VoicePanel';
import InstallPrompt from '@/components/InstallPrompt';

const HOME_RESORT_KEY = 'vrtiq_home_resort';
const GOALS = ['balanced', 'most_vert', 'blue_runs', 'shortest_lines'];
const FALLBACK_RESORTS = [
  { id: 'alpental', name: 'Alpental', region: 'Snoqualmie Pass, WA' },
  { id: 'snoqualmie-central', name: 'Summit at Snoqualmie-Central', region: 'Snoqualmie Pass, WA' },
  { id: 'snoqualmie-west', name: 'Summit at Snoqualmie-West', region: 'Snoqualmie Pass, WA' },
];

function readSavedResort() {
  try {
    const saved = localStorage.getItem(HOME_RESORT_KEY);
    if (saved) return saved;
    const selected = JSON.parse(localStorage.getItem('vrtiq_selected_resorts') || 'null');
    if (Array.isArray(selected) && selected[0]) return selected[0];
  } catch { /* ignore */ }
  return 'alpental';
}

export default function Home() {
  const {
    isOffline, batterySaver, batteryLevel, pendingCount, audioEnabled, setAudioEnabled, audioAllowed,
    speak, stopSpeaking, neuralVoiceState, selectedVoice, selectedProvider, neuralSupported,
  } = useDeviceConditions();
  const tracking = useTracking();
  const [resorts, setResorts] = useState(FALLBACK_RESORTS);
  const [resortId, setResortId] = useState(readSavedResort);
  const [board, setBoard] = useState(null);
  const [cachedAt, setCachedAt] = useState(null);
  const [recommendation, setRecommendation] = useState(null);
  const [recommendationLoading, setRecommendationLoading] = useState(true);
  const [goal, setGoalState] = useState(getRoutingGoal);
  const [pinned] = useState(getPinnedLiftIds);
  const [now, setNow] = useState(() => new Date());
  const [onboarding, setOnboardingState] = useState(getOnboardingMode);
  const [showLocationModal, setShowLocationModal] = useState(false);
  const [showVoicePanel, setShowVoicePanel] = useState(false);
  const [notificationsOn, setNotificationsOn] = useState(() => readNotificationsEnabled());
  const [notificationPermission, setNotificationPermission] = useState(() => getNotificationPermission());
  const [notificationMessage, setNotificationMessage] = useState('');
  const [voiceMessage, setVoiceMessage] = useState('');
  const [bgState, setBgState] = useState({ native: isNativeBackgroundSupported(), granted: false, mode: 'browser' });
  const [bgMessage, setBgMessage] = useState('');
  const [locationMessage, setLocationMessage] = useState('');
  const bgAutoRequestedRef = useRef(false);
  const nativeBackground = bgState.native;

  const trackingResortId = tracking.onboardingMode === 'location' && tracking.snapshot?.resort_id
    && tracking.snapshot.state !== 'OUTSIDE_RESORT'
    ? tracking.snapshot.resort_id
    : null;

  // Follow the resort the rider is actually at when tracking reports it.
  useEffect(() => {
    if (!trackingResortId) return;
    setResortId((current) => {
      if (current === trackingResortId) return current;
      try { localStorage.setItem(HOME_RESORT_KEY, trackingResortId); } catch { /* ignore */ }
      return trackingResortId;
    });
  }, [trackingResortId]);

  useEffect(() => {
    if (isOffline) return undefined;
    let cancelled = false;
    api.resorts()
      .then((data) => {
        if (cancelled || !Array.isArray(data.resorts) || data.resorts.length === 0) return;
        setResorts(data.resorts);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [isOffline]);

  const selectResort = (nextId) => {
    setResortId(nextId);
    try { localStorage.setItem(HOME_RESORT_KEY, nextId); } catch { /* ignore */ }
    setRecommendation(null);
  };

  const loadBoard = useCallback(async () => {
    if (!resortId) return;
    if (isOfflineNow()) {
      const cached = await getCachedBoard([resortId]);
      if (cached) {
        setBoard(cached.data);
        setCachedAt(cached.cachedAt);
        return;
      }
      const latest = await getLatestCachedBoard();
      if (latest?.data?.resorts?.some((resort) => resort.id === resortId)) {
        setBoard({ ...latest.data, resorts: latest.data.resorts.filter((resort) => resort.id === resortId) });
        setCachedAt(latest.cachedAt);
      } else {
        setBoard(null);
      }
      return;
    }
    try {
      const data = await api.board([resortId]);
      setBoard(data);
      setCachedAt(null);
      cacheBoard([resortId], data).catch(() => {});
      cacheLatestBoard(data).catch(() => {});
    } catch {
      const cached = await getCachedBoard([resortId]);
      if (cached) {
        setBoard(cached.data);
        setCachedAt(cached.cachedAt);
      } else {
        setBoard(null);
      }
    }
  }, [resortId]);

  useEffect(() => { loadBoard(); }, [loadBoard, isOffline]);

  useEffect(() => {
    const delay = batterySaver ? 60_000 : 30_000;
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      setNow(new Date());
      if (!isOfflineNow()) loadBoard();
    }, delay);
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        setNow(new Date());
        loadBoard();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [loadBoard, batterySaver]);

  useEffect(() => {
    const handler = (event) => setGoalState(event.detail || getRoutingGoal());
    window.addEventListener('vrtiq:goal', handler);
    return () => window.removeEventListener('vrtiq:goal', handler);
  }, []);

  // Best lift at the current resort. Offline picks come only from the saved
  // board for this resort, so they never point to an unreachable mountain.
  useEffect(() => {
    if (!resortId) return undefined;
    let cancelled = false;
    if (isOfflineNow()) {
      setRecommendationLoading(false);
      setRecommendation(board ? pickBestOfflineLift({ board, resortId, goal }) : null);
      return undefined;
    }
    setRecommendationLoading(true);
    api.routing.recommend({ resort_id: resortId, goal, count: 1 })
      .then((result) => { if (!cancelled) setRecommendation(result); })
      .catch(() => {
        if (cancelled) return;
        setRecommendation(board ? pickBestOfflineLift({ board, resortId, goal }) : null);
      })
      .finally(() => { if (!cancelled) setRecommendationLoading(false); });
    return () => { cancelled = true; };
  }, [resortId, goal, board, isOffline]);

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

  // Once tracking starts after choosing location in the native app, ask for
  // "Allow all the time" right away so background lift timing can work.
  useEffect(() => {
    if (!nativeBackground || tracking.onboardingMode !== 'location' || tracking.status !== 'active') return;
    if (bgAutoRequestedRef.current) return;
    bgAutoRequestedRef.current = true;
    (async () => {
      const state = await getBackgroundLocationState();
      if (state.granted) {
        setBgState({ native: true, granted: true, mode: 'always' });
        return;
      }
      const result = await requestBackgroundLocationAccess();
      setBgState((previous) => ({ ...previous, granted: Boolean(result.granted), mode: result.mode || previous.mode }));
      if (result.granted) {
        setBgMessage('Background location is on. vrtIQ can time lifts while the app is closed.');
      } else if (result.opened_settings) {
        setBgMessage('In phone settings, open Location and choose Allow all the time, then come back to vrtIQ.');
      } else {
        setBgMessage('Choose Allow all the time (Always Allow on iPhone) so background timing can run.');
      }
    })();
  }, [nativeBackground, tracking.onboardingMode, tracking.status]);

  useEffect(() => {
    const handler = (event) => setOnboardingState(event.detail ?? null);
    window.addEventListener('vrtiq:onboarding', handler);
    return () => window.removeEventListener('vrtiq:onboarding', handler);
  }, []);

  const handleChooseLocation = (choice) => {
    setOnboardingState(choice);
    setOnboardingMode(choice);
    setShowLocationModal(false);
    setLocationMessage('');
    if (choice === 'location') {
      bgAutoRequestedRef.current = false;
      setLocationMessage(tracking.status === 'active'
        ? 'Location is on. vrtIQ will time lift waits automatically.'
        : 'Starting location… Allow location when your phone asks.');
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
      setLocationMessage('Open the vrtIQ phone app for all-the-time background timing. In this browser, location works while the page is open.');
    }
  };

  const handleVoiceToggle = () => {
    const next = !audioEnabled;
    setAudioEnabled(next);
    setVoiceMessage('');
    if (next) {
      speak(buildVoiceStartCue(), { force: true }).catch(() => {});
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

  const setGoal = (nextGoal) => {
    setRoutingGoal(nextGoal);
    setGoalState(nextGoal);
  };

  const resortOptions = useMemo(() => {
    const map = new Map();
    for (const item of FALLBACK_RESORTS) map.set(item.id, item);
    for (const item of resorts) map.set(item.id, { ...(map.get(item.id) || {}), ...item });
    for (const item of board?.resorts || []) map.set(item.id, { ...(map.get(item.id) || {}), ...item });
    return [...map.values()].sort((a, b) => String(a.name).localeCompare(String(b.name)));
  }, [resorts, board]);

  const currentResort = board?.resorts?.find((item) => item.id === resortId)
    || board?.resorts?.[0]
    || resortOptions.find((item) => item.id === resortId)
    || resortOptions[0];

  const pinnedRows = useMemo(() => {
    const byId = new Map();
    for (const resort of board?.resorts || []) {
      for (const lift of resort.lifts || []) byId.set(lift.id, { lift, resort });
    }
    return pinned.map((id) => byId.get(id)).filter(Boolean);
  }, [board, pinned]);

  const best = recommendation?.primary || null;
  const insideTrackedResort = Boolean(trackingResortId && trackingResortId === resortId);
  const notificationsActive = notificationsOn && notificationPermission === 'granted';
  const voiceLoading = selectedProvider === 'kokoro' && neuralVoiceState.status === 'loading';
  const openLifts = currentResort?.summary?.open_lifts_count;
  const totalLifts = currentResort?.summary?.total_lifts_count;

  return (
    <div className="mx-auto max-w-5xl px-4 pt-5 pb-6 lg:px-6">
      {(onboarding === null || showLocationModal) && (
        <PrivacyModal
          onChoose={handleChooseLocation}
          onClose={onboarding !== null ? () => setShowLocationModal(false) : undefined}
        />
      )}

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-[11px] font-bold uppercase tracking-[0.18em] text-skytext">At a glance</div>
          <h1 className="mt-1 font-display text-3xl font-bold tracking-tight text-ink sm:text-4xl">
            {currentResort?.name || 'Your mountain'}
          </h1>
          <p className="mt-1 text-sm text-muted">
            {insideTrackedResort
              ? `You're at the resort · ${tracking.statusLabel}`
              : 'Live waits, the best lift now, and quick controls for your day.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor="home-resort">Mountain</label>
          <select
            id="home-resort"
            data-testid="home-resort-select"
            value={resortId}
            onChange={(event) => selectResort(event.target.value)}
            className="field !h-10 !w-auto max-w-[250px] pr-8 text-xs font-semibold"
          >
            {resortOptions.map((item) => (
              <option key={item.id} value={item.id}>{item.name}</option>
            ))}
          </select>
          <button
            type="button"
            onClick={loadBoard}
            disabled={isOffline}
            data-testid="home-refresh"
            className="btn-secondary !min-h-[40px] !px-3.5 !py-2"
          >
            <RefreshCw className="h-4 w-4" />
            Refresh
          </button>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <span className="chip">
          <Clock3 className="h-3.5 w-3.5" />
          {now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
        </span>
        {typeof openLifts === 'number' && (
          <span className="chip">
            <MapPin className="h-3.5 w-3.5" />
            {openLifts} of {totalLifts} lifts open
          </span>
        )}
        {currentResort?.snow && (
          <span className="chip">
            {Number(currentResort.snow.new_snow_24h_inches || 0)} in new snow
          </span>
        )}
        {insideTrackedResort && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-walkon px-3 py-1.5 text-xs font-semibold text-walkontext" data-testid="home-at-resort">
            <CheckCircle2 className="h-3.5 w-3.5" />
            At {currentResort?.name}
          </span>
        )}
        {batterySaver && (
          <span data-testid="glance-battery-saver" className="inline-flex items-center gap-1.5 rounded-full border border-line bg-modfill px-3 py-1.5 text-xs font-semibold text-modtext">
            <BatteryWarning className="h-3.5 w-3.5" />
            Battery saver on · {batteryLevel}%
          </span>
        )}
        {isOffline && (
          <span data-testid="glance-offline" className="inline-flex items-center gap-1.5 rounded-full border border-line bg-ink px-3 py-1.5 text-xs font-semibold text-onink">
            <WifiOff className="h-3.5 w-3.5" />
            Offline · saved {cachedAt ? formatClockTime(cachedAt) : 'data'}{pendingCount > 0 ? ` · ${pendingCount} waiting` : ''}
          </span>
        )}
      </div>

      {/* Best lift now */}
      <section className="mt-5 rounded-3xl border border-line bg-surface p-5 shadow-card sm:p-7" data-testid="glance-recommendation">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.18em] text-skytext">
            <Route className="h-4 w-4" />
            Best lift now · {GOAL_LABELS[goal]}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {GOALS.map((item) => (
              <button
                key={item}
                type="button"
                data-testid={`home-goal-${item}`}
                aria-pressed={goal === item}
                onClick={() => setGoal(item)}
                className={`rounded-full px-2.5 py-1.5 text-[11px] font-semibold transition ${
                  goal === item ? 'bg-ink text-onink' : 'border border-line bg-surface text-muted hover:text-ink'
                }`}
              >
                {GOAL_LABELS[item]}
              </button>
            ))}
          </div>
        </div>

        {recommendationLoading && !recommendation ? (
          <p className="mt-4 inline-flex items-center gap-2 text-lg font-semibold text-muted">
            <Loader2 className="h-5 w-5 animate-spin" /> Finding the best lift…
          </p>
        ) : best ? (
          <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
            <div className="min-w-0">
              <div className="font-display text-4xl font-bold leading-none tracking-tight text-ink sm:text-6xl" data-testid="glance-recommendation-lift">
                {best.lift_name}
              </div>
              <div className="mt-2 text-base font-semibold text-muted sm:text-lg">
                {best.resort_name || recommendation?.resort_name || currentResort?.name}
              </div>
              <div className="mt-1 text-sm text-muted">{best.reason || GOAL_LABELS[goal]}</div>
            </div>
            <div className="text-right">
              <div className="font-display text-6xl font-bold leading-none tabular-nums text-ink sm:text-8xl">
                {Math.round(Number(best.predicted_arrival_wait_minutes) || 0)}
              </div>
              <div className="mt-1 text-xs font-bold uppercase tracking-widest text-muted">min at the bottom</div>
            </div>
          </div>
        ) : (
          <p className="mt-4 text-lg font-semibold leading-snug text-muted" data-testid="glance-recommendation-message">
            {isOffline && !board
              ? 'The best lift updates when you are back online.'
              : recommendation?.message || 'No open lift is available right now.'}
          </p>
        )}

        <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-line pt-4">
          <Link to={`/lifts?resorts=${resortId}`} className="btn-primary !min-h-[40px] !px-4 !py-2">
            Full lift board
            <ArrowRight className="h-4 w-4" />
          </Link>
          <Link to="/privacy" className="btn-secondary !min-h-[40px] !px-3.5 !py-2 !text-xs">
            Privacy Policy
          </Link>
        </div>
      </section>

      {/* Quick start controls */}
      <section className="mt-5" aria-label="Start voice cues and notifications">
        <div className="mb-2 text-[11px] font-bold uppercase tracking-[0.18em] text-muted">Start your mountain day</div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {/* Voice cues */}
          <div className="card p-4 sm:p-5" data-testid="home-voice-card">
            <div className="flex items-start justify-between gap-3">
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
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="home-voice-toggle"
                aria-pressed={audioEnabled}
                onClick={handleVoiceToggle}
                className={audioEnabled ? 'btn-secondary !min-h-[40px] !px-4 !py-2' : 'btn-primary !min-h-[40px] !px-4 !py-2'}
              >
                {audioEnabled ? 'Voice cues on' : 'Start voice cues'}
              </button>
              <button
                type="button"
                data-testid="home-voice-settings"
                onClick={() => setShowVoicePanel((open) => !open)}
                aria-expanded={showVoicePanel}
                className="btn-secondary !min-h-[40px] !px-3.5 !py-2 !text-xs"
              >
                <Settings2 className="h-4 w-4" />
                Voice settings
              </button>
            </div>
            <p className="mt-2 text-[11px] font-medium text-muted" data-testid="home-voice-status">
              {batterySaver
                ? 'Voice cues are paused by battery saver.'
                : voiceLoading
                  ? `Loading ${selectedVoice?.name || 'voice'} (${neuralVoiceState.percent ?? 0}%). The first cue takes a few seconds.`
                  : selectedProvider === 'kokoro' && neuralSupported
                    ? `${selectedVoice?.name || 'Heart'} neural voice · offline · free`
                    : 'Using a device voice.'}
              {voiceMessage ? ` ${voiceMessage}` : ''}
            </p>
            {showVoicePanel && (
              <VoicePanel primary={best} onClose={() => setShowVoicePanel(false)} />
            )}
          </div>

          {/* Notifications */}
          <div className="card p-4 sm:p-5" data-testid="home-notifications-card">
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
                data-testid="home-notifications-toggle"
                aria-pressed={notificationsActive}
                onClick={handleNotificationsToggle}
                disabled={!notificationsSupported()}
                className={notificationsActive ? 'btn-secondary !min-h-[40px] !px-4 !py-2' : 'btn-primary !min-h-[40px] !px-4 !py-2'}
              >
                {notificationsActive ? 'Notifications on' : 'Turn on notifications'}
              </button>
              <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${notificationsActive ? 'bg-walkon text-walkontext' : 'bg-canvas text-muted'}`}>
                {notificationsActive ? 'On' : notificationPermission === 'denied' ? 'Blocked' : notificationPermission === 'unsupported' ? 'Unavailable' : 'Off'}
              </span>
            </div>
            <p className="mt-2 text-[11px] font-medium text-muted" data-testid="home-notifications-status">
              {notificationMessage || (notificationsActive
                ? 'On for this device. You will get alerts even when the screen is off.'
                : 'Alerts stay on your phone. No account or push server is needed.')}
            </p>
          </div>

          {/* Location and background timing */}
          <div className="card p-4 sm:p-5" data-testid="home-background-card">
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
                      data-testid="home-background-enable"
                      onClick={handleBackgroundPrompt}
                      className={bgState.granted ? 'btn-secondary !min-h-[40px] !px-4 !py-2' : 'btn-primary !min-h-[40px] !px-4 !py-2'}
                    >
                      {bgState.granted ? 'All-the-time location on' : 'Allow all the time'}
                    </button>
                  )}
                  <button
                    type="button"
                    data-testid="home-location-settings"
                    onClick={() => setShowLocationModal(true)}
                    className="btn-secondary !min-h-[40px] !px-3.5 !py-2 !text-xs"
                  >
                    <Settings2 className="h-4 w-4" />
                    Location settings
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  data-testid="home-enable-location"
                  onClick={() => setShowLocationModal(true)}
                  className="btn-primary !min-h-[40px] !px-4 !py-2"
                >
                  <LocateFixed className="h-4 w-4" />
                  Turn on location
                </button>
              )}
            </div>
            <p className="mt-2 text-[11px] font-medium text-muted" data-testid="home-location-status">
              {locationMessage || bgMessage || (tracking.onboardingMode === 'location'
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

      {/* Pinned lifts */}
      <section className="mt-6" aria-label="Pinned lifts">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.18em] text-muted">
            <Star className="h-4 w-4 fill-amber-400 text-amber-400" />
            Pinned lifts
          </div>
          <Link to="/lifts" className="text-xs font-semibold text-skytext hover:underline">Manage on the board</Link>
        </div>
        {pinnedRows.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-line bg-surface/60 p-6 text-center text-sm font-semibold text-muted">
            No pinned lifts yet. Star a lift on the board to see it here at a glance.
          </div>
        ) : (
          <div className="space-y-3">
            {pinnedRows.map(({ lift, resort }) => {
              const state = lift.state || {};
              const open = lift.status === 'open';
              return (
                <div key={lift.id} data-testid={`glance-lift-${lift.id}`} className="card flex flex-wrap items-center justify-between gap-4 p-5 sm:p-6">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-display text-2xl font-bold leading-none tracking-tight text-ink sm:text-4xl">{lift.name}</h2>
                      <LiftStatusPill status={lift.status} liftId={`glance-${lift.id}`} />
                      <LiftMotionBadge motion={lift.motion} liftId={`glance-${lift.id}`} />
                    </div>
                    <div className="mt-2 text-sm font-semibold text-muted sm:text-base">{resort.name} · {resort.region}</div>
                    <div className="mt-1 text-xs font-medium text-muted">{provenanceText(state)}</div>
                  </div>
                  <div className="flex items-center gap-4 sm:gap-6">
                    <div className="text-right">
                      <div className="text-xs font-bold uppercase tracking-wider text-muted">At the bottom</div>
                      <div className="font-display text-2xl font-bold tabular-nums text-ink sm:text-4xl">
                        {open ? `about ${state.predicted_arrival_wait_minutes} min` : '—'}
                      </div>
                    </div>
                    <WaitBadge minutes={state.displayed_wait_minutes} status={lift.status} liftId={`glance-wait-${lift.id}`} size="lg" />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {tracking.events?.length > 0 && (
        <p className="mt-4 text-xs text-muted">
          Last activity: {tracking.events[0].line}
          {currentResort?.snow?.fetched_at ? ` · snow updated ${formatRelativeTime(currentResort.snow.fetched_at)}` : ''}
        </p>
      )}
    </div>
  );
}
