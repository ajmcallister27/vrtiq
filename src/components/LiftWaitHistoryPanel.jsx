// Admin panel: historical wait time for one lift with date range, time range, and graph.

import React, { useEffect, useMemo, useState } from 'react';
import { BarChart3, Loader2 } from 'lucide-react';
import { api } from '@/api/client';
import { sortLifts } from '@/lib/sortLists';
import { formatWaitMinutes } from '@/lib/format';
import LiftWaitHistoryChart from '@/components/LiftWaitHistoryChart';

function dateInTimeZone(timeZone, date = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timeZone || 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
    return `${map.year}-${map.month}-${map.day}`;
  } catch {
    return new Date(date).toISOString().slice(0, 10);
  }
}

function addDays(dateString, days) {
  const date = new Date(`${dateString}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function HistoryStat({ label, value, hint, testId }) {
  return (
    <div data-testid={testId} className="rounded-xl border border-line bg-canvas/60 px-3 py-2.5">
      <div className="text-[10px] font-bold uppercase tracking-wide text-muted">{label}</div>
      <div className="mt-0.5 text-lg font-bold tabular-nums text-ink">{value}</div>
      {hint && <div className="mt-0.5 text-[10px] font-medium leading-snug text-muted">{hint}</div>}
    </div>
  );
}

const PRESETS = [
  { key: 'today', label: 'Today', days: 1 },
  { key: '7d', label: 'Last 7 days', days: 7 },
  { key: '30d', label: 'Last 30 days', days: 30 },
];

export default function LiftWaitHistoryPanel({ resort, lifts = [] }) {
  const timezone = resort?.timezone || 'America/Los_Angeles';
  const orderedLifts = useMemo(() => sortLifts(lifts), [lifts]);
  const today = useMemo(() => dateInTimeZone(timezone), [timezone]);
  const [liftId, setLiftId] = useState(() => orderedLifts[0]?.id || '');
  const [from, setFrom] = useState(() => addDays(today, -6));
  const [to, setTo] = useState(today);
  const [startTime, setStartTime] = useState('00:00');
  const [endTime, setEndTime] = useState('23:59');
  const [history, setHistory] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (orderedLifts.length === 0) {
      if (liftId) setLiftId('');
      return;
    }
    if (!orderedLifts.some((lift) => lift.id === liftId)) setLiftId(orderedLifts[0].id);
  }, [orderedLifts, liftId]);

  const rangeError = useMemo(() => {
    if (!from || !to) return 'Pick a start and end date.';
    if (from > to) return 'The start date must be on or before the end date.';
    if (!startTime || !endTime) return 'Pick a start and end time.';
    if (endTime < startTime) return 'The end time must be at or after the start time.';
    return null;
  }, [from, to, startTime, endTime]);

  useEffect(() => {
    if (!liftId || rangeError) {
      setHistory(null);
      setError(null);
      setLoading(false);
      return undefined;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    api.admin.waitHistory(liftId, { from, to, start_time: startTime, end_time: endTime })
      .then((data) => { if (!cancelled) setHistory(data); })
      .catch((loadError) => {
        if (cancelled) return;
        setHistory(null);
        setError(loadError?.message || 'Could not load the wait history.');
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [liftId, from, to, startTime, endTime, rangeError]);

  const applyPreset = (days) => {
    const nowDate = dateInTimeZone(timezone);
    setFrom(addDays(nowDate, -(days - 1)));
    setTo(nowDate);
  };

  const summary = history?.summary || {};
  const hasSummary = Boolean(history && !rangeError && !error);
  const errorText = rangeError || error;

  return (
    <section className="card p-4 sm:p-5" data-testid="admin-wait-history" aria-label="Historical wait times by lift">
      <div className="mb-3 flex items-start gap-2.5">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-ink text-onink"><BarChart3 className="h-4 w-4" /></span>
        <div>
          <h2 className="font-display text-base font-bold text-ink">Historical wait times by lift</h2>
          <p className="mt-0.5 max-w-3xl text-xs leading-relaxed text-muted">
            Pick a lift, a date range, and a time of day. The graph shows measured waits from riders, hourly averages, and forecasts from the app. Times are local to the mountain.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
        <label className="text-xs font-bold text-ink lg:col-span-1">
          Lift
          <select
            data-testid="admin-history-lift"
            value={liftId}
            onChange={(event) => setLiftId(event.target.value)}
            className="field mt-1"
          >
            {orderedLifts.length === 0 && <option value="">No lifts</option>}
            {orderedLifts.map((lift) => (
              <option key={lift.id} value={lift.id}>{lift.name}</option>
            ))}
          </select>
        </label>
        <label className="text-xs font-bold text-ink">
          From date
          <input
            type="date"
            data-testid="admin-history-from"
            value={from}
            onChange={(event) => setFrom(event.target.value)}
            className="field mt-1"
          />
        </label>
        <label className="text-xs font-bold text-ink">
          To date
          <input
            type="date"
            data-testid="admin-history-to"
            value={to}
            onChange={(event) => setTo(event.target.value)}
            className="field mt-1"
          />
        </label>
        <label className="text-xs font-bold text-ink">
          From time
          <input
            type="time"
            data-testid="admin-history-start"
            value={startTime}
            onChange={(event) => setStartTime(event.target.value)}
            className="field mt-1"
          />
        </label>
        <label className="text-xs font-bold text-ink">
          To time
          <input
            type="time"
            data-testid="admin-history-end"
            value={endTime}
            onChange={(event) => setEndTime(event.target.value)}
            className="field mt-1"
          />
        </label>
      </div>

      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] font-bold uppercase tracking-wide text-muted">Quick range</span>
        {PRESETS.map((preset) => (
          <button
            key={preset.key}
            type="button"
            data-testid={`admin-history-range-${preset.key}`}
            onClick={() => applyPreset(preset.days)}
            className="rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-muted transition hover:text-ink"
          >
            {preset.label}
          </button>
        ))}
        <button
          type="button"
          data-testid="admin-history-full-day"
          onClick={() => { setStartTime('00:00'); setEndTime('23:59'); }}
          className="rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-muted transition hover:text-ink"
        >
          Full day
        </button>
      </div>

      {errorText && (
        <p role="alert" data-testid="admin-wait-history-error" className="mt-3 rounded-xl border border-line bg-peakfill px-3 py-2 text-xs font-semibold text-peaktext">
          {errorText}
        </p>
      )}

      {loading && (
        <div data-testid="admin-wait-history-loading" className="mt-4 flex items-center gap-2 rounded-xl border border-dashed border-line bg-canvas/50 px-3.5 py-4 text-xs font-medium text-muted">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading wait history…
        </div>
      )}

      {hasSummary && (
        <div className={loading ? 'opacity-60 transition' : ''}>
          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-5" data-testid="admin-history-summary">
            <HistoryStat
              label="Measured waits"
              value={Number(summary.observations || 0).toLocaleString()}
              hint={`${Number(summary.predictions || 0).toLocaleString()} forecast${Number(summary.predictions) === 1 ? '' : 's'}`}
              testId="admin-history-observations"
            />
            <HistoryStat
              label="Average wait"
              value={summary.avg_wait_minutes === null || summary.avg_wait_minutes === undefined ? '—' : formatWaitMinutes(summary.avg_wait_minutes)}
              hint="Measured at the lift"
              testId="admin-history-avg-wait"
            />
            <HistoryStat
              label="Peak wait"
              value={summary.max_wait_minutes === null || summary.max_wait_minutes === undefined ? '—' : formatWaitMinutes(summary.max_wait_minutes)}
              hint={summary.min_wait_minutes !== null && summary.min_wait_minutes !== undefined ? `Low ${formatWaitMinutes(summary.min_wait_minutes)}` : 'No measured waits'}
              testId="admin-history-max-wait"
            />
            <HistoryStat
              label="Average error"
              value={summary.avg_abs_error_minutes === null || summary.avg_abs_error_minutes === undefined ? '—' : formatWaitMinutes(summary.avg_abs_error_minutes)}
              hint={summary.within_3_min_pct !== null && summary.within_3_min_pct !== undefined ? `${summary.within_3_min_pct}% within 3 min` : 'No checks yet'}
              testId="admin-history-avg-error"
            />
            <HistoryStat
              label="Flagged outliers"
              value={Number(summary.outliers || 0).toLocaleString()}
              hint="Large or unusual waits"
              testId="admin-history-outliers"
            />
          </div>

          <div className="mt-4 flex flex-wrap items-baseline justify-between gap-2 border-t border-line pt-3">
            <h3 className="font-display text-sm font-bold text-ink sm:text-base">{history.lift?.name} wait history</h3>
            <span data-testid="admin-history-range-label" className="text-[11px] font-medium text-muted">
              {history.range?.from_date} to {history.range?.to_date} · {history.range?.start_time}–{history.range?.end_time} local · {history.lift?.resort_name}
            </span>
          </div>

          <div className="mt-3">
            <LiftWaitHistoryChart history={history} />
          </div>
        </div>
      )}
    </section>
  );
}
