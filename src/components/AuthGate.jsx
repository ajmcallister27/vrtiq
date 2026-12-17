// Staff login screen and session gate used by admin routes.

import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, KeyRound, Loader2 } from 'lucide-react';
import { useAuth } from '@/lib/AuthContext';
import { BrandMark, BrandWordmark } from './Brand';

export function LoginForm({ title = 'Admin sign in', subtitle = 'Sign in with your admin account to view app analytics, snow insights, and lift status.' }) {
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
        <div className="border-b border-line bg-gradient-to-br from-skyfill/70 via-surface to-surface px-6 py-5">
          <div className="flex items-center gap-2.5">
            <BrandMark size={36} />
            <BrandWordmark />
          </div>
          <h1 className="mt-3 font-display text-2xl font-bold text-ink">{title}</h1>
          <p className="mt-1 text-sm leading-relaxed text-muted">{subtitle}</p>
        </div>
        <form onSubmit={handleSubmit} className="space-y-4 px-6 py-5" data-testid="login-form">
          <label className="block text-xs font-bold text-ink">
            E-mail
            <input
              type="email"
              required
              autoComplete="username"
              data-testid="login-email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="name@example.com"
              className="field mt-1.5"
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
              placeholder="Your password"
              className="field mt-1.5"
            />
          </label>
          {error && <div role="alert" data-testid="login-error" className="rounded-xl border border-line bg-peakfill px-3 py-2 text-xs font-semibold text-peaktext">{error}</div>}
          <button type="submit" data-testid="login-submit" disabled={submitting} className="btn-primary w-full">
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
            Sign in
          </button>
          <div className="text-center">
            <Link to="/" className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted hover:text-ink">
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to vrtIQ
            </Link>
          </div>
        </form>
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
      <LoginForm />
    </div>
  );
}
