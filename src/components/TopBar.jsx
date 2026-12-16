import React from 'react';
import { NavLink } from 'react-router-dom';
import { Mountain, Glasses } from 'lucide-react';
import Brand from './Brand';
import ModeToggle from './ModeToggle';

const NAV = [
  { to: '/', label: 'Lift times', icon: Mountain, end: true },
  { to: '/glance', label: 'Glance', icon: Glasses },
];

function navClass({ isActive }, mobile = false) {
  if (mobile) {
    return `inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-2 text-xs font-semibold transition-colors ${
      isActive ? 'bg-skyfill text-skytext' : 'text-muted hover:text-ink'
    }`;
  }
  return `inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-sm font-medium transition-colors ${
    isActive ? 'bg-skyfill text-skytext' : 'text-muted hover:bg-canvas hover:text-ink'
  }`;
}

export default function TopBar() {
  return (
    <header className="sticky top-0 z-40 border-b border-line bg-white/95 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-2.5 lg:px-6">
        <Brand compact />
        <nav className="hidden items-center gap-1 sm:flex" aria-label="Primary navigation">
          {NAV.map(({ to, label, icon: Icon, end }) => (
            <NavLink key={to} to={to} end={end} className={(state) => navClass(state)}>
              <Icon className="h-4 w-4" />
              {label}
            </NavLink>
          ))}
        </nav>
        <ModeToggle />
      </div>
      <nav className="flex items-center gap-1 px-4 pb-2 sm:hidden" aria-label="Mobile navigation">
        {NAV.map(({ to, label, icon: Icon, end }) => (
          <NavLink key={to} to={to} end={end} className={(state) => navClass(state, true)}>
            <Icon className="h-3.5 w-3.5" />
            {label}
          </NavLink>
        ))}
      </nav>
    </header>
  );
}
