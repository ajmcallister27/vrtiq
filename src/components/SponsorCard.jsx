import React, { useEffect, useRef } from 'react';
import { ArrowUpRight, Handshake } from 'lucide-react';
import { api } from '@/api/client';
import { SPONSOR_CATEGORY_LABELS } from '@/lib/format';

export default function SponsorCard({ sponsor, averageWait }) {
  const trackedId = useRef(null);

  useEffect(() => {
    if (!sponsor?.id || trackedId.current === sponsor.id) return;
    trackedId.current = sponsor.id;
    api.sponsors.impression(sponsor.id).catch(() => {});
  }, [sponsor?.id]);

  if (!sponsor) return null;

  const handleClick = () => {
    api.sponsors.click(sponsor.id).catch(() => {});
  };

  return (
    <aside className="card mb-3 overflow-hidden border-sky-200 bg-gradient-to-br from-skyfill/70 via-white to-white p-4" data-testid="sponsor-card" aria-label="Local Mountain Partner">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-skytext ring-1 ring-sky-200">
              <Handshake className="h-3 w-3" />
              Local Mountain Partner
            </span>
            <span className="rounded-full bg-white/80 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted ring-1 ring-line">
              {SPONSOR_CATEGORY_LABELS[sponsor.category] || sponsor.category}
            </span>
          </div>
          <div className="mt-2.5 flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <h3 className="font-display text-base font-bold text-ink">{sponsor.business_name}</h3>
            <span className="text-sm font-semibold text-skytext">{sponsor.headline}</span>
          </div>
          {sponsor.offer_details && <p className="mt-1 text-sm leading-relaxed text-muted">{sponsor.offer_details}</p>}
          <p className="mt-2 text-[11px] text-muted">
            Shown because {averageWait} min average wait is over the {sponsor.trigger_min_wait_minutes} min trigger during {sponsor.active_start_hour}:00–{sponsor.active_end_hour}:59 local time.
          </p>
        </div>
        <a
          href={sponsor.cta_url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={handleClick}
          data-testid="sponsor-cta"
          className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-ink px-4 py-2 text-sm font-semibold text-white transition hover:bg-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-skyborder"
        >
          {sponsor.cta_text || 'Learn more'}
          <ArrowUpRight className="h-4 w-4" />
        </a>
      </div>
    </aside>
  );
}
