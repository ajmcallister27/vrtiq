import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft, BarChart3, CloudSnow, Loader2, LogOut, RefreshCw, ShieldCheck, Snowflake, ThermometerSnowflake,
} from 'lucide-react';
import { api } from '@/api/client';
import { useAuth } from '@/lib/AuthContext';
import { AuthGate } from '@/components/AuthGate';
import SnowInsightChart from '@/components/SnowInsightChart';
import { LiftStatusPill } from '@/components/Badges';
import { STATUS_LABELS, forecastDayLabel, formatRelativeTime } from '@/lib/format';

const STATUS_OPTIONS = [
  { value: 'open', label: 'Open' },
  { value: 'hold', label: 'On hold' },
  { value: 'wind_hold', label: 'Wind hold' },
  { value: 'closed', label: 'Closed' },
];

function liftSnowImpactText(lift) {
  const impact = Number(lift?.state?.forecast?.snow_impact_minutes || 0);
  if (impact > 0) return `Snow adds about ${impact} min to this forecast`;
  if (impact < 0) return `Snow lowers this forecast by about ${Math.abs(impact)} min`;
  return 'Snow does not change this forecast';
}

function AdminHomeContent() {
  const { user, logout } = useAuth();
  const [resorts, setResorts] = useState([]);
  const [selectedResortId, setSelectedResortId] = useState('');
  const [insight, setInsight] = useState(null);
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [updatingLiftId, setUpdatingLiftId] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);

  const load = useCallback(async (resortId, { silent = false } = {}) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const data = await api.admin.snowInsight(resortId || undefined);
      setInsight(data.insight);
      setResorts(data.resorts || []);
      setSelectedResortId(data.insight.resort.id);
      const detailData = await api.admin.resort(data.insight.resort.id);
      setDetail(detailData);
    } catch (loadError) {
      setError(loadError?.message || 'Could not load the admin page.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const handleResortChange = (event) => {
    const nextId = event.target.value;
    setSelectedResortId(nextId);
    setNotice(null);
    load(nextId);
  };

  const handleRefreshSnow = async () => {
    if (!selectedResortId) return;
    setRefreshing(true);
    setNotice(null);
    setError(null);
    try {
      const result = await api.admin.refreshSnow(selectedResortId);
      if (result.insight) setInsight(result.insight);
      if (result.ok) {
        setNotice('Snow report updated from the weather service.');
      } else {
        setNotice('The weather service is not available right now. Showing the last saved snow report.');
      }
      const detailData = await api.admin.resort(selectedResortId);
      setDetail(detailData);
    } catch (refreshError) {
      setNotice(refreshError?.message || 'Could not refresh the snow report right now.');
    } finally {
      setRefreshing(false);
    }
  };

  const handleSetStatus = async (lift, status) => {
    setUpdatingLiftId(lift.id);
    setError(null);
    try {
      const payload = {
        status,
        active_runs_count: status === 'open' ? Math.max(1, Number(lift.total_runs_count) || 1) : 0,
      };
      await api.admin.setLiftStatus(lift.id, payload);
      await load(selectedResortId, { silent: true });
    } catch (statusError) {
      setError(statusError?.message || 'Could not update the lift status.');
    } finally {
      setUpdatingLiftId(null);
    }
  };

  const snow = insight?.snow || {};
  const current = insight?.current || {};
  const forecast = Array.isArray(insight?.forecast) ? insight.forecast : [];
  const lifts = detail?.lifts || [];
  const openLiftsCount = lifts.filter((lift) => lift.status === 'open').length;

  return (
    <div className="mx-auto max-w-6xl px-4 py-5 lg:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link to="/" className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-ink">
          <ArrowLeft className="h-4 w-4" />
          Lift times
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <span className="chip max-w-full truncate">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
            {user.role === 'super_admin' ? 'Administrator' : 'Resort admin'} · {user.email}
          </span>
          <button
            type="button"
            data-testid="admin-sign-out"
            onClick={() => logout()}
            className="btn-secondary !min-h-[40px] !px-3.5 !py-2"
          >
            <LogOut className="h-4 w-4" />
            Sign out
          </button>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink sm:text-3xl">Admin</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            See how snow changes expected visitors and keep lift status up to date.
          </p>
        </div>
        {resorts.length > 1 ? (
          <label className="flex items-center gap-2 text-xs font-bold text-ink">
            Mountain
            <select
              data-testid="admin-resort-select"
              value={selectedResortId}
              onChange={handleResortChange}
              className="field !h-11 !w-auto pr-8"
            >
              {resorts.map((resort) => (
                <option key={resort.id} value={resort.id}>{resort.name}</option>
              ))}
            </select>
          </label>
        ) : insight ? (
          <span className="chip" data-testid="admin-resort-name">{insight.resort.name}</span>
        ) : null}
      </div>

      {error && (
        <div role="alert" className="mt-4 rounded-2xl border border-red-200 bg-peakfill px-4 py-3 text-sm font-medium text-peaktext">
          {error}
        </div>
      )}

      {loading && !insight ? (
        <div className="card mt-5 flex items-center justify-center gap-2 py-16 text-sm text-muted">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading admin data…
        </div>
      ) : insight ? (
        <div className="mt-5 space-y-4">
          {/* Snow summary */}
          <section className="card p-4 sm:p-5" data-testid="admin-snow-summary">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-ink text-white"><Snowflake className="h-4 w-4" /></span>
                <div>
                  <h2 className="font-display text-base font-bold text-ink">Snow at {insight.resort.name}</h2>
                  <p className="mt-0.5 text-xs text-muted">
                    {snow.source && snow.source !== 'seed' ? 'Live weather data' : 'Latest snow report'}
                    {snow.fetched_at ? ` · updated ${formatRelativeTime(snow.fetched_at)}` : ''}
                    {snow.temperature_f !== null && snow.temperature_f !== undefined ? ` · ${Math.round(Number(snow.temperature_f))}°F` : ''}
                  </p>
                </div>
              </div>
              <button
                type="button"
                data-testid="admin-refresh-snow"
                onClick={handleRefreshSnow}
                disabled={refreshing}
                className="btn-secondary !min-h-[40px] !px-3.5 !py-2"
              >
                <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
                {refreshing ? 'Refreshing…' : 'Refresh snow data'}
              </button>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div className="rounded-xl border border-line bg-canvas/60 px-3 py-2.5">
                <div className="text-[10px] font-bold uppercase tracking-wide text-muted">New snow (24h)</div>
                <div className="mt-0.5 text-lg font-bold tabular-nums text-ink">{Number(snow.new_snow_24h_inches || 0)} <span className="text-xs font-semibold text-muted">in</span></div>
              </div>
              <div className="rounded-xl border border-line bg-canvas/60 px-3 py-2.5">
                <div className="text-[10px] font-bold uppercase tracking-wide text-muted">Base depth</div>
                <div className="mt-0.5 text-lg font-bold tabular-nums text-ink">{Number(snow.base_depth_inches || 0)} <span className="text-xs font-semibold text-muted">in</span></div>
              </div>
              <div className="rounded-xl border border-line bg-canvas/60 px-3 py-2.5">
                <div className="text-[10px] font-bold uppercase tracking-wide text-muted">Surface</div>
                <div className="mt-0.5 text-sm font-bold text-ink">{snow.surface_condition || 'No report'}</div>
              </div>
              <div className="rounded-xl border border-line bg-canvas/60 px-3 py-2.5">
                <div className="text-[10px] font-bold uppercase tracking-wide text-muted">Wind</div>
                <div className="mt-0.5 text-lg font-bold tabular-nums text-ink">{Number(snow.wind_mph || 0)} <span className="text-xs font-semibold text-muted">mph</span></div>
              </div>
            </div>

            <div className="mt-3 rounded-2xl border border-sky-100 bg-skyfill/50 px-4 py-3 text-sm text-ink" data-testid="admin-today-outlook">
              With <span className="font-bold">{String(snow.surface_condition || 'current snow').toLowerCase()}</span>, about{' '}
              <span className="font-bold tabular-nums">{Number(current.today_visitors || 0).toLocaleString()}</span> visitors are expected today
              {' '}(<span className="font-semibold">{Number(current.change_pct) >= 0 ? '+' : ''}{Number(current.change_pct) || 0}%</span> vs a typical {current.day || 'day'}).
            </div>

            {notice && (
              <div data-testid="admin-snow-notice" className="mt-3 rounded-xl border border-line bg-canvas px-3 py-2 text-xs font-medium text-muted">
                {notice}
              </div>
            )}

            {forecast.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3" data-testid="admin-snow-forecast">
                {forecast.map((day) => (
                  <span key={day.date} className="inline-flex items-center gap-2 rounded-full border border-line bg-white px-3 py-1.5 text-xs font-semibold text-ink">
                    <ThermometerSnowflake className="h-3.5 w-3.5 text-skytext" />
                    <span className="text-muted">{forecastDayLabel(day.date)}</span>
                    {Number(day.snowfall_inches || 0)} in snow
                    {day.high_f !== null && day.high_f !== undefined && (
                      <span className="font-medium text-muted">{Math.round(Number(day.high_f))}° / {Math.round(Number(day.low_f ?? day.high_f))}°</span>
                    )}
                  </span>
                ))}
              </div>
            )}
          </section>

          {/* Snow vs crowd graph */}
          <section className="card p-4 sm:p-5" data-testid="admin-snow-insights">
            <div className="mb-3 flex items-start gap-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-ink text-white"><BarChart3 className="h-4 w-4" /></span>
              <div>
                <h2 className="font-display text-base font-bold text-ink">How snow changes crowds by day</h2>
                <p className="mt-0.5 max-w-3xl text-xs leading-relaxed text-muted">
                  Expected visitors for each day of the week under different snow conditions. Estimates start from lift capacity and typical day-of-week patterns.
                </p>
              </div>
            </div>
            <SnowInsightChart insight={insight} />
            <p className="mt-2 text-[11px] text-muted">
              Typical day: about {Number(insight.typical_daily_visitors || 0).toLocaleString()} visitors. Today is {current.day || 'today'}.
            </p>
          </section>

          {/* Lift status */}
          <section className="card p-4 sm:p-5" data-testid="admin-lifts">
            <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
              <div className="flex items-start gap-2.5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-ink text-white"><CloudSnow className="h-4 w-4" /></span>
                <div>
                  <h2 className="font-display text-base font-bold text-ink">Lifts at {insight.resort.name}</h2>
                  <p className="mt-0.5 text-xs text-muted">{openLiftsCount} of {lifts.length} lifts open. Status changes show on the public board right away.</p>
                </div>
              </div>
            </div>

            <div className="space-y-2">
              {lifts.map((lift) => {
                const busy = updatingLiftId === lift.id;
                const open = lift.status === 'open';
                return (
                  <article key={lift.id} data-testid={`admin-lift-${lift.id}`} className="rounded-2xl border border-line bg-canvas/40 p-3.5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-display text-sm font-bold text-ink sm:text-base">{lift.name}</h3>
                          <LiftStatusPill status={lift.status} liftId={`admin-${lift.id}`} />
                          <span className="rounded-full bg-white px-2.5 py-1 text-xs font-bold tabular-nums text-ink ring-1 ring-line">
                            {open ? `${lift.state?.displayed_wait_minutes ?? 0} min wait` : STATUS_LABELS[lift.status] || 'Closed'}
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] font-medium text-muted">
                          {liftSnowImpactText(lift)} · {lift.active_runs_count} of {lift.total_runs_count} runs open
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-1.5" role="group" aria-label={`Set status for ${lift.name}`}>
                        {STATUS_OPTIONS.map((option) => {
                          const active = lift.status === option.value;
                          return (
                            <button
                              key={option.value}
                              type="button"
                              data-testid={`lift-status-${lift.id}-${option.value}`}
                              aria-pressed={active}
                              disabled={busy}
                              onClick={() => handleSetStatus(lift, option.value)}
                              className={`rounded-full px-3 py-2 text-xs font-semibold transition disabled:opacity-50 ${
                                active ? 'bg-ink text-white' : 'border border-line bg-white text-muted hover:text-ink'
                              }`}
                            >
                              {option.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );
}

export default function Admin() {
  return (
    <AuthGate title="Admin sign in" subtitle="Sign in with your admin account to view snow insights and manage lifts.">
      <AdminHomeContent />
    </AuthGate>
  );
}
