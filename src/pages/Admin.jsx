import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Building2, FlaskConical, LogOut, Map, Plus, RefreshCw, ShieldCheck, Snowflake, Users } from 'lucide-react';
import { api } from '@/api/client';
import { useAuth } from '@/lib/AuthContext';
import { useToast } from '@/lib/toast';
import { AuthGate } from '@/components/AuthGate';
import { PASS_TIER_LABELS } from '@/lib/format';

function AdminHomeContent() {
  const { user, logout } = useAuth();
  const toast = useToast();
  const [resorts, setResorts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.admin.resorts();
      setResorts(data.resorts || []);
    } catch (loadError) {
      setError(loadError?.message || 'Could not load resorts.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 lg:px-6">
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="inline-flex items-center gap-2 rounded-full border border-line bg-white px-3 py-1 text-[11px] font-bold uppercase tracking-[0.14em] text-muted">
            <ShieldCheck className="h-3.5 w-3.5" />
            {user.role === 'super_admin' ? 'Super admin' : 'Resort operator'}
          </div>
          <h1 className="mt-2 font-display text-2xl font-bold tracking-tight text-ink sm:text-3xl">Admin &amp; Resort Operations</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            Create resorts and geofence polygons, tune forecasts, run live operations, issue ski-school QR tokens, manage peak-hour sponsors, and audit zero-PII telemetry.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {user.role === 'super_admin' && (
            <Link
              to="/admin/resorts/new"
              data-testid="new-resort-button"
              className="inline-flex items-center gap-1.5 rounded-full bg-ink px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-800"
            >
              <Plus className="h-4 w-4" /> New Resort
            </Link>
          )}
          <Link to="/simulator" className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-4 py-2.5 text-sm font-semibold text-ink hover:bg-canvas">
            <FlaskConical className="h-4 w-4" /> Simulator
          </Link>
          <button
            type="button"
            onClick={async () => { await logout(); toast.push('Signed out.', 'info'); }}
            className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-4 py-2.5 text-sm font-semibold text-muted hover:text-ink"
          >
            <LogOut className="h-4 w-4" /> Sign out
          </button>
        </div>
      </div>

      <div className="mb-5 flex flex-wrap items-center gap-2 rounded-2xl border border-line bg-white px-4 py-3 text-xs text-muted">
        <span className="inline-flex items-center gap-1.5 font-semibold text-ink"><Users className="h-4 w-4" /> {user.email}</span>
        <span>·</span>
        <span>{user.role === 'super_admin' ? 'Access to every resort, including creation and deletion.' : `Scoped to assigned resort: ${user.assigned_resort_id}`}</span>
        <button type="button" onClick={load} className="ml-auto inline-flex items-center gap-1 rounded-full border border-line px-3 py-1.5 font-semibold text-ink hover:bg-canvas">
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      {error && (
        <div role="alert" className="mb-4 rounded-2xl border border-red-200 bg-peakfill px-4 py-3 text-sm font-medium text-peaktext">{error}</div>
      )}

      {loading ? (
        <div className="card flex items-center justify-center gap-2 py-16 text-sm text-muted"><RefreshCw className="h-4 w-4 animate-spin" /> Loading resorts…</div>
      ) : resorts.length === 0 ? (
        <div className="card p-10 text-center">
          <Building2 className="mx-auto h-8 w-8 text-muted" />
          <p className="mt-2 font-display text-lg font-bold text-ink">No resorts yet</p>
          {user.role === 'super_admin' && <Link to="/admin/resorts/new" className="mt-3 inline-flex rounded-full bg-ink px-4 py-2 text-sm font-semibold text-white">Create the first resort</Link>}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {resorts.map((resort) => (
            <article key={resort.id} className="card flex flex-col p-4 sm:p-5" data-testid={`admin-resort-card-${resort.id}`}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-display text-lg font-bold text-ink">{resort.name}</h2>
                    <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${resort.is_active ? 'bg-walkon text-walkontext' : 'bg-peakfill text-peaktext'}`}>
                      {resort.is_active ? 'Active' : 'Inactive'}
                    </span>
                    <span className="rounded-full border border-line bg-canvas px-2.5 py-1 text-[11px] font-semibold text-muted">{PASS_TIER_LABELS[resort.pass_tier] || resort.pass_tier}</span>
                  </div>
                  <p className="mt-1 text-xs font-medium text-muted">{resort.region} · <span className="font-mono">{resort.id}</span></p>
                </div>
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-skyfill text-skytext">
                  <Map className="h-5 w-5" />
                </div>
              </div>

              <div className="mt-4 grid grid-cols-3 gap-2 text-center">
                <div className="rounded-xl border border-line bg-canvas/60 px-2 py-2.5">
                  <div className="text-[10px] font-bold uppercase tracking-wide text-muted">Open lifts</div>
                  <div className="mt-0.5 text-lg font-bold tabular-nums text-ink">{resort.open_lift_count} <span className="text-xs font-medium text-muted">/ {resort.lift_count}</span></div>
                </div>
                <div className="rounded-xl border border-line bg-canvas/60 px-2 py-2.5">
                  <div className="text-[10px] font-bold uppercase tracking-wide text-muted">24h snow</div>
                  <div className="mt-0.5 inline-flex items-center gap-1 text-lg font-bold tabular-nums text-ink"><Snowflake className="h-3.5 w-3.5 text-skytext" />{resort.snow.new_snow_24h_inches}"</div>
                </div>
                <div className="rounded-xl border border-line bg-canvas/60 px-2 py-2.5">
                  <div className="text-[10px] font-bold uppercase tracking-wide text-muted">Base depth</div>
                  <div className="mt-0.5 text-lg font-bold tabular-nums text-ink">{resort.snow.base_depth_inches}"</div>
                </div>
              </div>

              <div className="mt-3 flex flex-wrap gap-2 text-[11px] font-medium text-muted">
                <span className="rounded-full bg-canvas px-2.5 py-1 ring-1 ring-line">Feed: {resort.status_feed_type.replace('_', ' ')}</span>
                <span className={`rounded-full px-2.5 py-1 ring-1 ring-line ${resort.has_rfid_key ? 'bg-walkon text-walkontext ring-emerald-200' : 'bg-canvas'}`}>
                  RFID key {resort.has_rfid_key ? 'configured' : 'not set'}
                </span>
                <span className="rounded-full bg-canvas px-2.5 py-1 ring-1 ring-line">{resort.timezone}</span>
              </div>

              <div className="mt-4 flex items-center justify-between gap-2 border-t border-line pt-3">
                <Link to={`/b2b?resort=${resort.id}`} className="text-xs font-semibold text-muted hover:text-skytext">Open B2B analytics</Link>
                <Link
                  to={`/admin/resorts/${resort.id}`}
                  data-testid={`open-resort-${resort.id}`}
                  className="inline-flex items-center gap-1.5 rounded-full bg-ink px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
                >
                  Open Control Center <ArrowRight className="h-4 w-4" />
                </Link>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

export default function Admin() {
  return (
    <AuthGate title="Admin control center" subtitle="Sign in with a super admin or resort operator account to manage resorts, operations, QR seed tokens, sponsors, and telemetry.">
      <AdminHomeContent />
    </AuthGate>
  );
}
