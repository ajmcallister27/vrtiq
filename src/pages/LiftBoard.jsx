import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  BellRing, Check, CloudSnow, Glasses, Loader2, LocateFixed, MapPin, RefreshCw,
  Search, Snowflake, Volume2, VolumeX, X, Route, BatteryWarning, WifiOff, Radio,
} from 'lucide-react';
import { api } from '@/api/client';
import { useMode } from '@/lib/ModeContext';
import { useDeviceConditions } from '@/lib/DeviceConditions';
import { useTracking } from '@/lib/TrackingContext';
import { cacheBoard, getCachedBoard } from '@/lib/offlineStore';
import { isOfflineNow } from '@/lib/deviceState';
import { getOnboardingMode, setOnboardingMode, getRoutingGoal, setRoutingGoal } from '@/lib/onboarding';
import { computePinnedAlerts, getPinnedLiftIds, setAlertLevels, togglePinnedLift } from '@/lib/pins';
import {
  getSeedSession, hasActivatedSeedToken, markSeedTokenActivated, setSeedSession,
} from '@/lib/seedSession';
import { GOAL_LABELS, PASS_TIER_LABELS, formatClockTime, waitBadgeClass } from '@/lib/format';
import PrivacyModal from '@/components/PrivacyModal';
import ComparisonBanner from '@/components/ComparisonBanner';
import SponsorCard from '@/components/SponsorCard';
import LiftCard from '@/components/LiftCard';

const DEFAULT_RESORTS = ['alpental', 'snoqualmie-west'];
const SELECTED_KEY = 'vrtiq_selected_resorts';
const GOALS = ['most_vert', 'blue_runs', 'shortest_lines', 'balanced'];

function readInitialSelection(searchParams) {
  const rawParam = searchParams.get('resorts') || searchParams.get('resort') || '';
  if (rawParam) return [...new Set(rawParam.split(',').map((id) => id.trim()).filter(Boolean))];
  try {
    const saved = JSON.parse(localStorage.getItem(SELECTED_KEY) || 'null');
    if (Array.isArray(saved) && saved.length > 0) return saved.filter((id) => typeof id === 'string');
  } catch { /* ignore */ }
  return DEFAULT_RESORTS;
}

