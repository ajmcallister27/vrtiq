// My rides: live current lift, ride history with waits, and ride corrections.

import React, { useEffect, useMemo, useState } from 'react';
import { Clock3, History, Pencil, Plus, Timer, TrendingUp } from 'lucide-react';
import { api } from '@/api/client';
import { useTracking } from '@/lib/TrackingContext';
import { formatClockTime } from '@/lib/format';
import {
  correctRide, createRide, deleteRide, formatDurationSeconds, formatWaitSeconds,
  localDateKey, metersToFeet, useRideLog,
} from '@/lib/rideLog';
import CurrentRideCard from '@/components/CurrentRideCard';
import RideEditDialog from '@/components/RideEditDialog';

const EMPTY_ZONES = { resorts: [], lifts: [] };

function dayLabel(key) {
  const today = localDateKey(new Date());
  const yesterday = localDateKey(new Date(Date.now() - 24 * 60 * 60 * 1000));
  if (key === today) return 'Today';
  if (key === yesterday) return 'Yesterday';
  const date = new Date(`${key}T12:00:00`);
  if (!Number.isFinite(date.getTime())) return key;
  return date.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}

function totalWaitLabel(rides) {
  const values = rides.map((ride) => ride.wait_seconds).filter((value) => value !== null && value !== undefined && Number.isFinite(Number(value)));
  if (values.length === 0) return '—';
  const total = values.reduce((sum, value) => sum + Number(value), 0);
  if (total === 0) return 'Walk-on';
  return formatDurationSeconds(total);
}

