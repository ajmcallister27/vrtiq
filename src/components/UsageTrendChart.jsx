// Admin chart of app-use counts over recent days.

import React from 'react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatShortDate } from '@/lib/format';

export default function UsageTrendChart({ days = [] }) {
  const data = days.map((day) => ({
    label: day.label,
    date: day.date,
    users: day.users,
    predictions: day.predictions,
  }));

  return (
    <div data-testid="admin-usage-chart">
      <div className="mb-2 text-[11px] font-bold uppercase tracking-[0.14em] text-muted">App users and predictions, last 7 days</div>
      <div className="overflow-x-auto pb-1">
        <div className="min-w-[420px]">
          <ResponsiveContainer width="100%" height={210}>
            <BarChart data={data} margin={{ top: 6, right: 8, left: 0, bottom: 0 }} barGap={2} barCategoryGap="22%">
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
              <XAxis
                dataKey="label"
                tickLine={false}
                axisLine={{ stroke: '#E2E8F0' }}
                tick={{ fill: '#64748B', fontSize: 12, fontWeight: 600 }}
              />
              <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={34} tick={{ fill: '#64748B', fontSize: 11 }} />
              <Tooltip
                formatter={(value, name) => [Number(value).toLocaleString(), name]}
                labelFormatter={(label, payload) => {
                  const row = payload?.[0]?.payload;
                  return row?.date ? formatShortDate(row.date) : label;
                }}
                cursor={{ fill: 'rgba(15, 23, 42, 0.04)' }}
                contentStyle={{ borderRadius: 12, borderColor: '#E2E8F0', fontSize: 12 }}
              />
              <Legend wrapperStyle={{ fontSize: 12, paddingTop: 6 }} iconType="circle" />
              <Bar dataKey="users" name="App users" fill="#0EA5E9" radius={[6, 6, 0, 0]} maxBarSize={18} isAnimationActive={false} />
              <Bar dataKey="predictions" name="Predictions" fill="#0F172A" radius={[6, 6, 0, 0]} maxBarSize={18} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}
