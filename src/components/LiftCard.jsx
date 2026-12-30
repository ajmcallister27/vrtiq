// One lift card on the board: wait, status, queue lines, and lift details.
// Open lifts show full details. Closed and on-hold lifts stay compact.
// The runs a lift serves stay folded away, because the card is for lift choice
// and the runs only help riders find their way to the next lift.

import React from 'react';
import { AlertTriangle, ArrowDownToLine, Clock3, Gauge, Snowflake, Star } from 'lucide-react';
import { LiftMotionBadge, LiftStatusPill, WaitBadge } from './Badges';
import { LIFT_TYPE_LABELS, formatLiftSchedule, provenanceText, snowBasisText, snowEffectText } from '@/lib/format';
import { humanizeRunValue, runDifficultyBadge, runGroomedLabel } from '@/lib/runs';
import { getQueueSideEntries, pickFasterQueueSide, QUEUE_SIDE_HINT } from '@/lib/queue';
import { sortRuns } from '@/lib/sortLists';

function formatRideMinutes(value) {
  const minutes = Number(value);
  if (!Number.isFinite(minutes) || minutes <= 0) return null;
  const rounded = Math.round(minutes * 10) / 10;
  return `${rounded} min`;
}

export default function LiftCard({ lift, resortName, pinned, onTogglePin, snow }) {
  const state = lift.state || {};
  const open = lift.status === 'open';
  const compact = !open;
  const confidence = Math.round((Number(state.confidence_score) || 0) * 100);
  const queueSides = getQueueSideEntries(lift);
  const fasterSide = queueSides.length >= 2 ? pickFasterQueueSide(lift) : null;
  const runsServed = sortRuns(Array.isArray(lift.runs_served) ? lift.runs_served : []);
  const capacity = Number(lift.report_lift?.capacity || 0);
  const rideTime = lift.ride_time || {};
  const officialRide = formatRideMinutes(rideTime.official_minutes ?? lift.ride_time_minutes);
  const currentRide = formatRideMinutes(rideTime.current_minutes);
  const rideSamples = Number(rideTime.sample_count) || 0;
  const scheduleText = formatLiftSchedule(lift.schedule);

  return (
    <article
      data-testid={`lift-card-${lift.id}`}
      data-resort={lift.resort_id}
      data-compact={compact ? 'true' : undefined}
      className={`card relative flex h-full flex-col ${compact ? 'p-2.5' : 'p-3.5 sm:p-4'}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className={`font-display font-bold leading-tight text-ink ${compact ? 'text-sm' : 'text-base'}`}>{lift.name}</h3>
            <LiftStatusPill status={lift.status} liftId={lift.id} />
            <LiftMotionBadge motion={lift.motion} liftId={lift.id} />
          </div>
          {lift.auto_status && (
            <div data-testid={`auto-status-${lift.id}`} className="mt-1 text-[11px] font-semibold text-modtext">
              Status set from rider reports
            </div>
          )}
          {!compact && (
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
              <span>{LIFT_TYPE_LABELS[lift.lift_type] || 'Lift'}</span>
              {capacity > 0 && <span>· {capacity} seats</span>}
              {scheduleText && <span data-testid={`lift-schedule-${lift.id}`} title="From the resort report">· {scheduleText}</span>}
            </div>
          )}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-2">
          <button
            type="button"
            data-testid={`pin-${lift.id}`}
            aria-label={pinned ? `Unpin ${lift.name}` : `Pin ${lift.name} to see it At a glance`}
            aria-pressed={pinned}
            onClick={() => onTogglePin(lift.id)}
            className={`flex h-9 w-9 items-center justify-center rounded-full border transition ${
              pinned ? 'border-line bg-modfill text-modtext' : 'border-line bg-surface text-muted hover:text-ink'
            }`}
          >
            <Star className={`h-4 w-4 ${pinned ? 'fill-amber-400' : ''}`} />
          </button>
          <WaitBadge minutes={state.displayed_wait_minutes} status={lift.status} liftId={lift.id} />
        </div>
      </div>

      {compact ? (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2 text-[11px] text-muted">
          <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 font-semibold">
            <span>{LIFT_TYPE_LABELS[lift.lift_type] || 'Lift'}</span>
            <span>· {Number(lift.vertical_feet).toLocaleString()} ft</span>
            <span>· {officialRide || `${lift.ride_time_minutes} min`} official</span>
            {currentRide && <span>· {currentRide} current</span>}
            {scheduleText && <span data-testid={`lift-schedule-${lift.id}`} title="From the resort report">· {scheduleText}</span>}
          </span>
          <span data-testid={`provenance-${lift.id}`} className="inline-flex items-center gap-1 font-medium">
            <span className={`h-1.5 w-1.5 rounded-full ${state.data_mode === 'live' ? 'bg-walkontext' : state.data_mode === 'blended' ? 'bg-modtext' : 'bg-skytext'}`} />
            {provenanceText(state)}
          </span>
        </div>
      ) : (
        <>
          {lift.traverse_warning && (
            <div data-testid={`traverse-warning-${lift.id}`} className="mt-3 flex items-start gap-2 rounded-xl border border-line bg-modfill/70 px-3 py-2 text-xs font-medium leading-relaxed text-modtext">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span><span className="font-bold">Flat exit:</span> {lift.traverse_warning}</span>
            </div>
          )}

          {queueSides.length >= 2 && open && (
            <div data-testid={`queue-lines-${lift.id}`} className="mt-3 rounded-xl border border-skyborder bg-skyfill/40 px-3 py-2.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-bold text-ink">Two queue lines</span>
                <span data-testid={`queue-pick-${lift.id}`} className="font-bold text-skytext">
                  {fasterSide ? `Use the ${fasterSide.label.toLowerCase()}` : 'Lines look even'}
                </span>
              </div>
              <div data-testid={`queue-side-hint-${lift.id}`} className="mt-0.5 text-[11px] font-medium text-muted">
                {QUEUE_SIDE_HINT}
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2">
                {queueSides.map((side) => {
                  const faster = fasterSide?.side === side.side;
                  return (
                    <div
                      key={side.side}
                      data-testid={`queue-side-${side.side}-${lift.id}`}
                      className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs ${faster ? 'border-skyborder bg-surface font-bold text-ink' : 'border-line bg-surface/70 text-muted'}`}
                    >
                      <span>{side.label}</span>
                      <span className="tabular-nums text-ink">{side.predicted_wait_minutes} min</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="mt-3 space-y-2.5 border-t border-line pt-3 text-[11px] text-muted">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-canvas px-3 py-2">
              <span data-testid={`arrival-estimate-${lift.id}`} className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
                <ArrowDownToLine className="h-3.5 w-3.5 text-skytext" />
                At the bottom in {open ? `about ${state.predicted_arrival_wait_minutes} min` : '—'}
              </span>
              <span className="text-[11px] font-medium text-muted">{resortName}</span>
            </div>

            {snow && (
              <div data-testid={`snow-effect-${lift.id}`} className="rounded-xl border border-line bg-skyfill/50 px-3 py-2.5">
                <div className="flex items-start gap-2">
                  <Snowflake className="mt-0.5 h-3.5 w-3.5 shrink-0 text-skytext" />
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-ink">{snowEffectText(state.forecast)}</div>
                    <div className="mt-0.5 text-[11px] leading-relaxed text-muted">{snowBasisText(state.forecast)}</div>
                    <div className="mt-0.5 text-[11px] leading-relaxed text-muted">
                      {Number(snow.new_snow_24h_inches || 0)} in new snow · {Number(snow.base_depth_inches || 0)} in base · {snow.surface_condition} · wind {Number(snow.wind_mph || 0)} mph
                    </div>
                  </div>
                </div>
              </div>
            )}

            <div className="grid grid-cols-3 gap-2">
              <span className="inline-flex items-center gap-1">
                <ArrowDownToLine className="h-3 w-3" /> {Number(lift.vertical_feet).toLocaleString()} ft vertical
              </span>
              <span className="inline-flex items-center gap-1">
                <Clock3 className="h-3 w-3" /> {officialRide || `${lift.ride_time_minutes} min`} official
              </span>
              <span className="inline-flex items-center gap-1">
                <Gauge className="h-3 w-3" /> {Number(lift.uphill_capacity_per_hour).toLocaleString()} riders/hr
              </span>
            </div>

            <div data-testid={`ride-time-${lift.id}`} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-xl bg-canvas px-3 py-2 text-[11px]">
              <Clock3 className="h-3 w-3 shrink-0 text-skytext" />
              <span className="font-semibold text-ink">Official {officialRide || '—'}</span>
              <span className="text-muted">·</span>
              <span data-testid={`ride-time-current-${lift.id}`} className="font-semibold text-ink">
                {currentRide
                  ? `Current ${currentRide} from ${rideSamples} app ride${rideSamples === 1 ? '' : 's'}`
                  : 'Current — no app rides yet'}
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2">
              <span data-testid={`provenance-${lift.id}`} className="inline-flex items-center gap-1 font-semibold text-muted">
                <span className={`h-1.5 w-1.5 rounded-full ${state.data_mode === 'live' ? 'bg-walkontext' : state.data_mode === 'blended' ? 'bg-modtext' : 'bg-skytext'}`} />
                {provenanceText(state)}
              </span>
              <span className="font-medium text-muted">Confidence {confidence}%</span>
            </div>
          </div>
        </>
      )}

      <details data-testid={`runs-served-${lift.id}`} className={`${compact ? 'mt-2 pt-1.5' : 'mt-3 pt-2'} border-t border-line text-[11px] text-muted`}>
        <summary className="flex cursor-pointer select-none items-center gap-2 font-semibold text-muted hover:text-ink">
          Runs served
          {runsServed.length > 0 && (
            <span className="rounded-full bg-canvas px-2 py-0.5 text-[10px] font-bold tabular-nums text-muted">{runsServed.length}</span>
          )}
        </summary>
        {runsServed.length > 0 ? (
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {runsServed.map((run) => {
              const badge = runDifficultyBadge(run);
              const groomedLabel = runGroomedLabel(run);
              const runOpen = run.status === 'open';
              return (
                <li
                  key={run.id}
                  data-testid={`lift-run-${lift.id}-${run.id}`}
                  title={`${run.name} · ${runOpen ? 'Open' : humanizeRunValue(run.status)}`}
                  className={`inline-flex max-w-full items-center gap-1.5 rounded-full border px-2 py-1 text-[11px] leading-none ${
                    runOpen ? 'border-skyborder bg-skyfill/40' : 'border-line bg-canvas/60'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full border px-0.5 text-[8px] font-bold leading-none ${badge.className}`}
                  >
                    {badge.symbol}
                  </span>
                  <span className={`break-words font-semibold ${runOpen ? 'text-ink' : 'text-muted'}`}>{run.name}</span>
                  {groomedLabel && <span className="shrink-0 text-[10px] font-medium text-muted">{groomedLabel}</span>}
                  <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${runOpen ? 'bg-walkontext' : 'bg-muted/40'}`} />
                  <span className="sr-only">{runOpen ? 'Open' : 'Closed'}</span>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="mt-2 text-xs text-muted">No runs listed for this lift.</p>
        )}
      </details>
    </article>
  );
}
