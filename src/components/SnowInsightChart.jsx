// Admin chart of measured average waits by weekday and snow condition.

import React, { useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

function minutesTick(value) {
  const number = Number(value) || 0;
  return `${number}m`;
}

export default function SnowInsightChart({ insight }) {
  const [selected, setSelected] = useState('all');
  const conditions = insight?.conditions || [];
  const days = insight?.days || [];
  const totalSamples = Number(insight?.total_samples || 0);

  const data = useMemo(() => days.map((day) => {
    const row = { day: day.short, fullDay: day.day, isToday: day.is_today, typical: day.typical_wait_minutes };
    for (const condition of conditions) {
      const value = day.scenarios?.[condition.key]?.avg_wait_minutes;
      row[condition.key] = value === null || value === undefined ? null : value;
    }
    return row;
  }), [days, conditions]);

  const activeConditions = selected === 'all' ? conditions : conditions.filter((condition) => condition.key === selected);

  if (totalSamples === 0) {
    return (
      <div data-testid="snow-insight-chart">
        <p data-testid="snow-insight-empty" className="rounded-xl border border-dashed border-line bg-canvas/50 px-3.5 py-4 text-xs font-medium text-muted">
          No rider wait reports yet. This graph fills in with real wait reports from this mountain, grouped by day of week and snow condition. No estimates are added.
        </p>
      </div>
    );
  }

  return (
    <div data-testid="snow-insight-chart">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Snow conditions shown">
        <button
          type="button"
          data-testid="chart-filter-all"
          aria-pressed={selected === 'all'}
          onClick={() => setSelected('all')}
          className={`rounded-full px-3 py-2 text-xs font-semibold transition ${
            selected === 'all' ? 'bg-ink text-onink' : 'border border-line bg-surface text-muted hover:text-ink'
          }`}
        >
          All conditions
        </button>
        {conditions.map((condition) => (
          <button
            key={condition.key}
            type="button"
            data-testid={`chart-filter-${condition.key}`}
            aria-pressed={selected === condition.key}
            onClick={() => setSelected(condition.key)}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-xs font-semibold transition ${
              selected === condition.key ? 'bg-ink text-onink' : 'border border-line bg-surface text-muted hover:text-ink'
            }`}
          >
            <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: condition.color }} />
            {condition.short_label}
          </button>
        ))}
      </div>

      <div className="mt-4 overflow-x-auto pb-1">
        <div className="min-w-[560px]">
          <ResponsiveContainer width="100%" height={320}>
            <BarChart
              data={data}
              margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
              barGap={2}
              barCategoryGap={selected === 'all' ? '18%' : '35%'}
            >
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
              <XAxis
                dataKey="day"
                tickLine={false}
                axisLine={{ stroke: '#E2E8F0' }}
                tick={{ fill: '#64748B', fontSize: 12, fontWeight: 600 }}
              />
              <YAxis
                tickLine={false}
                axisLine={false}
                width={46}
                tickFormatter={minutesTick}
                tick={{ fill: '#64748B', fontSize: 11 }}
              />
              <Tooltip
                formatter={(value, name) => [
                  value === null || value === undefined ? 'No wait reports yet' : `${Number(value)} min average wait`,
                  name,
                ]}
                labelFormatter={(label, payload) => {
                  const row = payload?.[0]?.payload;
                  return row?.fullDay ? `${row.fullDay}${row.isToday ? ' (today)' : ''}` : label;
                }}
                cursor={{ fill: 'rgba(15, 23, 42, 0.04)' }}
                contentStyle={{ borderRadius: 12, borderColor: '#E2E8F0', fontSize: 12 }}
              />
              {selected === 'all' && <Legend wrapperStyle={{ fontSize: 12, paddingTop: 8 }} iconType="circle" />}
              {activeConditions.map((condition) => (
                <Bar
                  key={condition.key}
                  dataKey={condition.key}
                  name={condition.short_label}
                  fill={condition.color}
                  radius={[6, 6, 0, 0]}
                  maxBarSize={selected === 'all' ? 16 : 46}
                  isAnimationActive={false}
                />
              ))}
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      <p className="mt-3 text-xs leading-relaxed text-muted">
        Average waits in minutes from real rider wait reports. Bars only appear where reports exist for that day and snow condition.
      </p>
    </div>
  );
}
