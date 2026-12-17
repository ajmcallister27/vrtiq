import React from 'react';
import { Link } from 'react-router-dom';
import ContactForm from './ContactForm';

const LINKS = [
  { to: '/', label: 'At a glance' },
  { to: '/lifts', label: 'Lift times' },
  { to: '/privacy', label: 'Privacy Policy' },
  { to: '#contact', label: 'Contact' },
];

export default function Footer() {
  return (
    <footer className="mt-10 border-t border-line bg-surface">
      <div className="mx-auto max-w-5xl px-4 py-8 lg:px-6">
        <div id="contact" className="scroll-mt-24">
          <ContactForm />
        </div>
        <div className="mt-6 flex flex-col gap-4 border-t border-line pt-5 text-xs text-muted sm:flex-row sm:items-center sm:justify-between">
          <div>
            <span className="font-semibold text-ink">vrtIQ</span> · Free lift wait times for riders. No account needed.
          </div>
          <nav aria-label="Footer" className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {LINKS.map((link) => (
              link.to.startsWith('#') ? (
                <a key={link.label} href={link.to} className="font-semibold transition hover:text-ink">{link.label}</a>
              ) : (
                <Link key={link.label} to={link.to} className="font-semibold transition hover:text-ink">{link.label}</Link>
              )
            ))}
            <Link to="/admin" data-testid="footer-admin-link" className="font-semibold transition hover:text-ink">Admin</Link>
          </nav>
        </div>
        <p className="mt-3 text-[11px] text-muted">© 2026 vrtIQ. Less waiting. More laps.</p>
      </div>
    </footer>
  );
}
