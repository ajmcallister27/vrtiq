import React from 'react';
import { AlertTriangle, ArrowDownToLine, Clock3, Gauge, Snowflake, Star, Users } from 'lucide-react';
import { LiftStatusPill, TerrainBadges, WaitBadge } from './Badges';
import { LIFT_TYPE_LABELS, formatRelativeTime } from '@/lib/format';

function provenanceLine(state) {
  if (state.data_mode === 'live') {
    return `Live · Updated ${formatRelativeTime(state.last_live_reading_at || state.updated_at)}`;
  }
  if (state.data_mode === 'blended') {
    return `Blended · Live checkpoint + forecast`;
  }
  return state.provenance_label || 'Forecasted · Snow & historical trends';
}

export default function LiftCard({ lift, resortName, isSnowboard, pinned, onTogglePin }) {
  const state = lift.state || {};
  const open = lift.status === 'open';
  const snowboardHighlight = isSnowboard && lift.snowboard_friendly;

  return (
    <article
      data-testid={`lift-card-${lift.id}`}
      data-resort={lift.resort_id}
      data-snowboard-highlight={snowboardHighlight ? 'true' : 'false'}
      className={`card relative flex h-full flex-col p-4 transition ${
        snowboardHighlight ? 'border-skyborder bg-skyfill/25 ring-1 ring-skyborder/40' : ''
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-display text-base font-bold leading-tight text-ink sm:text-lg">{lift.name}</h3>
            <LiftStatusPill status={lift.status} liftId={lift.id} />
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
            <span className="inline-flex items-center gap-1">
              <Users className="h-3.5 w-3.5" />
              <span data-testid={`runs-count-${lift.id}`}>
                {lift.active_runs_count} of {lift.total_runs_count} runs open
              </span>
            </span>
            <span>{LIFT_TYPE_LABELS[lift.lift_type] || lift.lift_type}</span>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <TerrainBadges terrain={lift.terrain_difficulty} />
            {isSnowboard && lift.snowboard_friendly && (
              <span data-testid={`snowboard-friendly-${lift.id}`} className="inline-flex items-center gap-1 rounded-full bg-skyfill px-2 py-0.5 text-[11px] font-semibold text-skytext ring-1 ring-sky-200">
                <Snowflake className="h-3 w-3" />
                Snowboard friendly
              </span>
            )}
            {isSnowboard && !lift.snowboard_friendly && !lift.traverse_warning && (
              <span className="inline-flex items-center rounded-full bg-canvas px-2 py-0.5 text-[11px] font-medium text-muted ring-1 ring-line">
                Not snowboard friendly
              </span>
            )}
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-2">
          <button
            type="button"
            data-testid={`pin-${lift.id}`}
            aria-label={pinned ? `Unpin ${lift.name}` : `Pin ${lift.name} for threshold alerts`}
            aria-pressed={pinned}
            onClick={() => onTogglePin(lift.id)}
            className={`flex h-8 w-8 items-center justify-center rounded-full border transition ${
              pinned ? 'border-amber-200 bg-amber-50 text-amber-500' : 'border-line bg-white text-slate-400 hover:text-amber-500'
            }`}
          >
            <Star className={`h-4 w-4 ${pinned ? 'fill-amber-400' : ''}`} />
          </button>
          <WaitBadge minutes={state.displayed_wait_minutes} status={lift.status} liftId={lift.id} />
        </div>
      </div>

      {isSnowboard && lift.traverse_warning && (
        <div data-testid={`traverse-warning-${lift.id}`} className="mt-3 flex items-start gap-2 rounded-xl border border-amber-200 bg-modfill/70 px-3 py-2 text-xs font-medium leading-relaxed text-modtext">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span><span className="font-bold">Traverse warning:</span> {lift.traverse_warning}</span>
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-canvas px-3 py-2">
        <span data-testid={`arrival-estimate-${lift.id}`} className="inline-flex items-center gap-1.5 text-sm font-semibold text-ink">
          <ArrowDownToLine className="h-4 w-4 text-skytext" />
          Est. at bottom: {open ? `${state.predicted_arrival_wait_minutes} min` : '—'}
        </span>
        <span className="text-[11px] font-medium text-muted">for {resortName}</span>
      </div>

      <div className="mt-3 grid grid-cols-3 gap-2 text-[11px] text-muted">
        <span className="inline-flex items-center gap-1">
          <ArrowDownToLine className="h-3 w-3" /> {Number(lift.vertical_feet).toLocaleString()} ft vert
        </span>
        <span className="inline-flex items-center gap-1">
          <Clock3 className="h-3 w-3" /> {lift.ride_time_minutes} min ride
        </span>
        <span className="inline-flex items-center gap-1">
          <Gauge className="h-3 w-3" /> {Number(lift.uphill_capacity_per_hour).toLocaleString()}/hr
        </span>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-[11px]">
        <span data-testid={`provenance-${lift.id}`} className="inline-flex items-center gap-1 font-semibold text-muted">
          <span className={`h-1.5 w-1.5 rounded-full ${state.data_mode === 'live' ? 'bg-walkontext' : state.data_mode === 'blended' ? 'bg-modtext' : 'bg-skytext'}`} />
          {provenanceLine(state)}
        </span>
        <span className="font-medium text-muted">{Math.round((state.confidence_score || 0) * 100)}% confidence</span>
      </div>
    </article>
  );
}
