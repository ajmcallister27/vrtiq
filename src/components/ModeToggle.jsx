import React from 'react';
import { useMode } from '@/lib/ModeContext';

export default function ModeToggle({ className = '' }) {
  const { mode, setMode } = useMode();
  const pill = (value, label) => {
    const active = mode === value;
    return (
      <button
        key={value}
        type="button"
        data-testid={`mode-${value}`}
        aria-pressed={active}
        onClick={() => setMode(value)}
        className={`rounded-full px-3.5 py-1.5 text-xs sm:text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-skyborder ${
          active ? 'bg-ink text-white shadow-sm' : 'text-muted hover:text-ink'
        }`}
      >
        {label}
      </button>
    );
  };

  return (
    <div className={className} data-testid="mode-toggle">
      <div className="inline-flex items-center gap-1 rounded-full border border-line bg-white p-1" role="group" aria-label="Riding mode">
        <span className="hidden sm:inline px-2 text-[10px] font-bold uppercase tracking-[0.18em] text-muted">Mode</span>
        {pill('ski', 'Ski')}
        {pill('snowboard', 'Snowboard')}
      </div>
    </div>
  );
}
