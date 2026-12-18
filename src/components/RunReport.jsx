// Open runs scraped from the resort website trail report page.

import React, { useState } from 'react';
import { ExternalLink, Mountain } from 'lucide-react';
import { formatRelativeTime, terrainBadgeClass, terrainSymbol } from '@/lib/format';

const KIND_LABELS = {
  non_designated_trail: 'Non-designated trail',
  terrain_park: 'Terrain park',
  pipe: 'Pipe',
};
const EXTRA_LABELS = {
  jibsOpen: 'Jibs open',
  jumpsOpen: 'Jumps open',
  snowFeaturesOpen: 'Snow features open',
  size: 'Park size',
};
const IGNORED_DETAILS = new Set(['source_difficulty', 'statusIcon', 'difficultyIcon', 'area', 'id', 'laneCount']);

function humanize(value) {
  return String(value || '')
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\b\w/g, (letter) => letter.toUpperCase())
    .trim();
}

function tagValue(value) {
  if (value === true) return 'Yes';
  if (value === false) return 'No';
  if (Array.isArray(value)) return value.map(tagValue).filter(Boolean).join(', ');
  if (value && typeof value === 'object') return null;
  const text = String(value ?? '').trim();
  return text || null;
}

function runTags(run) {
  const tags = [];
  const add = (tag) => {
    if (tag && !tags.includes(tag)) tags.push(tag);
  };
  if (run.kind && run.kind !== 'trail') add(KIND_LABELS[run.kind] || humanize(run.kind));
  if (run.groomed === true) add('Groomed');
  else if (run.groomed === false) add('Not groomed');
  if (run.night_status) add(`Night: ${humanize(run.night_status)}`);
  if (run.snow_making) add(`Snowmaking: ${run.snow_making}`);
  if (run.uphill) add(`Uphill: ${run.uphill}`);
  if (run.run_type) add(run.run_type);
  if (run.length) add(`Length: ${run.length}`);
  for (const feature of Array.isArray(run.features) ? run.features : []) {
    const label = humanize(feature);
    if (label && label.toLowerCase() !== 'groomed') add(label);
  }
  for (const [key, value] of Object.entries(run.details || {})) {
    if (IGNORED_DETAILS.has(key) || /Icon$/.test(key)) continue;
    const text = tagValue(value);
    if (!text) continue;
    add(`${EXTRA_LABELS[key] || humanize(key)}: ${text}`);
  }
  return tags;
}

function difficultyBadge(run) {
  if (['green', 'blue', 'black', 'double_black'].includes(run.difficulty)) {
    return {
      symbol: terrainSymbol(run.difficulty),
      className: terrainBadgeClass(run.difficulty),
      label: run.difficulty_label || humanize(run.difficulty),
    };
  }
  if (run.difficulty === 'terrain_park' || run.difficulty === 'gate') {
    return {
      symbol: '✦',
      className: 'border-line bg-modfill text-modtext',
      label: run.difficulty_label || humanize(run.difficulty),
    };
  }
  return { symbol: '•', className: 'border border-line bg-canvas text-muted', label: run.difficulty_label || 'Unrated' };
}

function statusClass(status) {
  if (status === 'open') return 'bg-walkon text-walkontext';
  if (status === 'closed') return 'bg-surface text-muted ring-1 ring-inset ring-line';
  return 'bg-modfill text-modtext';
}