export default function Rides() {
  const tracking = useTracking();
  const rides = useRideLog();
  const [fallbackZones, setFallbackZones] = useState(null);
  const [dialog, setDialog] = useState(null);

  useEffect(() => {
    if (tracking.zones.lifts.length > 0) return undefined;
    let cancelled = false;
    api.trackingZones()
      .then((data) => { if (!cancelled) setFallbackZones({ resorts: data?.resorts || [], lifts: data?.lifts || [] }); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [tracking.zones.lifts.length]);

  const zones = tracking.zones.lifts.length > 0 ? tracking.zones : (fallbackZones || EMPTY_ZONES);
  const completed = useMemo(
    () => rides.filter((ride) => ride.status !== 'riding'),
    [rides]
  );
  const todayKey = localDateKey(new Date());
  const todayCount = completed.filter((ride) => localDateKey(ride.top_unload_utc || ride.load_utc) === todayKey).length;
  const verticalTotal = completed.reduce((sum, ride) => {
    const phoneFeet = metersToFeet(ride.elevation_gain_m);
    const feet = Number.isFinite(Number(phoneFeet)) && phoneFeet > 0 ? Number(phoneFeet) : Number(ride.estimated_vertical_feet) || 0;
    return sum + feet;
  }, 0);

  const groups = useMemo(() => {
    const map = new Map();
    for (const ride of completed) {
      const key = localDateKey(ride.top_unload_utc || ride.load_utc || ride.created_at);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(ride);
    }
    return [...map.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [completed]);

  const liftName = (ride) => ride.lift_name
    || zones.lifts.find((lift) => lift.id === ride.lift_id)?.name
    || 'Unknown lift';
  const resortName = (ride) => ride.resort_name
    || zones.resorts.find((resort) => resort.id === ride.resort_id)?.name
    || '';

  const handleSave = (payload) => {
    const lift = zones.lifts.find((item) => item.id === payload.liftId);
    const resort = zones.resorts.find((item) => item.id === lift?.resort_id);
    const waitSeconds = payload.waitMinutes !== null ? Math.round(payload.waitMinutes * 60) : null;
    const rideSeconds = payload.rideMinutes !== null ? Math.round(payload.rideMinutes * 60) : null;
    const baseFt = payload.estimatedBaseElevationFt;
    const topFt = payload.estimatedTopElevationFt;
    const verticalFeet = baseFt !== null && topFt !== null ? Math.max(0, Math.round(topFt - baseFt)) : null;
    if (dialog?.mode === 'log' && dialog.ride) {
      correctRide(dialog.ride.id, {
        lift_id: payload.liftId,
        lift_name: lift?.name || dialog.ride.lift_name,
        resort_id: lift?.resort_id || dialog.ride.resort_id,
        resort_name: resort?.name || dialog.ride.resort_name,
        wait_seconds: waitSeconds,
        ride_seconds: rideSeconds,
        estimated_base_elevation_ft: baseFt,
        estimated_top_elevation_ft: topFt,
        estimate_basis: payload.estimateBasis,
        note: payload.note,
        source: 'manual',
      });
      setDialog(null);
      return;
    }
    const topMs = payload.riddenAt ? new Date(payload.riddenAt).getTime() : Date.now();
    const topUnloadMs = Number.isFinite(topMs) ? topMs : Date.now();
    const loadMs = topUnloadMs - (rideSeconds ? rideSeconds * 1000 : 0);
    const queueMs = loadMs - (waitSeconds ? waitSeconds * 1000 : 0);
    createRide({
      resort_id: lift?.resort_id || null,
      resort_name: resort?.name || '',
      lift_id: payload.liftId,
      lift_name: lift?.name || 'Unknown lift',
      status: 'completed',
      source: 'manual',
      queue_entry_utc: waitSeconds !== null ? new Date(queueMs).toISOString() : null,
      load_utc: new Date(loadMs).toISOString(),
      top_unload_utc: new Date(topUnloadMs).toISOString(),
      detected_wait_seconds: null,
      wait_seconds: waitSeconds,
      wait_source: waitSeconds !== null ? 'user' : null,
      detected_ride_seconds: null,
      ride_seconds: rideSeconds,
      ride_source: rideSeconds !== null ? 'user' : null,
      elevation_gain_m: null,
      estimated_base_elevation_ft: baseFt,
      estimated_top_elevation_ft: topFt,
      estimated_vertical_feet: verticalFeet,
      estimate_basis: payload.estimateBasis,
      note: payload.note,
      corrected: false,
      ended_by: 'manual',
    });
    setDialog(null);
  };

  const handleDelete = (id) => {
    deleteRide(id);
    setDialog(null);
  };

  return (
    <div className="mx-auto max-w-4xl px-4 pt-5 pb-10 sm:px-6 sm:pt-7 lg:px-8">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-ink sm:text-3xl">My rides</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          See the lift you are on now and every lift you rode. Dispute a wrong entry and enter your own wait or elevation estimate.
        </p>
      </div>

      <CurrentRideCard className="mt-5" showLogLink={false} />

      <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4" aria-label="Ride summary">
        <div className="rounded-2xl border border-line bg-surface px-3.5 py-3">
          <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-muted"><History className="h-3.5 w-3.5" /> Lifts ridden</div>
          <div data-testid="rides-total" className="mt-0.5 font-display text-2xl font-bold tabular-nums text-ink">{completed.length}</div>
        </div>
        <div className="rounded-2xl border border-line bg-surface px-3.5 py-3">
          <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-muted"><Clock3 className="h-3.5 w-3.5" /> Today</div>
          <div data-testid="rides-today" className="mt-0.5 font-display text-2xl font-bold tabular-nums text-ink">{todayCount}</div>
        </div>
        <div className="rounded-2xl border border-line bg-surface px-3.5 py-3">
          <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-muted"><Timer className="h-3.5 w-3.5" /> Total wait</div>
          <div data-testid="rides-wait-total" className="mt-0.5 font-display text-xl font-bold tabular-nums text-ink">{totalWaitLabel(completed)}</div>
        </div>
        <div className="rounded-2xl border border-line bg-surface px-3.5 py-3">
          <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-muted"><TrendingUp className="h-3.5 w-3.5" /> Elevation</div>
          <div data-testid="rides-vertical-total" className="mt-0.5 font-display text-xl font-bold tabular-nums text-ink">
            {verticalTotal > 0 ? `+${Math.round(verticalTotal).toLocaleString()} ft` : '—'}
          </div>
        </div>
      </div>

      <section className="mt-7" aria-label="Ride log">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-xl font-bold text-ink">Ride log</h2>
            <p className="text-xs font-medium text-muted">Newest first. Saved on this device.</p>
          </div>
          <button
            type="button"
            data-testid="rides-add"
            onClick={() => setDialog({ mode: 'new' })}
            className="btn-secondary !min-h-[44px] !rounded-2xl !px-4 !py-2"
          >
            <Plus className="h-4 w-4" /> Add a ride
          </button>
        </div>

        {completed.length === 0 ? (
          <div data-testid="rides-empty" className="rounded-3xl border-2 border-dashed border-line bg-surface/60 p-8 text-center">
            <p className="font-display text-lg font-bold text-ink">No rides logged yet</p>
            <p className="mx-auto mt-1 max-w-md text-sm leading-relaxed text-muted">
              When location timing sees you get on a lift, the ride appears here with its wait time. You can also add a ride you already took.
            </p>
            <button
              type="button"
              onClick={() => setDialog({ mode: 'new' })}
              className="btn-primary mt-4 !min-h-[48px] !rounded-2xl !px-5 !py-2.5"
            >
              <Plus className="h-4 w-4" /> Add a ride
            </button>
          </div>
        ) : (
          <div className="space-y-5">
            {groups.map(([dayKey, dayRides]) => (
              <div key={dayKey}>
                <h3 className="mb-2 text-[11px] font-bold uppercase tracking-[0.16em] text-muted">
                  {dayLabel(dayKey)} · {dayRides.length} {dayRides.length === 1 ? 'ride' : 'rides'}
                </h3>
                <ul className="space-y-2.5">
                  {dayRides.map((ride) => {
                    const phoneFeet = metersToFeet(ride.elevation_gain_m);
                    const phoneGain = phoneFeet !== null && phoneFeet > 0 ? phoneFeet : null;
                    const estimatedGain = ride.estimated_vertical_feet;
                    const rideTime = formatDurationSeconds(ride.ride_seconds);
                    const badges = [];
                    if (ride.corrected) badges.push('You fixed this');
                    else if (ride.source === 'manual') badges.push('Added by you');
                    if (ride.estimate_basis === 'elevation' && estimatedGain !== null) badges.push('Estimated from elevation data');
                    if (ride.wait_source === 'user' && ride.wait_seconds !== null && !ride.corrected && ride.source !== 'manual') badges.push('Your wait estimate');
                    return (
                      <li
                        key={ride.id}
                        data-testid={`ride-row-${ride.id}`}
                        className="rounded-2xl border border-line bg-surface p-4"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                              <h4 className="break-words font-display text-lg font-bold leading-tight text-ink">{liftName(ride)}</h4>
                              {badges.map((badge) => (
                                <span key={badge} className="rounded-full bg-skyfill px-2 py-0.5 text-[10px] font-bold text-skytext">{badge}</span>
                              ))}
                            </div>
                            <div className="mt-1 text-xs font-semibold text-muted">
                              {[resortName(ride), formatClockTime(ride.top_unload_utc || ride.load_utc)].filter(Boolean).join(' · ')}
                            </div>
                            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-semibold text-muted">
                              {rideTime && <span>On lift {rideTime}</span>}
                              {phoneGain !== null && <span data-testid={`ride-elevation-${ride.id}`}>Phone elevation +{phoneGain.toLocaleString()} ft</span>}
                              {estimatedGain !== null && <span data-testid={`ride-est-elevation-${ride.id}`}>Est. gain +{Number(estimatedGain).toLocaleString()} ft</span>}
                              {['app_reload', 'timeout'].includes(ride.ended_by) && <span>Ride end not recorded</span>}
                            </div>
                            {ride.note && (
                              <p className="mt-1.5 text-xs font-medium leading-relaxed text-muted">Note: {ride.note}</p>
                            )}
                          </div>
                          <div className="flex shrink-0 flex-col items-end gap-2">
                            <div data-testid={`ride-wait-${ride.id}`} className="text-right font-display text-lg font-bold leading-tight text-ink">
                              {formatWaitSeconds(ride.wait_seconds)}
                            </div>
                            <button
                              type="button"
                              data-testid={`ride-fix-${ride.id}`}
                              onClick={() => setDialog({ mode: 'log', ride })}
                              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-line bg-canvas px-3 py-1.5 text-xs font-bold text-ink transition hover:bg-surface"
                            >
                              <Pencil className="h-3.5 w-3.5" /> Not right? Fix
                            </button>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        )}
        <p className="mt-5 text-[11px] font-medium leading-relaxed text-muted">
          Your ride log, wait corrections, and elevation estimates stay on this phone. They are not uploaded to the public board.
        </p>
      </section>

      {dialog && (
        <RideEditDialog
          mode={dialog.mode}
          ride={dialog.ride || null}
          resorts={zones.resorts}
          lifts={zones.lifts}
          defaultResortId={tracking.snapshot?.resort_id || ''}
          onClose={() => setDialog(null)}
          onSave={handleSave}
          onDelete={dialog.mode === 'log' ? handleDelete : undefined}
        />
      )}
    </div>
  );
}
