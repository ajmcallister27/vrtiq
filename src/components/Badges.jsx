// Small status, motion, terrain, and wait badges shared across lift cards.

import React from 'react';
import { ArrowUp, Pause } from 'lucide-react';
import { STATUS_LABELS, statusPillClass, waitBadgeClass, waitTone } from '@/lib/format';

export function WaitBadge({ minutes, status, liftId, size = 'md', label }) {
  const unavailable = status === 'closed' || status === 'wind_hold';
  const hold = status === 'hold';
  const tone = waitTone(minutes);
  const classes = unavailable
    ? 'bg-peakfill text-peaktext'
    : hold
      ? 'bg-modfill text-modtext'
      : waitBadgeClass(minutes);
  const text = label || (unavailable ? STATUS_LABELS[status] || 'Closed' : hold ? 'Hold' : `${minutes} min`);
  const sizing = size === 'lg' ? 'px-4 py-2 text-lg' : size === 'xl' ? 'px-6 py-3 text-3xl sm:text-4xl' : 'px-3 py-1.5 text-sm';
  return (
    <span
      data-testid={liftId ? `wait-badge-${liftId}` : undefined}
      data-wait-tone={unavailable || hold ? 'status' : tone}
      className={`inline-flex min-w-[68px] items-center justify-center rounded-full font-bold tabular-nums ${classes} ${sizing}`}
    >
      {text}
    </span>
  );
}

export function LiftStatusPill({ status, liftId }) {
  return (
    <span
      data-testid={liftId ? `lift-status-${liftId}` : undefined}
      className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold ${statusPillClass(status)}`}
    >
      {STATUS_LABELS[status] || status}
    </span>
  );
}

/** Shows whether rider phones report the chair moving or stopped. */
export function LiftMotionBadge({ motion, liftId }) {
  const state = motion?.state;
  if (state !== 'moving' && state !== 'stopped') return null;
  const moving = state === 'moving';
  return (
    <span
      data-testid={liftId ? `lift-motion-${liftId}` : undefined}
      title={motion?.source === 'barometer' ? 'From rider phone barometer' : 'From rider phone elevation'}
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
        moving ? 'bg-walkon text-walkontext' : 'bg-peakfill text-peaktext'
      }`}
    >
      {moving ? <ArrowUp className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
      {moving ? 'Moving' : 'Stopped'}
    </span>
  );
}

export function TerrainBadges({ terrain = [] }) {
  return (
    <span className="inline-flex items-center gap-1">
      {terrain.map((item) => {
        const classes = item === 'green'
          ? 'bg-walkon text-walkontext'
          : item === 'blue'
            ? 'bg-skyfill text-skytext'
            : item === 'terrain_park'
              ? 'border border-skyborder bg-modfill text-modtext'
              : 'bg-ink text-onink';
        const symbol = item === 'green' ? '●' : item === 'blue' ? '■' : item === 'double_black' ? '◆◆' : item === 'terrain_park' ? '✦' : '◆';
        return (
          <span key={item} className={`inline-flex h-5 min-w-5 items-center justify-center rounded-md px-1 text-[10px] font-bold leading-none ${classes}`} title={item.replace('_', ' ')}>
            {symbol}
          </span>
        );
      })}
    </span>
  );
}
