// Live "which lift am I on" card with quick fixes and the current wait/ride timer.

import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check, Clock3, MapPin, Mountain, Pencil, Radio, X } from 'lucide-react';
import { useTracking } from '@/lib/TrackingContext';
import {
  formatElapsedClock, formatWaitSeconds, metersToFeet, useRideLog,
} from '@/lib/rideLog';
import RideEditDialog from '@/components/RideEditDialog';

function secondsSince(iso, nowMs) {
  const start = iso ? new Date(iso).getTime() : NaN;
  if (!Number.isFinite(start)) return 0;
  return Math.max(0, Math.floor((nowMs - start) / 1000));
}

export default function CurrentRideCard({ showLogLink = true, className = '' }) {
  const tracking = useTracking();
  const rides = useRideLog();
  const [fixOpen, setFixOpen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const snapshot = tracking.snapshot || {};
  const state = snapshot.state;
  const lift = tracking.currentLift || (snapshot.lift_id ? tracking.zones.lifts.find((item) => item.id === snapshot.lift_id) : null);
  const resort = tracking.currentResort || (snapshot.resort_id ? tracking.zones.resorts.find((item) => item.id === snapshot.resort_id) : null);
  const activeRide = useMemo(() => rides.find((ride) => ride.status === 'riding') || null, [rides]);
  const onChair = state === 'RIDING_LIFT' && Boolean(lift);
  const inQueue = state === 'IN_QUEUE' && Boolean(lift);
  const atResort = state === 'IN_RESORT' && Boolean(resort);
  const locationOn = tracking.onboardingMode === 'location';
  const live = onChair || inQueue;

  useEffect(() => {
    if (!live && !fixOpen) return undefined;
    setNowMs(Date.now());
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [live, fixOpen]);

  const elapsed = onChair
    ? secondsSince(snapshot.load_utc || activeRide?.load_utc, nowMs)
    : inQueue
      ? secondsSince(snapshot.queue_entry_utc, nowMs)
      : 0;
  const waitSeconds = activeRide?.wait_seconds ?? snapshot.last_wait_seconds ?? null;
  const elevationGainM = snapshot.ride_gain_m ?? activeRide?.elevation_gain_m ?? null;
  const elevationFeet = elevationGainM !== null && Number(elevationGainM) > 0 ? metersToFeet(elevationGainM) : null;
  const estimatedVerticalFeet = activeRide?.estimated_vertical_feet ?? null;
  const canSetCurrent = locationOn && tracking.status === 'active' && tracking.zones.lifts.length > 0;

  const handleSaveFix = async (payload) => {
    await tracking.fixCurrent(payload);
    setFixOpen(false);
  };

  const handleFinish = async () => {
    await tracking.finishCurrentRide();
  };

  const handleClear = async () => {
    await tracking.clearCurrent();
  };

  return (
    <section
      data-testid="current-ride-card"
      className={`rounded-[2rem] border p-5 shadow-card sm:p-6 ${
        onChair
          ? 'border-skyborder bg-skyfill/45'
          : inQueue
            ? 'border-line bg-surface'
            : 'border-line bg-surface/80'
      } ${className}`}
      aria-label="Current lift"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.16em] text-muted">
          {onChair || inQueue ? <Radio className="h-4 w-4 text-skytext" /> : <Mountain className="h-4 w-4" />}
          {onChair ? 'You are on' : inQueue ? 'In line at' : 'Current lift'}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {live && (
            <span className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${
              snapshot.manual ? 'bg-modfill text-modtext' : 'bg-surface text-muted ring-1 ring-line'
            }`}>
              {snapshot.manual ? 'Set by you' : 'Auto-detected'}
            </span>
          )}
          {showLogLink && (
            <Link
              to="/rides"
              data-testid="current-ride-log-link"
              className="inline-flex min-h-[36px] items-center gap-1 rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-bold text-ink transition hover:bg-canvas"
            >
              Ride log <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          )}
        </div>
      </div>

      {onChair ? (
        <>
          <h2 data-testid="current-ride-lift" className="mt-2 break-words font-display text-4xl font-bold leading-[0.98] tracking-tight text-ink sm:text-5xl">
            {lift.name}
          </h2>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-semibold text-muted sm:text-base">
            <span className="inline-flex items-center gap-1"><MapPin className="h-4 w-4" />{resort?.name || activeRide?.resort_name || ''}</span>
            <span data-testid="current-ride-state" className="inline-flex items-center gap-1 font-bold text-ink">
              <Clock3 className="h-4 w-4" /> On the chair {formatElapsedClock(elapsed)}
            </span>
          </div>
          <div className="mt-3 flex flex-wrap gap-2 text-xs font-bold sm:text-sm">
            <span data-testid="current-ride-wait" className="rounded-full border border-line bg-surface px-3 py-1.5 text-ink">
              {formatWaitSeconds(waitSeconds)}
            </span>
            {elevationFeet !== null && (
              <span data-testid="current-ride-elevation" className="rounded-full bg-surface px-3 py-1.5 text-skytext ring-1 ring-line">
                Elevation +{elevationFeet.toLocaleString()} ft
              </span>
            )}
            {estimatedVerticalFeet !== null && elevationFeet === null && (
              <span data-testid="current-ride-elevation" className="rounded-full bg-surface px-3 py-1.5 text-skytext ring-1 ring-line">
                Your elevation estimate +{Number(estimatedVerticalFeet).toLocaleString()} ft
              </span>
            )}
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              data-testid="current-ride-finish"
              onClick={handleFinish}
              className="btn-primary !min-h-[48px] !rounded-2xl !px-4 !py-2.5"
            >
              <Check className="h-4 w-4" /> I&apos;m off this lift
            </button>
            <button
              type="button"
              data-testid="current-ride-fix"
              onClick={() => setFixOpen(true)}
              disabled={!canSetCurrent}
              className="btn-secondary !min-h-[48px] !rounded-2xl !px-4 !py-2.5"
            >
              <Pencil className="h-4 w-4" /> Not right? Fix
            </button>
            <button
              type="button"
              data-testid="current-ride-clear"
              onClick={handleClear}
              className="inline-flex min-h-[48px] items-center gap-1.5 rounded-2xl border border-line bg-surface px-4 py-2.5 text-sm font-bold text-muted transition hover:text-ink"
            >
              <X className="h-4 w-4" /> Not on a lift
            </button>
          </div>
        </>
      ) : inQueue ? (
        <>
          <h2 data-testid="current-ride-lift" className="mt-2 break-words font-display text-4xl font-bold leading-[0.98] tracking-tight text-ink sm:text-5xl">
            {lift.name}
          </h2>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-semibold text-muted sm:text-base">
            <span className="inline-flex items-center gap-1"><MapPin className="h-4 w-4" />{resort?.name || ''}</span>
            <span data-testid="current-ride-state" className="inline-flex items-center gap-1 font-bold text-ink">
              <Clock3 className="h-4 w-4" /> In line {formatElapsedClock(elapsed)}
            </span>
          </div>
          <p className="mt-2 text-xs font-medium text-muted sm:text-sm">
            The wait stops when you sit down on the chair.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              data-testid="current-ride-fix"
              onClick={() => setFixOpen(true)}
              disabled={!canSetCurrent}
              className="btn-primary !min-h-[48px] !rounded-2xl !px-4 !py-2.5"
            >
              <Pencil className="h-4 w-4" /> Not right? Fix
            </button>
            <button
              type="button"
              data-testid="current-ride-clear"
              onClick={handleClear}
              className="inline-flex min-h-[48px] items-center gap-1.5 rounded-2xl border border-line bg-surface px-4 py-2.5 text-sm font-bold text-muted transition hover:text-ink"
            >
              <X className="h-4 w-4" /> Not in this line
            </button>
          </div>
        </>
      ) : (
        <>
          <h2 data-testid="current-ride-lift" className="mt-2 break-words font-display text-2xl font-bold leading-tight tracking-tight text-ink sm:text-3xl">
            {atResort
              ? resort?.name || 'At the mountain'
              : locationOn
                ? 'Not on a lift yet'
                : 'Turn on location to see your lift'}
          </h2>
          <p data-testid="current-ride-state" className="mt-1.5 text-sm font-medium leading-relaxed text-muted">
            {atResort
              ? 'You are at the mountain, but not in a lift line or on a chair. If detection missed a lift, set it here.'
              : locationOn
                ? 'When you enter a lift line or sit on a chair, the lift name and timer show here.'
                : 'Location timing shows the lift you are on and adds waits to your ride log. You can turn it on in Lift times settings.'}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            {atResort && canSetCurrent && (
              <button
                type="button"
                data-testid="current-ride-fix"
                onClick={() => setFixOpen(true)}
                className="btn-primary !min-h-[48px] !rounded-2xl !px-4 !py-2.5"
              >
                <Pencil className="h-4 w-4" /> Set current lift
              </button>
            )}
            {!locationOn && (
              <Link to="/lifts?tab=settings" className="btn-secondary !min-h-[48px] !rounded-2xl !px-4 !py-2.5">
                <Radio className="h-4 w-4" /> Location settings
              </Link>
            )}
            {!atResort && locationOn && canSetCurrent && (
              <button
                type="button"
                data-testid="current-ride-fix"
                onClick={() => setFixOpen(true)}
                className="btn-secondary !min-h-[48px] !rounded-2xl !px-4 !py-2.5"
              >
                <Pencil className="h-4 w-4" /> Pick a lift
              </button>
            )}
          </div>
        </>
      )}

      {fixOpen && (
        <RideEditDialog
          mode="current"
          ride={activeRide}
          currentSnapshot={snapshot}
          resorts={tracking.zones.resorts}
          lifts={tracking.zones.lifts}
          defaultResortId={snapshot.resort_id || ''}
          onClose={() => setFixOpen(false)}
          onSave={handleSaveFix}
        />
      )}
    </section>
  );
}
