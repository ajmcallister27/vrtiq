// Sticky app header with navigation, install shortcut, and theme switch.

import React from 'react';
import { NavLink } from 'react-router-dom';
import { Activity, History, Mountain, Moon, Sun } from 'lucide-react';
import Brand from './Brand';
import InstallPrompt from './InstallPrompt';
import { useTheme } from '@/lib/ThemeContext';

const NAV = [
  { to: '/', label: 'At a glance', icon: Activity, end: true },
  { to: '/lifts', label: 'Lift times', icon: Mountain },
  { to: '/rides', label: 'My rides', icon: History },
];

function navClass({ isActive }, mobile = false) {
  if (mobile) {
    return `inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full px-4 py-2.5 text-sm font-semibold transition-colors ${
      isActive ? 'bg-skyfill text-skytext' : 'text-muted hover:text-ink'
    }`;
  }
  return `inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-3.5 py-2.5 text-sm font-medium transition-colors ${
    isActive ? 'bg-skyfill text-skytext' : 'text-muted hover:bg-canvas hover:text-ink'
  }`;
}

export default function TopBar() {
  const { isDark, toggleTheme } = useTheme();
  return (
    <header className="safe-top sticky top-0 z-40 border-b border-line bg-surface">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-4 py-2.5 lg:px-6">
        <Brand compact />
        <nav className="hidden items-center gap-1 sm:flex" aria-label="Primary navigation">
          {NAV.map(({ to, label, icon: Icon, end }) => (
            <NavLink key={to} to={to} end={end} className={(state) => navClass(state)}>
              <Icon className="h-4 w-4" />
              {label}
            </NavLink>
          ))}
        </nav>
        <div className="flex items-center gap-1.5">
          <InstallPrompt compact />
          <button
            type="button"
            data-testid="theme-toggle"
            onClick={toggleTheme}
            aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
            title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
            className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-line bg-surface text-ink transition hover:bg-canvas"
          >
            {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>
      </div>
      <nav className="flex flex-wrap items-center gap-1 px-4 pb-2 sm:hidden" aria-label="Mobile navigation">
        {NAV.map(({ to, label, icon: Icon, end }) => (
          <NavLink key={to} to={to} end={end} className={(state) => navClass(state, true)}>
            <Icon className="h-4 w-4" />
            {label}
          </NavLink>
        ))}
      </nav>
    </header>
  );
}
