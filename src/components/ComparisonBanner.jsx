// Side-by-side summary banner for the selected resorts on Lift times.

import React from 'react';
import { Award, CloudSnow, DoorOpen, Gauge, MapPin } from 'lucide-react';
import { waitBadgeClass } from '@/lib/format';

export default function ComparisonBanner({ resorts = [], bestPickResortId }) {
  if (resorts.length < 2) return null;
  return (
    <section className="card mb-4 overflow-hidden p-4 sm:p-5" data-testid="comparison-banner" aria-label="Compare mountains">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="font-display text-base font-bold text-ink sm:text-lg">Compare mountains</h2>
          <p className="text-xs text-muted sm:text-sm">Average wait, open lifts, and new snow side by side.</p>
        </div>
        <span className="inline-flex items-center gap-1 rounded-full border border-line bg-canvas px-2.5 py-1 text-[11px] font-semibold text-muted">
          <Gauge className="h-3.5 w-3.5" />
          Updated now
        </span>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {resorts.map((resort) => {
          const isBest = resort.id === bestPickResortId;
          const summary = resort.summary;
          const hasAverage = Number(summary.open_lifts_count || 0) > 0 && summary.avg_wait_minutes !== null && summary.avg_wait_minutes !== undefined;
          return (
            <div
              key={resort.id}
              data-testid={`comparison-${resort.id}`}
              className={`relative rounded-2xl border p-4 transition ${
                isBest ? 'border-skyborder bg-gradient-to-br from-skyfill/70 to-surface shadow-sm' : 'border-line bg-surface'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted">
                    <MapPin className="h-3 w-3 shrink-0" />
                    <span className="truncate">{resort.region || 'Mountain'}</span>
                  </div>
                  <h3 className="mt-1 font-display text-base font-bold leading-snug text-ink">{resort.name}</h3>
                </div>
                {isBest && (
                  <span
                    data-testid={`best-pick-${resort.id}`}
                    className="inline-flex shrink-0 items-center gap-1 rounded-full bg-ink px-2.5 py-1 text-[11px] font-bold text-onink"
                  >
                    <Award className="h-3.5 w-3.5" />
                    Best pick now
                  </span>
                )}
              </div>

              <div className="mt-4 grid grid-cols-3 gap-2">
                <div className="rounded-xl border border-line bg-surface/80 p-2.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-muted">Avg wait</div>
                  <div className="mt-1.5 flex min-h-[28px] items-center">
                    {hasAverage ? (
                      <span
                        data-testid={`avg-wait-${resort.id}`}
                        className={`inline-flex rounded-full px-2.5 py-1 text-sm font-bold tabular-nums ${waitBadgeClass(summary.avg_wait_minutes)}`}
                      >
                        {summary.avg_wait_minutes} min
                      </span>
                    ) : (
                      <span data-testid={`avg-wait-${resort.id}`} className="text-[11px] font-semibold leading-snug text-muted sm:text-xs">
                        No open lifts
                      </span>
                    )}
                  </div>
                </div>
                <div className="rounded-xl border border-line bg-surface/80 p-2.5">
                  <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-muted">
                    <DoorOpen className="h-3 w-3" /> Open lifts
                  </div>
                  <div className="mt-1.5 flex min-h-[28px] items-center">
                    <div data-testid={`open-lifts-${resort.id}`} className="text-sm font-bold tabular-nums text-ink">
                      {summary.open_lifts_count} <span className="font-medium text-muted">/ {summary.total_lifts_count}</span>
                    </div>
                  </div>
                </div>
                <div className="rounded-xl border border-line bg-surface/80 p-2.5">
                  <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-muted">
                    <CloudSnow className="h-3 w-3" /> New snow
                  </div>
                  <div className="mt-1.5 flex min-h-[28px] items-center">
                    <div data-testid={`new-snow-${resort.id}`} className="text-sm font-bold tabular-nums text-ink">
                      {Number(summary.new_snow_24h_inches || 0)}<span className="font-medium text-muted"> in</span>
                    </div>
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
