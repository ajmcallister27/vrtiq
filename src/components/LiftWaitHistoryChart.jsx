// Admin detailed graph of measured and forecast waits for one lift over a chosen range.

import React, { useMemo } from 'react';
import {
  CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { formatWaitMinutes } from '@/lib/format';

function resolveTimezone(history) {
  return history?.lift?.timezone || history?.range?.timezone || 'America/Los_Angeles';
}

function formatTick(value, timezone, multiDay) {
  const date = new Date(Number(value));
  if (Number.isNaN(date.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('en-US', multiDay
      ? { timeZone: timezone, month: 'short', day: 'numeric', hour: 'numeric' }
      : { timeZone: timezone, hour: 'numeric', minute: '2-digit' }).format(date);
  } catch {
    return multiDay
      ? date.toLocaleDateString([], { month: 'short', day: 'numeric' })
      : date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }
}

function formatFullTime(value, timezone) {
  const date = new Date(Number(value));
  if (Number.isNaN(date.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(date);
  } catch {
    return date.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  }
}

function HistoryTooltip({ active, payload, timezone }) {
  if (!active || !payload?.length) return null;
  const row = payload[0]?.payload;
  if (!row) return null;
  const lines = [];
  if (row.actual !== null && row.actual !== undefined) {
    lines.push({ label: 'Measured wait', value: formatWaitMinutes(row.actual), color: '#0EA5E9' });
  }
  if (row.hourlyActual !== null && row.hourlyActual !== undefined) {
    lines.push({ label: 'Hourly average', value: formatWaitMinutes(row.hourlyActual), color: '#0F172A' });
  }
  if (row.predicted !== null && row.predicted !== undefined) {
    lines.push({ label: 'Predicted wait', value: formatWaitMinutes(row.predicted), color: '#F59E0B' });
  }
  if (row.error !== null && row.error !== undefined) {
    lines.push({
      label: 'Predicted minus measured',
      value: `${row.error > 0 ? '+' : ''}${formatWaitMinutes(row.error)}`,
      color: '#64748B',
    });
  }
  return (
    <div className="rounded-xl border border-line bg-surface px-3 py-2 text-xs shadow-card">
      <div className="font-bold text-ink">{formatFullTime(row.t, timezone)}</div>
      {lines.map((line) => (
        <div key={line.label} className="mt-1 flex items-center justify-between gap-4">
          <span className="inline-flex items-center gap-1.5 text-muted">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: line.color }} />
            {line.label}
          </span>
          <span className="font-bold tabular-nums text-ink">{line.value}</span>
        </div>
      ))}
      {row.sourceLabel && (
        <div className="mt-1 text-[10px] font-medium text-muted">
          {row.outlier ? `${row.sourceLabel} · flagged outlier` : row.sourceLabel}
        </div>
      )}
    </div>
  );
}

export default function LiftWaitHistoryChart({ history }) {
  const timezone = resolveTimezone(history);
  const range = history?.range || {};
  const multiDay = range.from_date !== range.to_date;
  const fromMs = Date.parse(range.from_utc || '');
  const toMs = Date.parse(range.to_utc || '');
  const hasDomain = Number.isFinite(fromMs) && Number.isFinite(toMs) && toMs > fromMs;

  const observations = Array.isArray(history?.observations) ? history.observations : [];
  const predictions = Array.isArray(history?.predictions) ? history.predictions : [];
  const hourly = Array.isArray(history?.hourly) ? history.hourly : [];
  const hasMeasured = observations.length > 0;
  const hasPredicted = predictions.length > 0;
  const hasHourly = hourly.some((item) => item.avg_wait_minutes !== null && item.avg_wait_minutes !== undefined);

  const data = useMemo(() => {
    const byTime = new Map();
    const rowAt = (time) => {
      let row = byTime.get(time);
      if (!row) {
        row = { t: time };
        byTime.set(time, row);
      }
      return row;
    };
    for (const point of hourly) {
      const time = Date.parse(point.hour_start_utc);
      if (!Number.isFinite(time)) continue;
      if (point.avg_wait_minutes === null || point.avg_wait_minutes === undefined) continue;
      rowAt(time).hourlyActual = Number(point.avg_wait_minutes);
    }
    for (const point of predictions) {
      const time = Date.parse(point.predicted_at_utc);
      if (!Number.isFinite(time)) continue;
      rowAt(time).predicted = Number(point.wait_minutes);
    }
    for (const point of observations) {
      const time = Date.parse(point.observed_at_utc);
      if (!Number.isFinite(time)) continue;
      const row = rowAt(time);
      row.actual = Number(point.wait_minutes);
      if (point.error_minutes !== null && point.error_minutes !== undefined) row.error = Number(point.error_minutes);
      if (point.source_label) row.sourceLabel = point.source_label;
      if (point.outlier) row.outlier = true;
    }
    return [...byTime.values()].sort((a, b) => a.t - b.t);
  }, [observations, predictions, hourly]);

  if (!hasMeasured && !hasPredicted) {
    return (
      <div data-testid="admin-wait-history-chart">
        <p data-testid="admin-wait-history-empty" className="rounded-xl border border-dashed border-line bg-canvas/50 px-3.5 py-4 text-xs font-medium text-muted">
          No measured waits or forecasts for this lift in this date and time range.
        </p>
      </div>
    );
  }

  return (
    <div data-testid="admin-wait-history-chart">
      <div className="overflow-x-auto pb-1">
        <div className="min-w-[640px]">
          <ResponsiveContainer width="100%" height={340}>
            <ComposedChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
              <XAxis
                dataKey="t"
                type="number"
                scale="time"
                domain={hasDomain ? [fromMs, toMs] : ['dataMin', 'dataMax']}
                allowDataOverflow
                tickFormatter={(value) => formatTick(value, timezone, multiDay)}
                tickLine={false}
                axisLine={{ stroke: '#E2E8F0' }}
                tick={{ fill: '#64748B', fontSize: 11, fontWeight: 600 }}
                minTickGap={44}
              />
              <YAxis
                allowDecimals={false}
                tickLine={false}
                axisLine={false}
                width={44}
                tickFormatter={(value) => `${Math.round(Number(value))}m`}
                tick={{ fill: '#64748B', fontSize: 11 }}
              />
              <Tooltip content={<HistoryTooltip timezone={timezone} />} />
              <Legend wrapperStyle={{ fontSize: 12, paddingTop: 8 }} iconType="circle" />
              {hasHourly && (
                <Line
                  type="monotone"
                  dataKey="hourlyActual"
                  name="Hourly average"
                  stroke="#0F172A"
                  strokeWidth={2.5}
                  dot={false}
                  connectNulls
                  isAnimationActive={false}
                />
              )}
              {hasMeasured && (
                <Line
                  type="monotone"
                  dataKey="actual"
                  name="Measured wait"
                  stroke="#0EA5E9"
                  strokeWidth={1.5}
                  dot={{ r: 3, fill: '#0EA5E9', strokeWidth: 0 }}
                  activeDot={{ r: 5 }}
                  connectNulls
                  isAnimationActive={false}
                />
              )}
              {hasPredicted && (
                <Line
                  type="monotone"
                  dataKey="predicted"
                  name="Predicted wait"
                  stroke="#F59E0B"
                  strokeWidth={2}
                  strokeDasharray="5 4"
                  dot={false}
                  connectNulls
                  isAnimationActive={false}
                />
              )}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>
      {!hasMeasured && hasPredicted && (
        <p data-testid="admin-wait-history-no-measured" className="mt-2 text-xs font-medium text-muted">
          No measured waits in this date and time range yet. The dashed line shows forecasts.
        </p>
      )}
      <p className="mt-2 text-[11px] leading-relaxed text-muted">
        Times are local to the mountain ({timezone}). The graph shows measured waits from riders, hourly averages, and forecasts from the app.
        {history?.sampled ? ' This range has many points, so the graph shows a sample.' : ''}
      </p>
    </div>
  );
}