export default function LiftBoard() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { mode, isSnowboard } = useMode();
  const {
    isOffline, simulatedOffline, batterySaver, batteryLevel, audioEnabled, setAudioEnabled, audioAllowed,
    pendingCount, speak,
  } = useDeviceConditions();
  const tracking = useTracking();

  const [selectedResorts, setSelectedResorts] = useState(() => readInitialSelection(searchParams));
  const [resortSearch, setResortSearch] = useState('');
  const [allResorts, setAllResorts] = useState([]);
  const [board, setBoard] = useState(null);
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
  const [seedSession, setSeedSessionState] = useState(getSeedSession);
  const [seedError, setSeedError] = useState(null);
  const seedHandledRef = useRef(null);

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

  // Load the public resort directory when online.
  useEffect(() => {
    if (isOffline) return;
    let cancelled = false;
    api.resorts()
      .then((data) => { if (!cancelled) setAllResorts(data.resorts || []); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [isOffline, simulatedOffline]);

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
      setBoard(null);
      setBoardError(null);
      setFromCache(false);
      setLoading(false);
      return;
    }
    if (!isOfflineNow()) setLoading(true);
    if (isOfflineNow()) {
      const cached = await getCachedBoard(selectedResorts);
      if (cached) {
        setBoard(cached.data);
        setCachedAt(cached.cachedAt);
        setFromCache(true);
        setBoardError(null);
        setAllResorts((previous) => previous.length > 0 ? previous : (cached.data.resorts || []).map((resort) => ({
          id: resort.id, name: resort.name, region: resort.region, pass_tier: resort.pass_tier,
        })));
      } else {
        setBoardError('You are offline and no cached board is stored for these resorts yet.');
      }
      setLoading(false);
      return;
    }
    try {
      const data = await api.board(selectedResorts);
      setBoard(data);
      setBoardError(null);
      setFromCache(false);
      setCachedAt(null);
      await cacheBoard(selectedResorts, data);
    } catch (error) {
      const cached = await getCachedBoard(selectedResorts);
      if (cached) {
        setBoard(cached.data);
        setCachedAt(cached.cachedAt);
        setFromCache(true);
        setBoardError(null);
      } else {
        setBoardError(error?.message || 'Could not load the Lift Time Board.');
      }
    } finally {
      setLoading(false);
    }
  }, [selectedResorts]);

  useEffect(() => { loadBoard(); }, [loadBoard, isOffline]);

  useEffect(() => {
    if (isOffline) return undefined;
    const timer = setInterval(() => { loadBoard(); }, 60_000);
    return () => clearInterval(timer);
  }, [isOffline, loadBoard]);

  // Onboarding modal state.
  useEffect(() => {
    const handler = (event) => setOnboardingState(event.detail || null);
    window.addEventListener('vrtiq:onboarding', handler);
    return () => window.removeEventListener('vrtiq:onboarding', handler);
  }, []);

  // Seed token validation (?seed_token=CODE).
  const seedParam = searchParams.get('seed_token');
  useEffect(() => {
    if (!seedParam) return;
    const code = seedParam.trim().toUpperCase();
    if (!code || seedHandledRef.current === code) return;
    seedHandledRef.current = code;
    const removeParam = () => {
      setSearchParams((previous) => {
        const next = new URLSearchParams(previous);
        next.delete('seed_token');
        return next;
      }, { replace: true });
    };
    (async () => {
      try {
        const existing = getSeedSession();
        if (existing?.token_code === code && hasActivatedSeedToken(code)) {
          setSeedSessionState(existing);
          setSeedError(null);
          return;
        }
        if (isOfflineNow()) {
          setSeedError('Connect to the internet once to activate your ski-school seed token.');
          return;
        }
        const result = await api.seedTokens.validate(code);
        if (result.valid) {
          const session = {
            token_code: result.token_code,
            resort_id: result.resort_id,
            resort_name: result.resort_name,
            group_label: result.group_label,
            activated_at: new Date().toISOString(),
          };
          setSeedSession(session);
          markSeedTokenActivated(result.token_code);
          setSeedSessionState(session);
          setSeedError(null);
        } else {
          setSeedError(result.error || 'That ski-school seed token is not active.');
        }
      } catch (error) {
        setSeedError(error?.message || 'Could not validate the ski-school seed token.');
      } finally {
        removeParam();
      }
    })();
  }, [seedParam, setSearchParams]);

  useEffect(() => {
    const handler = (event) => setSeedSessionState(event.detail || null);
    window.addEventListener('vrtiq:seed-session', handler);
    return () => window.removeEventListener('vrtiq:seed-session', handler);
  }, []);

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
    const changed = alerts.filter((alert) => alert.changed);
    for (const alert of changed) {
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        try { new Notification(alert.title, { body: alert.message, tag: `vrtiq-${alert.lift_id}-${alert.level}` }); } catch { /* ignore */ }
      }
      speak(alert.message);
    }
  }, [board, pinned, speak]);

  const handleTogglePin = useCallback((liftId) => {
    const wasPinned = getPinnedLiftIds().includes(liftId);
    const next = togglePinnedLift(liftId);
    setPinned(next);
    if (!wasPinned && typeof Notification !== 'undefined' && Notification.permission === 'default') {
      try { Notification.requestPermission().catch(() => {}); } catch { /* ignore */ }
    }
  }, []);

  // Routing for the first selected resort.
  const primaryResort = useMemo(() => {
    if (!board?.resorts) return null;
    return board.resorts.find((resort) => resort.id === selectedResorts[0]) || board.resorts[0] || null;
  }, [board, selectedResorts]);

  useEffect(() => {
    if (!primaryResort?.id) {
      setRecommendation(null);
      return undefined;
    }
    if (isOffline) {
      setRecommendation(null);
      setRecommendationError('Routing needs a connection. Cached waits and pinned lifts stay available.');
      setRecommendationLoading(false);
      return undefined;
    }
    let cancelled = false;
    setRecommendationLoading(true);
    setRecommendationError(null);
    api.routing.recommend({ resort_id: primaryResort.id, goal, count: 1 })
      .then((result) => { if (!cancelled) setRecommendation(result); })
      .catch((error) => {
        if (!cancelled) {
          setRecommendation(null);
          setRecommendationError(error?.message || 'Routing is unavailable right now.');
        }
      })
      .finally(() => { if (!cancelled) setRecommendationLoading(false); });
    return () => { cancelled = true; };
  }, [goal, primaryResort?.id, isOffline]);

  const handleGoal = (nextGoal) => {
    setRoutingGoal(nextGoal);
    setGoalState(nextGoal);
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
  };

  const clearSeedSession = () => {
    setSeedSession(null);
    setSeedSessionState(null);
    setSeedError(null);
  };

  const boardResorts = board?.resorts || [];
  const totalOpenLifts = boardResorts.reduce((sum, resort) => sum + resort.summary.open_lifts_count, 0);
  const servingResort = boardResorts.find((resort) => resort.id === seedSession?.resort_id) || null;

  return (
    <div className="pb-10">
      {onboarding === null && <PrivacyModal onChoose={handleOnboardingChoice} />}

      <div className="mx-auto max-w-6xl px-4 pt-5 lg:px-6">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="font-display text-2xl font-bold tracking-tight text-ink sm:text-3xl">Lift Time Board</h1>
              <span className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-2.5 py-1 text-[11px] font-semibold text-muted">
                <Snowflake className="h-3 w-3" />
                {mode === 'snowboard' ? 'Snowboard mode' : 'Ski mode'}
              </span>
            </div>
            <p className="mt-1 max-w-2xl text-sm text-muted">
              Hands-free waits from passive geofence checkpoints, snow, and closure data. No manual reports. No account needed.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Link
              to="/glance"
              className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-3.5 py-2 text-sm font-semibold text-ink transition hover:bg-canvas"
            >
              <Glasses className="h-4 w-4" />
              Glance view
            </Link>
            <button
              type="button"
              data-testid="refresh-board"
              onClick={loadBoard}
              disabled={loading || isOffline}
              className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-3.5 py-2 text-sm font-semibold text-ink transition hover:bg-canvas disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {/* Device / connectivity status strip */}
        <div className="mb-4 flex flex-wrap items-center gap-2">
          {onboarding === 'location' && (
            <span data-testid="tracking-status" className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold ${
              tracking.status === 'active' ? 'border-emerald-200 bg-walkon text-walkontext' : tracking.status === 'error' ? 'border-red-200 bg-peakfill text-peaktext' : 'border-line bg-white text-muted'
            }`}>
              <Radio className="h-3.5 w-3.5" />
              {tracking.status === 'active' ? tracking.statusLabel : tracking.status === 'starting' ? 'Starting passive geofences…' : tracking.status === 'error' ? 'Location unavailable' : 'Passive tracking idle'}
            </span>
          )}
          {onboarding === 'fallback' && (
            <span data-testid="fallback-mode-chip" className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-3 py-1.5 text-xs font-semibold text-muted">
              <LocateFixed className="h-3.5 w-3.5" />
              Fallback mode · no location detection
            </span>
          )}
          {batterySaver && (
            <span data-testid="battery-saver-indicator" className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-modfill px-3 py-1.5 text-xs font-semibold text-modtext">
              <BatteryWarning className="h-3.5 w-3.5" />
              Cold-Weather Battery Saver Active (&lt;20%) · {batteryLevel}% · uploads and audio paused
            </span>
          )}
          {(isOffline || fromCache) && (
            <span data-testid="offline-indicator" className="inline-flex items-center gap-1.5 rounded-full border border-line bg-ink px-3 py-1.5 text-xs font-semibold text-white">
              <WifiOff className="h-3.5 w-3.5" />
              {isOffline ? 'Offline Mode' : 'Cached board'} · Cached {cachedAt ? formatClockTime(cachedAt) : 'snapshot'}
            </span>
          )}
          {pendingCount > 0 && (
            <span data-testid="pending-sync-count" className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-3 py-1.5 text-xs font-semibold text-muted">
              <RefreshCw className="h-3.5 w-3.5" />
              {pendingCount} pending sync{batterySaver ? ' · paused for battery' : isOffline ? ' · waiting for signal' : ''}
            </span>
          )}
          {onboarding === 'location' && tracking.error && (
            <span className="text-xs font-medium text-peaktext">{tracking.error}</span>
          )}
        </div>

        {(seedSession || seedError) && (
          <div className="mb-4">
            {seedSession && (
              <div data-testid="seed-session-banner" className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-200 bg-walkon px-4 py-3 text-sm text-walkontext">
                <span className="inline-flex items-center gap-2 font-semibold">
                  <Check className="h-4 w-4" />
                  Ski School Seed active · {seedSession.group_label} · {seedSession.resort_name}
                  {servingResort ? ` · ${servingResort.summary.avg_wait_minutes} min avg board wait` : ''}
                </span>
                <span className="text-xs font-medium">Checkpoints tag anonymously to this group ({seedSession.token_code}).</span>
                <button type="button" onClick={clearSeedSession} className="rounded-full bg-white/70 px-2.5 py-1 text-xs font-semibold hover:bg-white">
                  Clear
                </button>
              </div>
            )}
            {seedError && (
              <div role="alert" className="flex items-center justify-between gap-2 rounded-2xl border border-red-200 bg-peakfill px-4 py-3 text-sm font-medium text-peaktext">
                <span>{seedError}</span>
                <button type="button" onClick={() => setSeedError(null)} aria-label="Dismiss seed token error"><X className="h-4 w-4" /></button>
              </div>
            )}
          </div>
        )}

        {pinnedAlerts.length > 0 && (
          <div className="mb-4 space-y-2" data-testid="pinned-alerts" aria-live="polite">
            {pinnedAlerts.map((alert) => (
              <div
                key={alert.lift_id}
                data-testid={`pinned-alert-${alert.lift_id}`}
                className={`flex items-start gap-3 rounded-2xl border px-4 py-3 ${
                  alert.level === 'walk_on' ? 'border-emerald-200 bg-walkon text-walkontext' : 'border-red-200 bg-peakfill text-peaktext'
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

        {loading && !board ? (
          <div className="card flex items-center justify-center gap-2 py-16 text-sm font-medium text-muted">
            <Loader2 className="h-5 w-5 animate-spin" />
            Loading lift waits…
          </div>
        ) : boardError && !board ? (
          <div className="card p-8 text-center">
            <p className="font-semibold text-ink">Board unavailable</p>
            <p className="mt-1 text-sm text-muted">{boardError}</p>
            <button type="button" onClick={loadBoard} className="mt-4 rounded-full bg-ink px-4 py-2 text-sm font-semibold text-white">Try again</button>
          </div>
        ) : (
          <>
            <ComparisonBanner resorts={boardResorts} bestPickResortId={board?.best_pick_resort_id} />

            {/* Resort selector */}
            <section className="card mb-4 p-4" aria-label="Resort selector">
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-muted">Resorts on this board</div>
                <span className="text-[11px] font-medium text-muted">{totalOpenLifts} open lifts</span>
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
                          aria-label={`Remove ${meta.name} from board`}
                          onClick={() => removeResort(id)}
                          className="rounded-full p-0.5 transition hover:bg-white/70"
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
                  placeholder="Add resorts to this board..."
                  aria-label="Add resorts to this board"
                  data-testid="resort-search"
                  className="h-10 w-full rounded-xl border border-line bg-white pl-9 pr-3 text-sm text-ink placeholder:text-slate-400 focus:border-skyborder focus:outline-none focus:ring-2 focus:ring-skyfill"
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
                      className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-3 py-1.5 text-sm font-medium text-ink transition hover:border-skyborder hover:bg-skyfill/50"
                    >
                      <MapPin className="h-3.5 w-3.5 text-muted" />
                      {resort.name}
                      <span className="text-xs font-medium text-muted">{resort.region}</span>
                    </button>
                  ))}
                </div>
              )}
            </section>

            {/* Daily goal + routing recommendation */}
            <section className="card mb-5 p-4" data-testid="recommendation-card" aria-label="Daily goal routing">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-[0.14em] text-muted">Daily goal · anti-herding routing</div>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {GOALS.map((item) => (
                      <button
                        key={item}
                        type="button"
                        data-testid={`goal-${item}`}
                        aria-pressed={goal === item}
                        onClick={() => handleGoal(item)}
                        className={`rounded-full px-3 py-1.5 text-xs font-semibold transition sm:text-sm ${
                          goal === item ? 'bg-ink text-white shadow-sm' : 'border border-line bg-white text-muted hover:text-ink'
                        }`}
                      >
                        {GOAL_LABELS[item]}
                      </button>
                    ))}
                  </div>
                </div>
                <button
                  type="button"
                  data-testid="audio-toggle"
                  aria-pressed={audioEnabled}
                  onClick={() => setAudioEnabled(!audioEnabled)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-2 text-xs font-semibold transition ${
                    audioAllowed ? 'border-line bg-white text-ink hover:bg-canvas' : 'border-amber-200 bg-modfill text-modtext'
                  }`}
                  title="Helmet audio cues for next-run routing"
                >
                  {audioEnabled && !batterySaver ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
                  {batterySaver ? 'Audio paused · battery saver' : audioEnabled ? 'Helmet audio on' : 'Helmet audio off'}
                </button>
              </div>

              <div className="mt-3 rounded-2xl border border-line bg-canvas/70 p-3.5">
                {recommendationLoading ? (
                  <span className="inline-flex items-center gap-2 text-sm font-medium text-muted"><Loader2 className="h-4 w-4 animate-spin" /> Finding the best lift…</span>
                ) : recommendationError ? (
                  <span className="text-sm font-medium text-muted">{recommendationError}</span>
                ) : recommendation?.primary ? (
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-ink text-white">
                        <Route className="h-4 w-4" />
                      </div>
                      <div>
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                          Recommended now at {recommendation.resort_name}{primaryResort && boardResorts.length > 1 ? ` · first resort on board` : ''}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2">
                          <span data-testid="recommendation-lift-name" className="font-display text-lg font-bold text-ink">{recommendation.primary.lift_name}</span>
                          <span className="rounded-full bg-white px-2.5 py-1 text-xs font-bold tabular-nums text-ink ring-1 ring-line">
                            {recommendation.primary.predicted_arrival_wait_minutes} min est. wait
                          </span>
                          <span className="text-xs font-medium text-muted">{recommendation.primary.effective_wait_minutes} min effective with active routing</span>
                        </div>
                        <p className="mt-1 text-xs text-muted">{recommendation.primary.reason} · {GOAL_LABELS[goal]}</p>
                      </div>
                    </div>
                  </div>
                ) : recommendation ? (
                  <span className="text-sm font-medium text-muted">{recommendation.message}</span>
                ) : (
                  <span className="text-sm font-medium text-muted">Select a resort to get a next-run recommendation.</span>
                )}
              </div>
            </section>

            {boardResorts.length === 0 ? (
              <div className="card p-10 text-center">
                <p className="font-display text-lg font-bold text-ink">Add a resort to this board</p>
                <p className="mt-1 text-sm text-muted">Use the search bar above to add an active resort.</p>
              </div>
            ) : (
              boardResorts.map((resort) => (
                <section key={resort.id} data-testid={`resort-section-${resort.id}`} className="mb-7" aria-label={`${resort.name} lifts`}>
                  <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="font-display text-xl font-bold text-ink sm:text-2xl">{resort.name}</h2>
                        <span className="rounded-full border border-line bg-white px-2.5 py-1 text-[11px] font-semibold text-muted">{PASS_TIER_LABELS[resort.pass_tier] || resort.pass_tier}</span>
                        <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${waitBadgeClass(resort.summary.avg_wait_minutes)}`}>
                          Avg {resort.summary.avg_wait_minutes} min
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                        <span className="inline-flex items-center gap-1"><MapPin className="h-3.5 w-3.5" />{resort.region}</span>
                        <span className="inline-flex items-center gap-1"><CloudSnow className="h-3.5 w-3.5" />{resort.snow.new_snow_24h_inches} in / 24h · {resort.snow.base_depth_inches} in base · {resort.snow.surface_condition}</span>
                        <span>Wind {resort.snow.wind_mph} mph</span>
                      </div>
                    </div>
                    <span className="text-xs font-medium text-muted">
                      {resort.summary.open_lifts_count} of {resort.summary.total_lifts_count} lifts open · {resort.local_hour}:00 local
                    </span>
                  </div>

                  <SponsorCard sponsor={resort.sponsor} averageWait={resort.summary.avg_wait_minutes} />

                  <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 2xl:grid-cols-3">
                    {resort.lifts.map((lift) => (
                      <LiftCard
                        key={lift.id}
                        lift={lift}
                        resortName={resort.name}
                        isSnowboard={isSnowboard}
                        pinned={pinned.includes(lift.id)}
                        onTogglePin={handleTogglePin}
                      />
                    ))}
                  </div>
                </section>
              ))
            )}
          </>
        )}
      </div>
    </div>
  );
}
