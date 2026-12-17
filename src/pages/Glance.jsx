import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, BatteryWarning, Clock3, Route, Star, WifiOff } from 'lucide-react';
import { api } from '@/api/client';
import { getCachedBoard } from '@/lib/offlineStore';
import { isOfflineNow } from '@/lib/deviceState';
import { useDeviceConditions } from '@/lib/DeviceConditions';
import { getPinnedLiftIds } from '@/lib/pins';
import { getRoutingGoal } from '@/lib/onboarding';
import { BrandMark, BrandWordmark } from '@/components/Brand';
import { WaitBadge, LiftStatusPill, LiftMotionBadge } from '@/components/Badges';
import { GOAL_LABELS, formatClockTime, formatRelativeTime, provenanceText } from '@/lib/format';

const DEFAULT_RESORTS = ['alpental', 'snoqualmie-west'];

function readSelectedResorts() {
  try {
    const saved = JSON.parse(localStorage.getItem('vrtiq_selected_resorts') || 'null');
    if (Array.isArray(saved) && saved.length > 0) return saved;
  } catch { /* ignore */ }
  return DEFAULT_RESORTS;
}

export default function Glance() {
  const { isOffline, batterySaver, batteryLevel, pendingCount } = useDeviceConditions();
  const [selected] = useState(readSelectedResorts);
  const [pinned] = useState(getPinnedLiftIds);
  const [board, setBoard] = useState(null);
  const [cachedAt, setCachedAt] = useState(null);
  const [recommendation, setRecommendation] = useState(null);
  const [now, setNow] = useState(() => new Date());

  const load = useCallback(async () => {
    if (isOfflineNow()) {
      const cached = await getCachedBoard(selected);
      if (cached) { setBoard(cached.data); setCachedAt(cached.cachedAt); }
      return;
    }
    try {
      const data = await api.board(selected);
      setBoard(data);
      setCachedAt(null);
    } catch {
      const cached = await getCachedBoard(selected);
      if (cached) { setBoard(cached.data); setCachedAt(cached.cachedAt); }
    }
  }, [selected]);

  useEffect(() => { load(); }, [load, isOffline]);
  useEffect(() => {
    const delay = batterySaver ? 60_000 : 30_000;
    const tick = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      setNow(new Date());
      if (!isOfflineNow()) load();
    };
    const timer = setInterval(tick, delay);
    const onVisible = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load, batterySaver]);

  useEffect(() => {
    const resortId = board?.resorts?.[0]?.id;
    if (!resortId || isOffline) return undefined;
    let cancelled = false;
    api.routing.recommend({ resort_id: resortId, goal: getRoutingGoal(), count: 1 })
      .then((result) => { if (!cancelled) setRecommendation(result); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [board?.resorts, isOffline]);

  const pinnedRows = useMemo(() => {
    const byId = new Map();
    for (const resort of board?.resorts || []) {
      for (const lift of resort.lifts || []) byId.set(lift.id, { lift, resort });
    }
    return pinned.map((id) => byId.get(id)).filter(Boolean);
  }, [board, pinned]);

  return (
    <div className="min-h-screen bg-[#020617] px-4 py-5 text-white sm:px-8">
      <div className="mx-auto max-w-5xl">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-2.5">
            <BrandMark size={38} />
            <div>
              <BrandWordmark dark />
              <div className="text-[10px] font-semibold uppercase tracking-[0.2em] text-slate-400">Glance view</div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {batterySaver && (
              <span data-testid="glance-battery-saver" className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/40 bg-amber-400/15 px-3 py-1.5 text-sm font-bold text-amber-200">
                <BatteryWarning className="h-4 w-4" />
                Battery saver on · {batteryLevel}%
              </span>
            )}
            {isOffline && (
              <span data-testid="glance-offline" className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 py-1.5 text-sm font-bold text-white">
                <WifiOff className="h-4 w-4" />
                Offline · saved {cachedAt ? formatClockTime(cachedAt) : 'data'}{pendingCount > 0 ? ` · ${pendingCount} waiting` : ''}
              </span>
            )}
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/20 px-3 py-1.5 text-sm font-semibold text-slate-200">
              <Clock3 className="h-4 w-4" />
              {now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
            </span>
            <Link to="/" className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-sm font-bold text-ink">
              <ArrowLeft className="h-4 w-4" />
              Board
            </Link>
          </div>
        </div>

        {/* Best lift */}
        <section className="mt-6 rounded-3xl border border-white/15 bg-white/[0.06] p-5 sm:p-7" data-testid="glance-recommendation">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.2em] text-sky-300">
            <Route className="h-4 w-4" />
            Best lift now · {GOAL_LABELS[getRoutingGoal()]}
          </div>
          {recommendation?.primary ? (
            <div className="mt-3 flex flex-wrap items-end justify-between gap-4">
              <div>
                <div className="font-display text-4xl font-bold leading-none tracking-tight sm:text-6xl" data-testid="glance-recommendation-lift">
                  {recommendation.primary.lift_name}
                </div>
                <div className="mt-2 text-lg font-semibold text-slate-300 sm:text-2xl">{recommendation.resort_name}</div>
                <div className="mt-1 text-base text-slate-400">{recommendation.primary.reason}</div>
              </div>
              <div className="text-right">
                <div className="font-display text-6xl font-bold leading-none tabular-nums sm:text-8xl">{recommendation.primary.predicted_arrival_wait_minutes}</div>
                <div className="mt-1 text-base font-bold uppercase tracking-widest text-slate-300">min at the bottom</div>
              </div>
            </div>
          ) : (
            <p className="mt-3 text-2xl font-semibold text-slate-300">
              {isOffline ? 'The best lift updates when you are back online.' : recommendation?.message || 'Checking the mountain…'}
            </p>
          )}
        </section>

        {/* Pinned lifts only */}
        <section className="mt-6" aria-label="Pinned lifts">
          <div className="mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-[0.2em] text-slate-400">
            <Star className="h-4 w-4 fill-amber-300 text-amber-300" />
            Pinned lifts
          </div>
          {pinnedRows.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-white/20 p-8 text-center text-xl font-semibold text-slate-300">
              No pinned lifts yet. Star a lift on the board to see it here at a glance.
            </div>
          ) : (
            <div className="space-y-3">
              {pinnedRows.map(({ lift, resort }) => {
                const state = lift.state || {};
                const open = lift.status === 'open';
                return (
                  <div key={lift.id} data-testid={`glance-lift-${lift.id}`} className="flex flex-wrap items-center justify-between gap-4 rounded-3xl bg-white p-5 text-ink shadow-xl sm:p-6">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="font-display text-3xl font-bold leading-none tracking-tight sm:text-5xl">{lift.name}</h2>
                        <LiftStatusPill status={lift.status} liftId={`glance-${lift.id}`} />
                        <LiftMotionBadge motion={lift.motion} liftId={`glance-${lift.id}`} />
                      </div>
                      <div className="mt-2 text-base font-semibold text-muted sm:text-lg">{resort.name} · {resort.region}</div>
                      <div className="mt-1 text-sm font-medium text-muted">{provenanceText(state)}</div>
                    </div>
                    <div className="flex items-center gap-4 sm:gap-6">
                      <div className="text-right">
                        <div className="text-xs font-bold uppercase tracking-wider text-muted">At the bottom</div>
                        <div className="font-display text-3xl font-bold tabular-nums sm:text-5xl">{open ? `about ${state.predicted_arrival_wait_minutes} min` : '—'}</div>
                      </div>
                      <WaitBadge minutes={state.displayed_wait_minutes} status={lift.status} liftId={`glance-wait-${lift.id}`} size="xl" />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
