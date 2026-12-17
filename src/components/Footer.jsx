import React from 'react';
import { Link } from 'react-router-dom';

const LINKS = [
  { to: '/', label: 'At a glance' },
  { to: '/lifts', label: 'Lift times' },
  { to: '/contact', label: 'Contact' },
  { to: '/privacy', label: 'Privacy Policy' },
];

export default function Footer() {
  return (
    <footer className="safe-bottom-inset mt-10 border-t border-line bg-surface">
      <div className="mx-auto max-w-5xl px-4 py-8 lg:px-6">
        <div className="flex flex-col gap-4 text-xs text-muted sm:flex-row sm:items-center sm:justify-between">
          <div>
            <span className="font-semibold text-ink">vrtIQ</span> · Free lift wait times for riders. No account needed.
          </div>
          <nav aria-label="Footer" className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {LINKS.map((link) => (
              <Link key={link.label} to={link.to} className="font-semibold transition hover:text-ink">{link.label}</Link>
            ))}
            <Link to="/admin" data-testid="footer-admin-link" className="font-semibold transition hover:text-ink">Admin</Link>
          </nav>
        </div>
        <p className="mt-3 text-[11px] text-muted">© 2026 vrtIQ. Less waiting. More laps.</p>
      </div>
    </footer>
  );
}
