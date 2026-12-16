import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle, ArrowLeft, BarChart3, Clock3, Loader2, RefreshCw, Snowflake, Sun, ThermometerSnowflake,
  TrendingUp, Users, Utensils,
} from 'lucide-react';
import { api } from '@/api/client';
import { useAuth } from '@/lib/AuthContext';
import { AuthGate } from '@/components/AuthGate';
import { formatClockTime, formatHour12, formatRelativeTime, PASS_TIER_LABELS, STATUS_LABELS } from '@/lib/format';

function utilizationClass(pct, isOpen = true) {
  if (!isOpen) return 'bg-canvas text-slate-400';
  if (pct >= 85) return 'bg-peakfill text-peaktext';
  if (pct >= 50) return 'bg-modfill text-modtext';
  if (pct >= 25) return 'bg-skyfill text-skytext';
  return 'bg-walkon text-walkontext';
}

function hourShort(hour) {
  if (hour === 12) return '12p';
  if (hour === 0) return '12a';
  return hour > 12 ? `${hour - 12}p` : `${hour}a`;
}

function Section({ icon: Icon, title, subtitle, actions, children, testId }) {
  return (
    <section className="card p-4 sm:p-5" data-testid={testId}>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-ink text-white"><Icon className="h-4 w-4" /></div>
          <div>
            <h2 className="font-display text-base font-bold text-ink">{title}</h2>
            {subtitle && <p className="mt-0.5 max-w-3xl text-xs leading-relaxed text-muted">{subtitle}</p>}
          </div>
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

function B2BContent() {
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const requestedResort = searchParams.get('resort') || '';
  const [resorts, setResorts] = useState([]);
  const [selectedResortId, setSelectedResortId] = useState(requestedResort);
  const [overview, setOverview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);

  const loadResorts = useCallback(async () => {
    const data = await api.b2b.resorts();
    const list = data.resorts || [];
    setResorts(list);
    setSelectedResortId((previous) => {
      if (previous && list.some((resort) => resort.id === previous)) return previous;
      if (requestedResort && list.some((resort) => resort.id === requestedResort)) return requestedResort;
      return list[0]?.id || '';
    });
    return list;
  }, [requestedResort]);

  const loadOverview = useCallback(async (resortId, { silent = false } = {}) => {
    if (!resortId) { setOverview(null); setLoading(false); return; }
    if (silent) setRefreshing(true); else setLoading(true);
    setError(null);
    try {
      const data = await api.b2b.overview(resortId);
      setOverview(data);
    } catch (loadError) {
      setError(loadError?.message || 'Could not load B2B analytics.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await api.b2b.resorts();
        if (cancelled) return;
        const list = data.resorts || [];
        setResorts(list);
        setSelectedResortId((previous) => {
          if (previous && list.some((resort) => resort.id === previous)) return previous;
          if (requestedResort && list.some((resort) => resort.id === requestedResort)) return requestedResort;
          return list[0]?.id || '';
        });
        if (list.length === 0) { setLoading(false); setError('No resorts are available for this account.'); }
      } catch (loadError) {
        if (!cancelled) { setError(loadError?.message || 'Could not load resorts.'); setLoading(false); }
      }
    })();
    return () => { cancelled = true; };
  }, [requestedResort]);

  useEffect(() => {
    if (!selectedResortId) return;
    loadOverview(selectedResortId);
  }, [selectedResortId, loadOverview]);

  const maxLunchWait = useMemo(() => Math.max(1, ...(overview?.lodge_surge?.hourly || []).map((entry) => entry.avg_wait_minutes)), [overview]);
  const maxAllDay = useMemo(() => Math.max(1, ...(overview?.heatmap?.hour_averages || []).map((entry) => entry.avg_wait_minutes)), [overview]);

  if (loading && !overview) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-6 lg:px-6">
        <div className="card flex items-center justify-center gap-2 py-20 text-sm font-medium text-muted"><Loader2 className="h-5 w-5 animate-spin" /> Loading operator analytics…</div>
      </div>
    );
  }

  if (error && !overview) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-12">
        <div className="card p-8 text-center">
          <AlertTriangle className="mx-auto h-8 w-8 text-modtext" />
          <h1 className="mt-3 font-display text-xl font-bold text-ink">Analytics unavailable</h1>
          <p className="mt-1 text-sm text-muted">{error}</p>
          <div className="mt-4 flex justify-center gap-2">
            <Link to="/admin" className="rounded-full border border-line bg-white px-4 py-2 text-sm font-semibold text-ink">Admin home</Link>
            <button type="button" onClick={() => loadOverview(selectedResortId)} className="rounded-full bg-ink px-4 py-2 text-sm font-semibold text-white">Retry</button>
          </div>
        </div>
      </div>
    );
  }

  if (!overview) {
    return <div className="mx-auto max-w-2xl px-4 py-12"><div className="card p-8 text-center text-sm text-muted">No resort data is available for this account.</div></div>;
  }

  const { resort, operating_summary: summary, snow, heatmap, staffing_alerts: staffingAlerts, grooming_priority: grooming, lodge_surge: lodgeSurge } = overview;
  const isSuperAdmin = user.role === 'super_admin';

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 lg:px-6" data-testid="b2b-dashboard">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link to="/admin" className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-ink"><ArrowLeft className="h-4 w-4" /> Admin home</Link>
          <h1 className="mt-2 font-display text-2xl font-bold tracking-tight text-ink sm:text-3xl">B2B Resort Crowd-Flow Analytics</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            Lift utilization heatmaps, dynamic staffing alerts, overnight grooming priorities, and base-lodge midday surge forecasts for resort operations teams.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isSuperAdmin && resorts.length > 0 ? (
            <label className="text-xs font-bold text-ink">
              <span className="sr-only">Select resort</span>
              <select
                data-testid="b2b-resort-select"
                value={selectedResortId}
                onChange={(event) => setSelectedResortId(event.target.value)}
                className="h-10 rounded-full border border-line bg-white px-3.5 text-sm font-semibold text-ink focus:border-skyborder focus:outline-none focus:ring-2 focus:ring-skyfill"
              >
                {resorts.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
          ) : (
            <span data-testid="b2b-scoped-resort" className="rounded-full border border-line bg-white px-3.5 py-2 text-sm font-semibold text-ink">{resort.name}</span>
          )}
          <button
            type="button"
            data-testid="b2b-refresh"
            onClick={() => { loadResorts().catch(() => {}); loadOverview(selectedResortId, { silent: true }); }}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-3.5 py-2 text-sm font-semibold text-ink hover:bg-canvas disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
      </div>

      {/* Resort context strip */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-white px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-display text-lg font-bold text-ink">{resort.name}</span>
          <span className="rounded-full border border-line bg-canvas px-2.5 py-1 text-[11px] font-semibold text-muted">{PASS_TIER_LABELS[resort.pass_tier] || resort.pass_tier}</span>
          <span className="text-xs font-medium text-muted">{resort.region} · {resort.timezone}</span>
          {summary.staffing_alert_count > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-peakfill px-2.5 py-1 text-[11px] font-bold text-peaktext"><AlertTriangle className="h-3 w-3" /> {summary.staffing_alert_count} staffing alert{summary.staffing_alert_count === 1 ? '' : 's'}</span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-medium text-muted">
          <span className="inline-flex items-center gap-1"><Clock3 className="h-3.5 w-3.5" /> {formatClockTime(overview.generated_at)} local view · {formatHour12(overview.local_hour)} · {overview.day_type}</span>
          <span className="inline-flex items-center gap-1"><Snowflake className="h-3.5 w-3.5" /> {snow.new_snow_24h_inches}" new / {snow.base_depth_inches}" base · wind {snow.wind_mph} mph</span>
          {error && <span className="text-peaktext">{error}</span>}
        </div>
      </div>

      {/* KPI cards */}
      <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="card p-4">
          <div className="text-[11px] font-bold uppercase tracking-wide text-muted">Avg displayed wait</div>
          <div data-testid="b2b-kpi-avg-wait" className="mt-1 font-display text-3xl font-bold text-ink">{summary.avg_displayed_wait_minutes} <span className="text-base font-semibold text-muted">min</span></div>
          <div className="mt-0.5 text-[11px] text-muted">Open lifts right now</div>
        </div>
        <div className="card p-4">
          <div className="text-[11px] font-bold uppercase tracking-wide text-muted">Avg arrival prediction</div>
          <div data-testid="b2b-kpi-arrival" className="mt-1 font-display text-3xl font-bold text-ink">{summary.avg_predicted_arrival_wait_minutes} <span className="text-base font-semibold text-muted">min</span></div>
          <div className="mt-0.5 text-[11px] text-muted">3–5 minutes ahead at the bottom</div>
        </div>
        <div className="card p-4">
          <div className="text-[11px] font-bold uppercase tracking-wide text-muted">Open lifts</div>
          <div className="mt-1 font-display text-3xl font-bold text-ink">{summary.open_lifts_count} <span className="text-base font-semibold text-muted">/ {summary.total_lifts_count}</span></div>
          <div className="mt-0.5 text-[11px] text-muted">Terrain currently spinning</div>
        </div>
        <div className="card p-4">
          <div className="text-[11px] font-bold uppercase tracking-wide text-muted">Staffing alerts</div>
          <div data-testid="b2b-kpi-alerts" className="mt-1 font-display text-3xl font-bold text-ink">{summary.staffing_alert_count}</div>
          <div className="mt-0.5 text-[11px] text-muted">Lifts at 85%+ utilization or 15+ min queue</div>
        </div>
      </div>

      <div className="mt-4 space-y-4">
        {/* Heatmap */}
        <Section
          icon={BarChart3}
          testId="heatmap-section"
          title="Real-Time & Hourly Lift Utilization Heatmap"
          subtitle={`Queue wait versus uphill capacity. Utilization compares estimated queue volume with 15 minutes of uphill capacity; cells at 85%+ are flagged red. Hours shown in ${resort.timezone} local time.`}
          actions={
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold text-muted">
              <span className="inline-flex items-center gap-1"><span className="h-3 w-3 rounded bg-walkon ring-1 ring-emerald-200" /> &lt;50%</span>
              <span className="inline-flex items-center gap-1"><span className="h-3 w-3 rounded bg-modfill ring-1 ring-amber-200" /> 50–84%</span>
              <span className="inline-flex items-center gap-1"><span className="h-3 w-3 rounded bg-peakfill ring-1 ring-red-200" /> 85%+</span>
            </div>
          }
        >
          <div className="overflow-x-auto rounded-2xl border border-line">
            <table data-testid="heatmap-table" className="w-full min-w-[1000px] border-separate border-spacing-0 text-left text-xs">
              <thead className="bg-canvas text-[10px] font-bold uppercase tracking-wide text-muted">
                <tr>
                  <th className="sticky left-0 z-20 min-w-[190px] border-b border-line bg-canvas px-3 py-2.5">Lift / capacity</th>
                  <th className="min-w-[96px] border-b border-line px-2.5 py-2.5">Now</th>
                  {heatmap.hours.map((hour) => (
                    <th key={hour} className="min-w-[74px] border-b border-line px-2 py-2.5 text-center">{hourShort(hour)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {heatmap.lifts.map((lift) => (
                  <tr key={lift.lift_id} data-testid={`heatmap-row-${lift.lift_id}`}>
                    <td className="sticky left-0 z-10 border-b border-line bg-white px-3 py-2.5">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-ink">{lift.lift_name}</span>
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${lift.status === 'open' ? 'bg-walkon text-walkontext' : 'bg-peakfill text-peaktext'}`}>{STATUS_LABELS[lift.status] || lift.status}</span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-muted">{Number(lift.uphill_capacity_per_hour).toLocaleString()}/hr · {lift.vertical_feet} ft · {lift.active_runs_count}/{lift.total_runs_count} runs</div>
                    </td>
                    <td className="border-b border-line bg-white px-2.5 py-2.5">
                      {lift.status === 'open' ? (
                        <div className={`rounded-xl px-2 py-1.5 text-center ${utilizationClass(lift.current.utilization_pct, true)}`}>
                          <div className="text-sm font-bold tabular-nums">{lift.current.displayed_wait_minutes} min</div>
                          <div className="text-[10px] font-semibold">{lift.current.utilization_pct}% util · ~{lift.current.queue_riders_estimate} in line</div>
                        </div>
                      ) : (
                        <div className="rounded-xl bg-canvas px-2 py-1.5 text-center text-[11px] font-semibold text-muted">Not spinning</div>
                      )}
                      <div className="mt-1 truncate text-center text-[10px] text-muted" title={lift.current.data_mode}>{lift.current.data_mode === 'live' ? 'Live' : lift.current.data_mode === 'blended' ? 'Blended' : 'Forecast'}</div>
                    </td>
                    {lift.cells.map((cell) => (
                      <td key={cell.hour} className="border-b border-line bg-white px-1.5 py-2">
                        {!cell.is_open ? (
                          <div className="rounded-lg bg-canvas px-1.5 py-2 text-center text-[10px] font-semibold text-slate-400">Closed</div>
                        ) : (
                          <div
                            title={`${lift.lift_name} at ${cell.hour}:00 — ${cell.predicted_wait_minutes} min wait, ${cell.utilization_pct}% utilization, ~${cell.queue_riders_estimate} riders in queue`}
                            className={`rounded-lg px-1.5 py-1.5 text-center ${utilizationClass(cell.utilization_pct, true)}`}
                          >
                            <div className="text-xs font-bold tabular-nums">{cell.predicted_wait_minutes}m</div>
                            <div className="text-[10px] font-semibold tabular-nums">{cell.utilization_pct}%</div>
                          </div>
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-canvas/80">
                  <td className="sticky left-0 z-10 bg-canvas px-3 py-2.5 text-[11px] font-bold text-ink">Hourly resort avg wait</td>
                  <td className="px-2.5 py-2.5 text-center text-[11px] font-bold text-ink">{summary.avg_displayed_wait_minutes}m</td>
                  {heatmap.hour_averages.map((entry) => {
                    const pct = Math.round((entry.avg_wait_minutes / maxAllDay) * 100);
                    return (
                      <td key={entry.hour} className="px-1.5 py-2.5 text-center">
                        <div className="text-xs font-bold tabular-nums text-ink">{entry.avg_wait_minutes}m</div>
                        <div className="mx-auto mt-1 h-1.5 w-10 overflow-hidden rounded-full bg-line">
                          <div className="h-full rounded-full bg-ink" style={{ width: `${pct}%` }} />
                        </div>
                      </td>
                    );
                  })}
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="mt-2 text-[11px] text-muted">
            Closed, hold, and wind-hold lifts are excluded from hourly averages and show closure-overflow demand on the lifts that inherit their riders. Current queue rider estimates use {`wait × capacity ÷ 60`}.
          </p>
        </Section>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {/* Staffing alerts */}
          <Section
            icon={Users}
            testId="staffing-alerts"
            title="Dynamic Lift Staffing Alerts"
            subtitle="Open lifts meeting either trigger: ≥ 85% utilization of a 15-minute capacity cycle, or a 15+ minute queue (max of displayed wait and arrival prediction)."
            actions={<span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${staffingAlerts.length > 0 ? 'bg-peakfill text-peaktext' : 'bg-walkon text-walkontext'}`}>{staffingAlerts.length} active</span>}
          >
            {staffingAlerts.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-line bg-canvas/60 p-6 text-center">
                <p className="text-sm font-bold text-ink">All open lifts are within staffing thresholds</p>
                <p className="mt-1 text-xs text-muted">No open lift is at 85%+ utilization or a 15+ minute queue right now.</p>
              </div>
            ) : (
              <div className="space-y-3">
                {staffingAlerts.map((alert) => (
                  <article key={alert.lift_id} data-testid={`staffing-alert-${alert.lift_id}`} className={`rounded-2xl border p-3.5 ${alert.severity === 'critical' ? 'border-red-200 bg-peakfill/40' : 'border-amber-200 bg-modfill/40'}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-ink">{alert.lift_name}</span>
                        <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${alert.severity === 'critical' ? 'bg-peakfill text-peaktext' : 'bg-modfill text-modtext'}`}>{alert.severity}</span>
                      </div>
                      <div className="flex items-center gap-2 text-xs font-bold text-ink">
                        <span className={`rounded-full px-2.5 py-1 ${utilizationClass(alert.utilization_pct, true)}`}>{alert.queue_wait_minutes} min queue</span>
                        <span className={`rounded-full px-2.5 py-1 ${utilizationClass(alert.utilization_pct, true)}`}>{alert.utilization_pct}% util</span>
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {alert.signals.map((signal) => <span key={signal} className="rounded-full bg-white/80 px-2.5 py-1 text-[11px] font-semibold text-ink ring-1 ring-line">{signal}</span>)}
                    </div>
                    <p className="mt-2 text-xs font-medium text-ink">{alert.recommended_action}</p>
                    <p className="mt-1 text-[11px] text-muted">Displayed {alert.displayed_wait_minutes} min · arrival prediction {alert.predicted_arrival_wait_minutes} min · {Number(alert.uphill_capacity_per_hour).toLocaleString()} riders/hr uphill capacity</p>
                  </article>
                ))}
              </div>
            )}
          </Section>

          {/* Lodge surge */}
          <Section
            icon={Utensils}
            testId="lodge-surge"
            title="Base-Lodge Midday Surge Monitor"
            subtitle="Predicts lunch-rush spikes between 11:00 and 14:00 by comparing midday mountain queue pressure with the full operating day. High queue pressure usually sends riders to base lodges at the same time."
            actions={<span className={`rounded-full px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide ${
              lodgeSurge.level === 'high' ? 'bg-peakfill text-peaktext' : lodgeSurge.level === 'elevated' ? 'bg-modfill text-modtext' : 'bg-walkon text-walkontext'
            }`}>{lodgeSurge.level} surge risk</span>}
          >
            <div className={`rounded-2xl border p-3.5 ${
              lodgeSurge.level === 'high' ? 'border-red-200 bg-peakfill/40' : lodgeSurge.level === 'elevated' ? 'border-amber-200 bg-modfill/40' : 'border-emerald-200 bg-walkon/50'
            }`}>
              <div className="flex items-start gap-2.5">
                <Utensils className="mt-0.5 h-4 w-4 shrink-0 text-ink" />
                <div>
                  <p data-testid="lodge-surge-message" className="text-sm font-bold text-ink">{lodgeSurge.message}</p>
                  <p className="mt-1 text-xs text-muted">Window {lodgeSurge.window} local · peak {lodgeSurge.peak_label} · ~{lodgeSurge.peak_avg_wait_minutes} min average mountain wait</p>
                </div>
              </div>
            </div>

            <div className="mt-3 grid grid-cols-3 gap-2">
              <div className="rounded-xl border border-line bg-canvas/60 p-2.5">
                <div className="text-[10px] font-bold uppercase tracking-wide text-muted">Surge probability</div>
                <div data-testid="lodge-surge-probability" className="mt-0.5 text-2xl font-bold tabular-nums text-ink">{lodgeSurge.surge_probability_pct}%</div>
              </div>
              <div className="rounded-xl border border-line bg-canvas/60 p-2.5">
                <div className="text-[10px] font-bold uppercase tracking-wide text-muted">Peak hour</div>
                <div data-testid="lodge-surge-peak" className="mt-0.5 text-2xl font-bold tabular-nums text-ink">{lodgeSurge.peak_label}</div>
              </div>
              <div className="rounded-xl border border-line bg-canvas/60 p-2.5">
                <div className="text-[10px] font-bold uppercase tracking-wide text-muted">Lodge index</div>
                <div className="mt-0.5 text-2xl font-bold tabular-nums text-ink">{lodgeSurge.hourly.find((entry) => entry.hour === lodgeSurge.peak_hour)?.lodge_index ?? 0}<span className="text-sm text-muted">/100</span></div>
              </div>
            </div>

            <div className="mt-4 space-y-2.5">
              {lodgeSurge.hourly.map((entry) => (
                <div key={entry.hour} data-testid={`lodge-hour-${entry.hour}`}>
                  <div className="flex items-center justify-between text-xs font-semibold text-ink">
                    <span>{formatHour12(entry.hour)}</span>
                    <span className="text-muted">{entry.avg_wait_minutes} min avg wait · index {entry.lodge_index}</span>
                  </div>
                  <div className="mt-1 h-3 overflow-hidden rounded-full bg-canvas ring-1 ring-line">
                    <div
                      className={`h-full rounded-full ${entry.lodge_index >= 80 ? 'bg-peaktext' : entry.lodge_index >= 55 ? 'bg-modtext' : 'bg-skytext'}`}
                      style={{ width: `${Math.max(4, Math.round((entry.avg_wait_minutes / maxLunchWait) * 100))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
            <p className="mt-3 text-[11px] text-muted">Staffing cue: schedule extra lodge hosts, cashiers, and seating turnover from 11:00 to 14:00 when the surge level is elevated or high. The index normalises the busiest midday hour against the day’s peak hourly average wait.</p>
          </Section>
        </div>

        {/* Grooming priority */}
        <Section
          icon={TrendingUp}
          testId="grooming-priority"
          title="Run Traffic & Grooming Priority Index"
          subtitle="Estimated hourly skier traffic per lift pod (capacity × active-run ratio × vertical factor) to guide overnight grooming. Higher priority pods carry more riders and need first-pass corduroy."
        >
          <div className="overflow-x-auto rounded-2xl border border-line">
            <table className="w-full min-w-[900px] text-left text-xs">
              <thead className="bg-canvas text-[10px] font-bold uppercase tracking-wide text-muted">
                <tr>
                  <th className="px-3 py-2.5">Rank</th>
                  <th className="px-3 py-2.5">Lift pod</th>
                  <th className="px-3 py-2.5">Terrain</th>
                  <th className="px-3 py-2.5 text-right">Uphill / hr</th>
                  <th className="px-3 py-2.5 text-right">Open runs</th>
                  <th className="px-3 py-2.5 text-right">Est. skier traffic / hr</th>
                  <th className="px-3 py-2.5">Priority index</th>
                  <th className="px-3 py-2.5">Overnight plan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line bg-white">
                {grooming.length === 0 ? (
                  <tr><td colSpan={8} className="px-3 py-6 text-center text-muted">No open lifts to estimate grooming traffic right now.</td></tr>
                ) : grooming.map((row, index) => (
                  <tr key={row.lift_id} data-testid={`grooming-row-${row.lift_id}`}>
                    <td className="px-3 py-3 font-display text-base font-bold text-muted">#{index + 1}</td>
                    <td className="px-3 py-3">
                      <div className="font-bold text-ink">{row.lift_name}</div>
                      <div className="mt-0.5 font-mono text-[10px] text-muted">{row.lift_id}</div>
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex flex-wrap gap-1">
                        {row.terrain_difficulty.map((terrain) => (
                          <span key={terrain} className="rounded-full border border-line bg-canvas px-2 py-0.5 text-[10px] font-semibold capitalize text-ink">{terrain.replace('_', ' ')}</span>
                        ))}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums text-ink">{Number(row.uphill_capacity_per_hour).toLocaleString()}</td>
                    <td className="px-3 py-3 text-right tabular-nums text-ink">{row.active_runs_count} / {row.total_runs_count}</td>
                    <td className="px-3 py-3 text-right font-bold tabular-nums text-ink">~{Number(row.estimated_hourly_riders).toLocaleString()}</td>
                    <td className="px-3 py-3">
                      <div className="flex items-center gap-2">
                        <div className="h-2 w-24 overflow-hidden rounded-full bg-canvas ring-1 ring-line">
                          <div className={`h-full rounded-full ${row.priority === 'high' ? 'bg-peaktext' : row.priority === 'medium' ? 'bg-modtext' : 'bg-walkontext'}`} style={{ width: `${row.priority_index}%` }} />
                        </div>
                        <span className="w-9 text-right text-xs font-bold tabular-nums text-ink">{row.priority_index}</span>
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                          row.priority === 'high' ? 'bg-peakfill text-peaktext' : row.priority === 'medium' ? 'bg-modfill text-modtext' : 'bg-walkon text-walkontext'
                        }`}>{row.priority}</span>
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <div className="font-semibold text-ink">{row.recommended_grooming_hours}h recommended</div>
                      <div className="mt-0.5 text-[11px] text-muted">{row.note}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-[11px] text-muted">Traffic per pod = uphill capacity × (0.55 + 0.25 × active-run ratio) × vertical factor, capped at 1.25× for the biggest vertical drops. Priority index is relative to the busiest open pod today.</p>
        </Section>
      </div>
    </div>
  );
}

export default function B2B() {
  return (
    <AuthGate title="B2B resort analytics" subtitle="Sign in with a resort operator or super admin account. Operator accounts see only their assigned resort; super admins can switch between resorts.">
      <B2BContent />
    </AuthGate>
  );
}
