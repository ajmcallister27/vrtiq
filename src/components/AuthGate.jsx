import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { KeyRound, Loader2, LockKeyhole, ShieldCheck } from 'lucide-react';
import { useAuth } from '@/lib/AuthContext';
import { BrandMark, BrandWordmark } from './Brand';

const DEMO_ACCOUNTS = [
  { id: 'super', label: 'Super admin', email: 'admin@vrtiq.app', password: 'vrtiq-demo-2026', role: 'All resorts + creation' },
  { id: 'operator', label: 'Resort operator', email: 'operator@alpental.com', password: 'alpental-demo-2026', role: 'Alpental only' },
];

export function LoginForm({ title = 'Operator sign in', subtitle = 'Admin and B2B portals use a seeded account. Riders never need to log in.' }) {
  const { login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await login(email.trim(), password);
    } catch (loginError) {
      setError(loginError?.message || 'Sign in failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-md">
      <div className="card overflow-hidden p-0">
        <div className="border-b border-line bg-gradient-to-br from-skyfill/70 via-white to-white px-6 py-5">
          <div className="flex items-center gap-2.5">
            <BrandMark size={36} />
            <BrandWordmark />
          </div>
          <h1 className="mt-3 font-display text-2xl font-bold text-ink">{title}</h1>
          <p className="mt-1 text-sm leading-relaxed text-muted">{subtitle}</p>
        </div>
        <form onSubmit={handleSubmit} className="space-y-3 px-6 py-5" data-testid="login-form">
          <label className="block text-xs font-bold text-ink">
            E-mail
            <input
              type="email"
              required
              autoComplete="username"
              data-testid="login-email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="admin@vrtiq.app"
              className="mt-1 h-10 w-full rounded-xl border border-line bg-white px-3 text-sm font-medium text-ink focus:border-skyborder focus:outline-none focus:ring-2 focus:ring-skyfill"
            />
          </label>
          <label className="block text-xs font-bold text-ink">
            Password
            <input
              type="password"
              required
              autoComplete="current-password"
              data-testid="login-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="••••••••••••"
              className="mt-1 h-10 w-full rounded-xl border border-line bg-white px-3 text-sm font-medium text-ink focus:border-skyborder focus:outline-none focus:ring-2 focus:ring-skyfill"
            />
          </label>
          {error && <div role="alert" data-testid="login-error" className="rounded-xl border border-red-200 bg-peakfill px-3 py-2 text-xs font-semibold text-peaktext">{error}</div>}
          <button
            type="submit"
            data-testid="login-submit"
            disabled={submitting}
            className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-ink px-4 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:opacity-60"
          >
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
            Sign in
          </button>
        </form>
        <div className="border-t border-line bg-canvas/70 px-6 py-4">
          <div className="text-[11px] font-bold uppercase tracking-wide text-muted">Seeded demo accounts</div>
          <div className="mt-2 space-y-2">
            {DEMO_ACCOUNTS.map((account) => (
              <button
                key={account.id}
                type="button"
                data-testid={`demo-${account.id}`}
                onClick={() => { setEmail(account.email); setPassword(account.password); setError(null); }}
                className="flex w-full items-center justify-between gap-2 rounded-xl border border-line bg-white px-3 py-2 text-left transition hover:border-skyborder"
              >
                <span>
                  <span className="block text-xs font-bold text-ink">{account.label} · {account.role}</span>
                  <span className="block font-mono text-[11px] text-muted">{account.email} / {account.password}</span>
                </span>
                <span className="text-[11px] font-semibold text-skytext">Fill</span>
              </button>
            ))}
          </div>
          <p className="mt-2 inline-flex items-start gap-1.5 text-[11px] text-muted">
            <LockKeyhole className="mt-0.5 h-3 w-3 shrink-0" />
            Change seeded passwords and JWT_SECRET before a public production deployment.
          </p>
        </div>
      </div>
    </div>
  );
}

export function AuthGate({ children, title, subtitle }) {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="flex items-center justify-center py-24" data-testid="auth-loading">
        <Loader2 className="h-6 w-6 animate-spin text-muted" />
      </div>
    );
  }
  if (!user) {
    return (
      <div className="px-4 py-10">
        <div className="mb-5 flex items-center justify-center gap-2 text-xs font-semibold text-muted">
          <ShieldCheck className="h-4 w-4" /> Restricted portal · role-based access
        </div>
        <LoginForm title={title} subtitle={subtitle} />
      </div>
    );
  }
  return children;
}

export function LoginPage() {
  const { user, loading } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const next = searchParams.get('next') || '/admin';

  useEffect(() => {
    if (!loading && user) navigate(next, { replace: true });
  }, [loading, user, navigate, next]);

  if (loading) return <div className="flex justify-center py-24"><Loader2 className="h-6 w-6 animate-spin text-muted" /></div>;
  return (
    <div className="px-4 py-10">
      <LoginForm title="Sign in to vrtIQ" />
    </div>
  );
}
