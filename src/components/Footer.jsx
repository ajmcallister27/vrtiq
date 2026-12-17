// App footer links, including the site docs and blog links.

import React from 'react';
import { Link } from 'react-router-dom';

// In-app routes use React Router so navigation stays instant. Docs and the
// blog live on the main vrtiq.com site, so they use full links that also work
// in the native apps and on the Render-hosted copy of the app.
const APP_LINKS = [
  { to: '/', label: 'At a glance' },
  { to: '/lifts', label: 'Lift times' },
  { to: '/contact', label: 'Contact' },
  { to: '/privacy', label: 'Privacy Policy' },
];

const SITE_LINKS = [
  { href: 'https://vrtiq.com/docs/', label: 'Docs', testId: 'footer-docs-link' },
  { href: 'https://vrtiq.com/blog/', label: 'Blog', testId: 'footer-blog-link' },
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
            {APP_LINKS.map((link) => (
              <Link key={link.label} to={link.to} className="font-semibold transition hover:text-ink">{link.label}</Link>
            ))}
            {SITE_LINKS.map((link) => (
              <a key={link.label} href={link.href} data-testid={link.testId} className="font-semibold transition hover:text-ink">
                {link.label}
              </a>
            ))}
            <Link to="/admin" data-testid="footer-admin-link" className="font-semibold transition hover:text-ink">Admin</Link>
          </nav>
        </div>
        <p className="mt-3 text-[11px] text-muted">© 2026 vrtIQ. Less waiting. More laps.</p>
      </div>
    </footer>
  );
}
