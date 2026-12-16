import React from 'react';
import { Award, CloudSnow, DoorOpen, Gauge, MapPin } from 'lucide-react';
import { PASS_TIER_LABELS, waitBadgeClass } from '@/lib/format';

export default function ComparisonBanner({ resorts = [], bestPickResortId }) {
  if (resorts.length < 2) return null;
  return (
    <section className="card mb-4 overflow-hidden p-4 sm:p-5" data-testid="comparison-banner" aria-label="Pre-trip resort comparison">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="font-display text-base font-bold text-ink sm:text-lg">Pre-Trip Resort Comparison</h2>
          <p className="text-xs text-muted sm:text-sm">Compare average wait, open lifts, and fresh snow before you leave home.</p>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full border border-line bg-canvas px-2.5 py-1 text-[11px] font-semibold text-muted">
          <Gauge className="h-3.5 w-3.5" />
          Live board snapshot
        </span>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {resorts.map((resort) => {
          const isBest = resort.id === bestPickResortId;
          const summary = resort.summary;
          return (
            <div
              key={resort.id}
              data-testid={`comparison-${resort.id}`}
              className={`relative rounded-2xl border p-4 transition ${
                isBest ? 'border-skyborder bg-gradient-to-br from-skyfill/70 to-white shadow-sm' : 'border-line bg-white'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">
                    <MapPin className="h-3 w-3" />
                    <span className="truncate">{resort.region || PASS_TIER_LABELS[resort.pass_tier]}</span>
                  </div>
                  <h3 className="mt-1 truncate font-display text-base font-bold text-ink">{resort.name}</h3>
                </div>
                {isBest && (
                  <span
                    data-testid={`best-pick-${resort.id}`}
                    className="inline-flex shrink-0 items-center gap-1 rounded-full bg-ink px-2.5 py-1 text-[11px] font-bold text-white"
                  >
                    <Award className="h-3.5 w-3.5" />
                    Best Pick Right Now
                  </span>
                )}
              </div>

              <div className="mt-4 grid grid-cols-3 gap-2">
                <div className="rounded-xl border border-line bg-white/80 p-2.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-muted">Avg wait</div>
                  <div
                    data-testid={`avg-wait-${resort.id}`}
                    className={`mt-1.5 inline-flex rounded-full px-2.5 py-1 text-sm font-bold tabular-nums ${waitBadgeClass(summary.avg_wait_minutes)}`}
                  >
                    {summary.avg_wait_minutes} min
                  </div>
                </div>
                <div className="rounded-xl border border-line bg-white/80 p-2.5">
                  <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-muted">
                    <DoorOpen className="h-3 w-3" /> Open lifts
                  </div>
                  <div data-testid={`open-lifts-${resort.id}`} className="mt-2 text-sm font-bold tabular-nums text-ink">
                    {summary.open_lifts_count} <span className="font-medium text-muted">/ {summary.total_lifts_count}</span>
                  </div>
                </div>
                <div className="rounded-xl border border-line bg-white/80 p-2.5">
                  <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-muted">
                    <CloudSnow className="h-3 w-3" /> 24h snow
                  </div>
                  <div data-testid={`new-snow-${resort.id}`} className="mt-2 text-sm font-bold tabular-nums text-ink">
                    {Number(summary.new_snow_24h_inches || 0)}<span className="font-medium text-muted"> in</span>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