export default function RunReport({ resort }) {
  const [filter, setFilter] = useState('all');
  const runs = resort?.runs;
  if (!runs) return null;
  const items = Array.isArray(runs.items) ? runs.items : [];
  const configured = Boolean(runs.source_type && runs.source_type !== 'manual');
  if (!configured && items.length === 0) return null;

  const summary = runs.summary || {
    total: items.length,
    open: items.filter((item) => item.status === 'open').length,
    closed: items.filter((item) => item.status === 'closed').length,
    groomed: items.filter((item) => item.groomed === true).length,
  };
  const openCount = items.filter((item) => item.status === 'open').length;
  const closedCount = items.length - openCount;
  const sorted = [...items].sort((a, b) => (a.status === 'open' ? 0 : 1) - (b.status === 'open' ? 0 : 1));
  const visible = sorted.filter((item) => {
    if (filter === 'open') return item.status === 'open';
    if (filter === 'closed') return item.status !== 'open';
    return true;
  });
  const filters = [
    { key: 'all', label: 'All runs', count: items.length },
    { key: 'open', label: 'Open', count: openCount },
    { key: 'closed', label: 'Closed', count: closedCount },
  ];
  const updatedLabel = runs.source_updated_at
    ? `Resort report updated ${formatRelativeTime(runs.source_updated_at)}`
    : runs.synced_at
      ? `Updated ${formatRelativeTime(runs.synced_at)}`
      : '';

  return (
    <section data-testid={`runs-panel-${resort.id}`} className="card mb-3 p-4" aria-label={`${resort.name} runs`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-skyfill text-skytext">
            <Mountain className="h-4 w-4" />
          </span>
          <div>
            <div className="text-sm font-bold text-ink">Runs &amp; trails</div>
            <div data-testid={`runs-summary-${resort.id}`} className="text-[11px] text-muted">
              {summary.open} of {summary.total} runs open
              {runs.area ? ` · ${runs.area}` : ''}
              {updatedLabel ? ` · ${updatedLabel}` : ''}
            </div>
          </div>
        </div>
        {runs.source_url && (
          <a
            href={runs.source_url}
            target="_blank"
            rel="noreferrer"
            data-testid={`runs-source-${resort.id}`}
            className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-muted transition hover:text-ink"
          >
            Resort report
            <ExternalLink className="h-3 w-3" />
          </a>
        )}
      </div>

      {runs.status === 'stale' && items.length > 0 && (
        <p className="mt-2 text-[11px] font-semibold text-modtext">
          The last update did not finish. Showing the saved resort report.
        </p>
      )}

      {items.length === 0 ? (
        <p data-testid={`runs-empty-${resort.id}`} className="mt-3 rounded-xl border border-dashed border-line bg-canvas/60 px-3 py-4 text-sm font-medium text-muted">
          {runs.status === 'error'
            ? 'The resort run report could not be loaded right now.'
            : runs.status === 'pending'
              ? 'Run data is loading from the resort website.'
              : 'No runs are listed for this area right now.'}
        </p>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter runs">
            {filters.map((item) => {
              const active = filter === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  data-testid={`runs-filter-${item.key}-${resort.id}`}
                  aria-pressed={active}
                  onClick={() => setFilter(item.key)}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold transition ${
                    active ? 'bg-ink text-onink' : 'border border-line bg-surface text-muted hover:text-ink'
                  }`}
                >
                  {item.label}
                  <span className="tabular-nums opacity-80">{item.count}</span>
                </button>
              );
            })}
          </div>

          {visible.length === 0 ? (
            <p data-testid={`runs-filter-empty-${resort.id}`} className="mt-3 rounded-xl border border-dashed border-line bg-canvas/60 px-3 py-4 text-sm font-medium text-muted">
              {filter === 'open' ? 'No runs are open right now.' : 'No closed runs right now.'}
            </p>
          ) : (
            <ul data-testid={`runs-list-${resort.id}`} className="mt-3 grid grid-cols-1 gap-2 lg:grid-cols-2">
              {visible.map((run) => {
                const badge = difficultyBadge(run);
                const tags = runTags(run);
                const open = run.status === 'open';
                return (
                  <li
                    key={run.id}
                    data-testid={`run-row-${run.id}`}
                    className={`rounded-xl border px-3 py-2.5 ${open ? 'border-skyborder bg-skyfill/30' : 'border-line bg-canvas/40'}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-start gap-2">
                        <span
                          aria-hidden="true"
                          className={`mt-0.5 inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full border px-1 text-[10px] font-bold leading-none ${badge.className}`}
                        >
                          {badge.symbol}
                        </span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                            <span className="break-words text-sm font-bold text-ink">{run.name}</span>
                            <span className="text-[11px] font-semibold text-muted">{badge.label}</span>
                          </div>
                          {tags.length > 0 && (
                            <div className="mt-1 flex flex-wrap gap-1">
                              {tags.map((tag) => (
                                <span key={tag} className="rounded-full border border-line bg-surface/80 px-2 py-0.5 text-[10px] font-semibold text-muted">
                                  {tag}
                                </span>
                              ))}
                            </div>
                          )}
                          {run.comment && (
                            <p className="mt-1 text-[11px] leading-relaxed text-muted">{run.comment}</p>
                          )}
                        </div>
                      </div>
                      <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${statusClass(run.status)}`}>
                        {humanize(run.status)}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
