import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertTriangle, ArrowLeft, BarChart3, CheckCircle2, Clipboard, Eye, FileJson, Gauge, KeyRound,
  Loader2, Pause, Pencil, Play, Plus, QrCode, Radio, RefreshCw, Save, ShieldCheck, Snowflake,
  Trash2, Users, XCircle,
} from 'lucide-react';
import { api } from '@/api/client';
import { useAuth } from '@/lib/AuthContext';
import { useToast } from '@/lib/toast';
import { AuthGate } from '@/components/AuthGate';
import MapZoneEditor from '@/components/MapZoneEditor';
import QrCodeCard from '@/components/QrCodeCard';
import { geometryCentroid } from '@/lib/geofence';
import {
  formatClockTime, formatRelativeTime, LIFT_TYPE_LABELS, PASS_TIER_LABELS,
  SPONSOR_CATEGORY_LABELS, STATUS_LABELS, formatHour12,
} from '@/lib/format';

const inputClass = 'mt-1 h-10 w-full rounded-xl border border-line bg-white px-3 text-sm font-medium text-ink focus:border-skyborder focus:outline-none focus:ring-2 focus:ring-skyfill';
const TERRARIANS = ['green', 'blue', 'black', 'double_black'];
const LIFT_TYPES = ['high_speed_quad', 'six_pack', 'fixed_grip', 'gondola', 'surface'];
const LIFT_STATUSES = ['open', 'closed', 'hold', 'wind_hold'];
const DAYS = ['weekday', 'weekend', 'holiday'];

function Field({ label, hint, children, className = '' }) {
  return (
    <label className={`block text-xs font-bold text-ink ${className}`}>
      {label}
      {children}
      {hint && <span className="mt-1 block text-[11px] font-medium text-muted">{hint}</span>}
    </label>
  );
}

function Card({ title, subtitle, icon: Icon, children, className = '', actions = null }) {
  return (
    <section className={`card p-4 sm:p-5 ${className}`}>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-2.5">
          {Icon && <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-ink text-white"><Icon className="h-4 w-4" /></div>}
          <div>
            <h2 className="font-display text-base font-bold text-ink">{title}</h2>
            {subtitle && <p className="mt-0.5 max-w-2xl text-xs leading-relaxed text-muted">{subtitle}</p>}
          </div>
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Live operations                                                     */
/* ------------------------------------------------------------------ */

function LiftOpsRow({ lift, reload, toast }) {
  const [runs, setRuns] = useState(String(lift.active_runs_count));
  const [busy, setBusy] = useState(false);
  useEffect(() => { setRuns(String(lift.active_runs_count)); }, [lift.active_runs_count]);

  const changeStatus = async (status) => {
    setBusy(true);
    try {
      await api.admin.setLiftStatus(lift.id, { status, active_runs_count: Number(runs) });
      toast.push(`${lift.name} set to ${STATUS_LABELS[status]}. Board forecasts and closure overflow recalculated.`, 'success');
      await reload();
    } catch (error) {
      toast.push(error?.message || 'Could not update lift status.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const saveRuns = async () => {
    setBusy(true);
    try {
      await api.admin.setLiftStatus(lift.id, { status: lift.status, active_runs_count: Number(runs) });
      toast.push(`${lift.name}: ${runs} of ${lift.total_runs_count} runs open.`, 'success');
      await reload();
    } catch (error) {
      toast.push(error?.message || 'Could not update active runs.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-testid={`ops-row-${lift.id}`} className="flex flex-col gap-3 py-3.5 lg:flex-row lg:items-center lg:justify-between">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-bold text-ink">{lift.name}</span>
          <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
            lift.status === 'open' ? 'bg-walkon text-walkontext' : lift.status === 'hold' ? 'bg-modfill text-modtext' : 'bg-peakfill text-peaktext'
          }`}>{STATUS_LABELS[lift.status]}</span>
        </div>
        <div className="mt-0.5 text-xs text-muted">
          <span className="font-mono">{lift.id}</span> · {Number(lift.uphill_capacity_per_hour).toLocaleString()}/hr · {lift.vertical_feet} ft vert · {lift.state?.displayed_wait_minutes ?? 0} min shown
          {lift.state?.last_live_reading_at ? ` · live ${formatRelativeTime(lift.state.last_live_reading_at)}` : ' · forecast'}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1.5">
          <label htmlFor={`runs-${lift.id}`} className="text-[11px] font-semibold text-muted">Open runs</label>
          <input
            id={`runs-${lift.id}`}
            data-testid={`runs-input-${lift.id}`}
            type="number"
            min="0"
            max={Math.max(lift.total_runs_count, 0)}
            value={runs}
            onChange={(event) => setRuns(event.target.value)}
            className="h-9 w-16 rounded-xl border border-line bg-white px-2 text-center text-sm font-semibold text-ink"
          />
          <span className="text-xs text-muted">/ {lift.total_runs_count}</span>
          <button type="button" data-testid={`runs-save-${lift.id}`} disabled={busy} onClick={saveRuns} className="rounded-full border border-line bg-white px-2.5 py-1.5 text-[11px] font-semibold text-ink hover:bg-canvas disabled:opacity-50">Save</button>
        </div>
        <div className="inline-flex overflow-hidden rounded-full border border-line bg-white">
          {LIFT_STATUSES.map((status) => (
            <button
              key={status}
              type="button"
              data-testid={`status-${lift.id}-${status}`}
              disabled={busy}
              onClick={() => changeStatus(status)}
              className={`px-2.5 py-1.5 text-[11px] font-semibold transition ${
                lift.status === status ? 'bg-ink text-white' : 'text-muted hover:bg-canvas hover:text-ink'
              }`}
            >
              {STATUS_LABELS[status]}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function OperationsTab({ detail, reload, toast }) {
  const resortId = detail.resort.id;
  const [snow, setSnow] = useState({
    new_snow_24h_inches: detail.snow.new_snow_24h_inches,
    base_depth_inches: detail.snow.base_depth_inches,
    surface_condition: detail.snow.surface_condition,
    wind_mph: detail.snow.wind_mph,
    demand_multiplier: detail.snow.demand_multiplier,
  });
  const [snowBusy, setSnowBusy] = useState(false);

  useEffect(() => {
    setSnow({
      new_snow_24h_inches: detail.snow.new_snow_24h_inches,
      base_depth_inches: detail.snow.base_depth_inches,
      surface_condition: detail.snow.surface_condition,
      wind_mph: detail.snow.wind_mph,
      demand_multiplier: detail.snow.demand_multiplier,
    });
  }, [detail.resort.id, detail.snow.recorded_date, detail.snow.new_snow_24h_inches, detail.snow.base_depth_inches, detail.snow.wind_mph, detail.snow.surface_condition, detail.snow.demand_multiplier]);

  const openLifts = detail.lifts.filter((lift) => lift.status === 'open');
  const avgWait = openLifts.length ? Math.round(openLifts.reduce((sum, lift) => sum + Number(lift.state?.displayed_wait_minutes || 0), 0) / openLifts.length) : 0;
  const activeSponsors = detail.sponsors.filter((sponsor) => sponsor.is_active).length;

  const updateSnow = async (event) => {
    event.preventDefault();
    setSnowBusy(true);
    try {
      await api.admin.updateSnow(resortId, {
        new_snow_24h_inches: Number(snow.new_snow_24h_inches),
        base_depth_inches: Number(snow.base_depth_inches),
        surface_condition: snow.surface_condition,
        wind_mph: Number(snow.wind_mph),
        demand_multiplier: Number(snow.demand_multiplier),
      });
      toast.push('Snow conditions updated. Forecasts and closure-overflow wait times recalculated.', 'success');
      await reload();
    } catch (error) {
      toast.push(error?.message || 'Could not update snow conditions.', 'error');
    } finally {
      setSnowBusy(false);
    }
  };

  return (
    <div className="space-y-4" data-testid="operations-tab">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="card p-4"><div className="text-[11px] font-bold uppercase tracking-wide text-muted">Avg wait · open lifts</div><div className="mt-1 font-display text-3xl font-bold text-ink">{avgWait} <span className="text-base font-semibold text-muted">min</span></div></div>
        <div className="card p-4"><div className="text-[11px] font-bold uppercase tracking-wide text-muted">Open lifts</div><div className="mt-1 font-display text-3xl font-bold text-ink">{openLifts.length} <span className="text-base font-semibold text-muted">/ {detail.lifts.length}</span></div></div>
        <div className="card p-4"><div className="text-[11px] font-bold uppercase tracking-wide text-muted">24h new snow</div><div className="mt-1 font-display text-3xl font-bold text-ink">{detail.snow.new_snow_24h_inches}<span className="text-base font-semibold text-muted"> in</span></div></div>
        <div className="card p-4"><div className="text-[11px] font-bold uppercase tracking-wide text-muted">Active sponsors</div><div className="mt-1 font-display text-3xl font-bold text-ink">{activeSponsors}</div></div>
      </div>

      <Card icon={Gauge} title="Live Mountain Operations Console" subtitle="One-click status changes, active run edits, and snow updates immediately recalculate the board and closure-overflow propagation.">
        <div className="divide-y divide-line">
          {detail.lifts.length === 0 ? (
            <p className="py-4 text-sm text-muted">No lifts yet. Add one from the Lifts &amp; Geofences tab.</p>
          ) : detail.lifts.map((lift) => (
            <LiftOpsRow key={lift.id} lift={lift} reload={reload} toast={toast} />
          ))}
        </div>
      </Card>

      <Card icon={Snowflake} title="Snow & Condition Report" subtitle="Updates the latest snow_conditions row for this resort and recalculates every lift, including powder-day demand boosts.">
        <form onSubmit={updateSnow} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Field label="24h new snow (in)">
            <input data-testid="snow-new" type="number" step="0.1" min="0" value={snow.new_snow_24h_inches} onChange={(event) => setSnow((prev) => ({ ...prev, new_snow_24h_inches: event.target.value }))} className={inputClass} />
          </Field>
          <Field label="Base depth (in)">
            <input data-testid="snow-base" type="number" min="0" value={snow.base_depth_inches} onChange={(event) => setSnow((prev) => ({ ...prev, base_depth_inches: event.target.value }))} className={inputClass} />
          </Field>
          <Field label="Surface condition">
            <input data-testid="snow-surface" value={snow.surface_condition} onChange={(event) => setSnow((prev) => ({ ...prev, surface_condition: event.target.value }))} className={inputClass} />
          </Field>
          <Field label="Wind (mph)">
            <input data-testid="snow-wind" type="number" min="0" value={snow.wind_mph} onChange={(event) => setSnow((prev) => ({ ...prev, wind_mph: event.target.value }))} className={inputClass} />
          </Field>
          <Field label="Demand multiplier">
            <input data-testid="snow-demand" type="number" step="0.05" min="0.5" max="3" value={snow.demand_multiplier} onChange={(event) => setSnow((prev) => ({ ...prev, demand_multiplier: event.target.value }))} className={inputClass} />
          </Field>
          <div className="sm:col-span-2 lg:col-span-5 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-muted">Recorded {detail.snow.recorded_date} · powder boost applies automatically at 6+ inches.</span>
            <button type="submit" data-testid="snow-update-submit" disabled={snowBusy} className="inline-flex items-center gap-2 rounded-full bg-ink px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50">
              {snowBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Update snow &amp; recalculate
            </button>
          </div>
        </form>
      </Card>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Lifts, curves, geofences                                            */
/* ------------------------------------------------------------------ */

const BLANK_LIFT = {
  newId: '', name: '', lift_type: 'high_speed_quad', status: 'open', active_runs_count: 2, total_runs_count: 3,
  terrain_difficulty: ['green', 'blue'], snowboard_friendly: true, traverse_warning: '',
  vertical_feet: 800, ride_time_minutes: 6, uphill_capacity_per_hour: 1600, adjacent_overflow_lift_ids: [],
};
const EMPTY_ZONES = { queue_entry_geofence: null, chair_load_geofence: null, top_unload_geofence: null };

function curvesToMap(curves) {
  const map = {};
  for (const day of DAYS) {
    map[day] = Array.from({ length: 24 }, (_, hour) => {
      const row = (curves || []).find((curve) => curve.day_type === day && Number(curve.hour_local) === hour);
      return row ? Number(row.baseline_wait_minutes) : 0;
    });
  }
  return map;
}

function liftToForm(lift) {
  return {
    newId: '',
    name: lift.name,
    lift_type: lift.lift_type,
    status: lift.status,
    active_runs_count: lift.active_runs_count,
    total_runs_count: lift.total_runs_count,
    terrain_difficulty: [...(lift.terrain_difficulty || [])],
    snowboard_friendly: Boolean(lift.snowboard_friendly),
    traverse_warning: lift.traverse_warning || '',
    vertical_feet: lift.vertical_feet,
    ride_time_minutes: lift.ride_time_minutes,
    uphill_capacity_per_hour: lift.uphill_capacity_per_hour,
    adjacent_overflow_lift_ids: [...(lift.adjacent_overflow_lift_ids || [])],
  };
}

function LiftsTab({ detail, reload, toast }) {
  const resortId = detail.resort.id;
  const initialLift = detail.lifts[0] || null;
  const [selectedId, setSelectedId] = useState(initialLift ? initialLift.id : '__new__');
  const [form, setForm] = useState(() => (initialLift ? liftToForm(initialLift) : { ...BLANK_LIFT }));
  const [zoneValues, setZoneValues] = useState(() => (initialLift ? {
    queue_entry_geofence: initialLift.queue_entry_geofence,
    chair_load_geofence: initialLift.chair_load_geofence,
    top_unload_geofence: initialLift.top_unload_geofence,
  } : { ...EMPTY_ZONES }));
  const [activeZone, setActiveZone] = useState('queue_entry_geofence');
  const [curveDay, setCurveDay] = useState('weekday');
  const [curveValues, setCurveValues] = useState(() => curvesToMap(initialLift?.curves || []));
  const [saving, setSaving] = useState(false);
  const [curveBusy, setCurveBusy] = useState(false);
  const [error, setError] = useState(null);

  const isNew = selectedId === '__new__';
  const selectedLift = detail.lifts.find((lift) => lift.id === selectedId) || null;
  const mapCenter = useMemo(() => geometryCentroid(detail.resort.perimeter_polygon) || { lat: 47.4458, lng: -121.426 }, [detail.resort.perimeter_polygon]);

  const applyLift = (lift) => {
    setError(null);
    setActiveZone('queue_entry_geofence');
    if (!lift) {
      setSelectedId('__new__');
      setForm({ ...BLANK_LIFT, terrain_difficulty: ['green', 'blue'], adjacent_overflow_lift_ids: [] });
      setZoneValues({ ...EMPTY_ZONES });
      setCurveValues(curvesToMap([]));
      return;
    }
    setSelectedId(lift.id);
    setForm(liftToForm(lift));
    setZoneValues({
      queue_entry_geofence: lift.queue_entry_geofence,
      chair_load_geofence: lift.chair_load_geofence,
      top_unload_geofence: lift.top_unload_geofence,
    });
    setCurveValues(curvesToMap(lift.curves || []));
  };

  const zoneDefs = useMemo(() => [
    { key: 'perimeter', label: 'Resort Perimeter', color: '#0F172A', allowMulti: true, value: detail.resort.perimeter_polygon },
    { key: 'queue_entry_geofence', label: 'Queue Entry (amber)', color: '#D97706', value: zoneValues.queue_entry_geofence },
    { key: 'chair_load_geofence', label: 'Chair Load (green)', color: '#16A34A', value: zoneValues.chair_load_geofence },
    { key: 'top_unload_geofence', label: 'Top Unload (blue)', color: '#2563EB', value: zoneValues.top_unload_geofence },
  ], [detail.resort.perimeter_polygon, zoneValues]);

  const handleZoneChange = async (key, geometry) => {
    if (key === 'perimeter') {
      try {
        await api.admin.updateResort(resortId, { perimeter_polygon: geometry });
        toast.push('Resort perimeter updated.', 'success');
        await reload();
      } catch (updateError) {
        toast.push(updateError?.message || 'Could not update perimeter.', 'error');
      }
      return;
    }
    setZoneValues((previous) => ({ ...previous, [key]: geometry }));
  };

  const handleZoneSave = async (key) => {
    if (key === 'perimeter' || !selectedLift) return;
    try {
      await api.admin.updateLift(selectedLift.id, { [key]: zoneValues[key] });
      toast.push(`${key.replaceAll('_', ' ')} saved.`, 'success');
      const nextDetail = await reload();
      const updated = nextDetail.lifts.find((lift) => lift.id === selectedLift.id);
      if (updated) {
        setZoneValues({
          queue_entry_geofence: updated.queue_entry_geofence,
          chair_load_geofence: updated.chair_load_geofence,
          top_unload_geofence: updated.top_unload_geofence,
        });
      }
    } catch (zoneError) {
      toast.push(zoneError?.message || 'Could not save geofence.', 'error');
    }
  };

  const updateForm = (key, value) => setForm((previous) => ({ ...previous, [key]: value }));

  const toggleTerrain = (value) => setForm((previous) => ({
    ...previous,
    terrain_difficulty: previous.terrain_difficulty.includes(value)
      ? previous.terrain_difficulty.filter((item) => item !== value)
      : [...previous.terrain_difficulty, value],
  }));

  const toggleOverflow = (id) => setForm((previous) => ({
    ...previous,
    adjacent_overflow_lift_ids: previous.adjacent_overflow_lift_ids.includes(id)
      ? previous.adjacent_overflow_lift_ids.filter((item) => item !== id)
      : [...previous.adjacent_overflow_lift_ids, id],
  }));

  const saveLift = async (event) => {
    event.preventDefault();
    setError(null);
    if (!form.name.trim()) { setError('Lift name is required.'); return; }
    const missing = Object.entries(zoneValues).filter(([, value]) => !value).map(([key]) => key.replaceAll('_', ' '));
    if (missing.length > 0) { setError(`Draw, paste, or drag all three lift geofences first. Missing: ${missing.join(', ')}.`); return; }
    setSaving(true);
    try {
      const payload = {
        ...(isNew && form.newId.trim() ? { id: form.newId.trim() } : {}),
        name: form.name.trim(),
        lift_type: form.lift_type,
        status: form.status,
        active_runs_count: Number(form.active_runs_count),
        total_runs_count: Number(form.total_runs_count),
        terrain_difficulty: form.terrain_difficulty,
        snowboard_friendly: Boolean(form.snowboard_friendly),
        traverse_warning: form.traverse_warning.trim() || null,
        vertical_feet: Number(form.vertical_feet),
        ride_time_minutes: Number(form.ride_time_minutes),
        uphill_capacity_per_hour: Number(form.uphill_capacity_per_hour),
        adjacent_overflow_lift_ids: form.adjacent_overflow_lift_ids,
        ...zoneValues,
      };
      const saved = isNew ? await api.admin.createLift(resortId, payload) : await api.admin.updateLift(selectedId, payload);
      toast.push(isNew ? `Created ${saved.name}. Generate or save historical curves below.` : `Updated ${saved.name}. Forecasts recalculated.`, 'success');
      const nextDetail = await reload();
      const updated = nextDetail.lifts.find((lift) => lift.id === saved.id);
      if (updated) applyLift(updated);
    } catch (saveError) {
      setError(saveError?.message || 'Could not save the lift.');
    } finally {
      setSaving(false);
    }
  };

  const deleteLift = async () => {
    if (!selectedLift) return;
    if (!window.confirm(`Delete ${selectedLift.name}? Its curves, wait states, and observations will be removed.`)) return;
    try {
      await api.admin.deleteLift(selectedLift.id);
      toast.push(`Deleted ${selectedLift.name}.`, 'info');
      const nextDetail = await reload();
      applyLift(nextDetail.lifts[0] || null);
    } catch (deleteError) {
      toast.push(deleteError?.message || 'Could not delete lift.', 'error');
    }
  };

  const saveCurves = async () => {
    if (!selectedLift) return;
    setCurveBusy(true);
    try {
      const curves = [];
      for (const day of DAYS) {
        for (let hour = 0; hour < 24; hour += 1) {
          curves.push({ day_type: day, hour_local: hour, baseline_wait_minutes: Number(curveValues[day][hour]) || 0, powder_day_multiplier: 1.35 });
        }
      }
      await api.admin.saveCurves(selectedLift.id, { curves });
      toast.push(`Saved ${curves.length} historical curve rows for ${selectedLift.name}.`, 'success');
      const nextDetail = await reload();
      const updated = nextDetail.lifts.find((lift) => lift.id === selectedLift.id);
      if (updated) setCurveValues(curvesToMap(updated.curves || []));
    } catch (curveError) {
      toast.push(curveError?.message || 'Could not save curves.', 'error');
    } finally {
      setCurveBusy(false);
    }
  };

  const generateCurves = async () => {
    if (!selectedLift) return;
    setCurveBusy(true);
    try {
      await api.admin.saveCurves(selectedLift.id, { generate_default: true });
      toast.push(`Generated a capacity-based 24-hour curve for ${selectedLift.name} (weekday, weekend, holiday).`, 'success');
      const nextDetail = await reload();
      const updated = nextDetail.lifts.find((lift) => lift.id === selectedLift.id);
      if (updated) setCurveValues(curvesToMap(updated.curves || []));
    } catch (curveError) {
      toast.push(curveError?.message || 'Could not generate curves.', 'error');
    } finally {
      setCurveBusy(false);
    }
  };

  const otherLifts = detail.lifts.filter((lift) => lift.id !== selectedId);

  return (
    <div className="space-y-4" data-testid="lifts-tab">
      <Card icon={Radio} title="Lifts on this mountain" subtitle="Pick a lift to edit its fields, three checkpoint geofences, and 24-hour historical wait curves.">
        <div className="flex flex-wrap gap-2">
          {detail.lifts.map((lift) => (
            <button
              key={lift.id}
              type="button"
              data-testid={`lift-select-${lift.id}`}
              onClick={() => applyLift(lift)}
              className={`rounded-2xl border px-3.5 py-2.5 text-left transition ${
                selectedId === lift.id ? 'border-skyborder bg-skyfill text-skytext' : 'border-line bg-white text-ink hover:border-skyborder'
              }`}
            >
              <span className="block text-sm font-bold">{lift.name}</span>
              <span className="mt-0.5 block text-[11px] font-medium text-muted">{lift.status.replace('_', ' ')} · {lift.uphill_capacity_per_hour}/hr · {lift.vertical_feet} ft</span>
            </button>
          ))}
          <button
            type="button"
            data-testid="lift-new-button"
            onClick={() => applyLift(null)}
            className={`inline-flex items-center gap-1.5 rounded-2xl border border-dashed px-3.5 py-2.5 text-sm font-bold transition ${
              isNew ? 'border-skyborder bg-skyfill text-skytext' : 'border-line bg-white text-muted hover:border-skyborder hover:text-ink'
            }`}
          >
            <Plus className="h-4 w-4" /> New lift
          </button>
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-5">
        <Card icon={Save} title={isNew ? 'New lift configuration' : `Edit ${selectedLift?.name || 'lift'}`} subtitle="Capacity, vertical, ride time, terrain, avalanche of overflow demand, and snowboard notes." className="xl:col-span-2">
          <form onSubmit={saveLift} className="space-y-3">
            {isNew && (
              <Field label="Lift ID (optional)" hint="Generated from resort + name when blank. Lowercase letters, numbers, and hyphens.">
                <input data-testid="lift-id" value={form.newId} onChange={(event) => updateForm('newId', event.target.value)} placeholder="my-resort-north-express" className={inputClass} />
              </Field>
            )}
            <Field label="Lift name">
              <input data-testid="lift-name" required value={form.name} onChange={(event) => updateForm('name', event.target.value)} className={inputClass} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Lift type">
                <select data-testid="lift-type" value={form.lift_type} onChange={(event) => updateForm('lift_type', event.target.value)} className={inputClass}>
                  {LIFT_TYPES.map((type) => <option key={type} value={type}>{LIFT_TYPE_LABELS[type]}</option>)}
                </select>
              </Field>
              <Field label="Status">
                <select data-testid="lift-status" value={form.status} onChange={(event) => updateForm('status', event.target.value)} className={inputClass}>
                  {LIFT_STATUSES.map((status) => <option key={status} value={status}>{STATUS_LABELS[status]}</option>)}
                </select>
              </Field>
              <Field label="Active runs">
                <input data-testid="lift-active-runs" type="number" min="0" value={form.active_runs_count} onChange={(event) => updateForm('active_runs_count', event.target.value)} className={inputClass} />
              </Field>
              <Field label="Total runs">
                <input data-testid="lift-total-runs" type="number" min="0" value={form.total_runs_count} onChange={(event) => updateForm('total_runs_count', event.target.value)} className={inputClass} />
              </Field>
              <Field label="Uphill capacity / hour">
                <input data-testid="lift-capacity" type="number" min="1" value={form.uphill_capacity_per_hour} onChange={(event) => updateForm('uphill_capacity_per_hour', event.target.value)} className={inputClass} />
              </Field>
              <Field label="Vertical feet">
                <input data-testid="lift-vertical" type="number" min="0" value={form.vertical_feet} onChange={(event) => updateForm('vertical_feet', event.target.value)} className={inputClass} />
              </Field>
              <Field label="Ride time (minutes)">
                <input data-testid="lift-ride-time" type="number" step="0.1" min="0.5" value={form.ride_time_minutes} onChange={(event) => updateForm('ride_time_minutes', event.target.value)} className={inputClass} />
              </Field>
              <Field label="Snowboard friendly">
                <select data-testid="lift-snowboard-friendly" value={form.snowboard_friendly ? 'true' : 'false'} onChange={(event) => updateForm('snowboard_friendly', event.target.value === 'true')} className={inputClass}>
                  <option value="true">Yes</option>
                  <option value="false">No</option>
                </select>
              </Field>
            </div>
            <div>
              <div className="text-xs font-bold text-ink">Terrain difficulty</div>
              <div className="mt-1.5 flex flex-wrap gap-2">
                {TERRARIANS.map((terrain) => (
                  <label key={terrain} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-2.5 py-1.5 text-xs font-semibold capitalize text-ink">
                    <input type="checkbox" data-testid={`lift-terrain-${terrain}`} checked={form.terrain_difficulty.includes(terrain)} onChange={() => toggleTerrain(terrain)} className="h-3.5 w-3.5 accent-[#0F172A]" />
                    {terrain.replace('_', ' ')}
                  </label>
                ))}
              </div>
            </div>
            <Field label="Traverse warning (snowboard mode)" hint="Shown as an amber warning on the board when Snowboard mode is active.">
              <input data-testid="lift-traverse-warning" value={form.traverse_warning} onChange={(event) => updateForm('traverse_warning', event.target.value)} placeholder="Flat cat-track return to base" className={inputClass} />
            </Field>
            <div>
              <div className="text-xs font-bold text-ink">Adjacent overflow lifts</div>
              <p className="mt-0.5 text-[11px] text-muted">When this lift is closed, held, or on wind hold, its displaced demand propagates to these checked lifts weighted by capacity ratio.</p>
              <div className="mt-1.5 flex flex-wrap gap-2">
                {otherLifts.length === 0 ? (
                  <span className="text-[11px] text-muted">No other lifts in this resort yet.</span>
                ) : otherLifts.map((lift) => (
                  <label key={lift.id} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-2.5 py-1.5 text-xs font-semibold text-ink">
                    <input type="checkbox" data-testid={`lift-overflow-${lift.id}`} checked={form.adjacent_overflow_lift_ids.includes(lift.id)} onChange={() => toggleOverflow(lift.id)} className="h-3.5 w-3.5 accent-[#0F172A]" />
                    {lift.name}
                  </label>
                ))}
              </div>
            </div>
            {error && <div role="alert" data-testid="lift-form-error" className="rounded-xl border border-red-200 bg-peakfill px-3 py-2 text-xs font-semibold text-peaktext">{error}</div>}
            <div className="flex flex-wrap items-center gap-2">
              <button type="submit" data-testid="lift-save-button" disabled={saving} className="inline-flex items-center gap-2 rounded-full bg-ink px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50">
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                {isNew ? 'Create lift' : 'Save lift'}
              </button>
              {!isNew && (
                <button type="button" data-testid="lift-delete-button" onClick={deleteLift} className="inline-flex items-center gap-1.5 rounded-full border border-red-200 bg-white px-4 py-2.5 text-sm font-semibold text-peaktext hover:bg-peakfill/50">
                  <Trash2 className="h-4 w-4" /> Delete lift
                </button>
              )}
            </div>
          </form>
        </Card>

        <div className="space-y-4 xl:col-span-3">
          <Card icon={Radio} title="Interactive lift geofence drawer" subtitle="Queue entry is amber, chair load is green, and top unload is blue. Click a zone tab, draw or paste GeoJSON, or drag vertices. Saving the lift persists all three zones.">
            <MapZoneEditor
              zones={zoneDefs}
              activeKey={activeZone}
              onActiveKeyChange={setActiveZone}
              onZoneChange={handleZoneChange}
              center={mapCenter}
              zoom={15}
              height={400}
            />
            {!isNew && activeZone !== 'perimeter' && (
              <div className="mt-3 flex justify-end">
                <button type="button" onClick={() => handleZoneSave(activeZone)} className="rounded-full border border-line bg-white px-3.5 py-2 text-xs font-semibold text-ink hover:bg-canvas">
                  Save active geofence now
                </button>
              </div>
            )}
          </Card>

          <Card icon={Gauge} title="Historical wait curve configurator" subtitle={isNew ? 'Save the lift first, then configure its 24-hour weekday, weekend, and holiday baselines.' : 'Editable 24-hour baselines. Forecast = curve × snow demand × powder boost + closure overflow.'}>
            {isNew ? (
              <p className="rounded-xl border border-dashed border-line bg-canvas/60 px-3 py-4 text-sm text-muted">Curves become available after the lift is created.</p>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex rounded-full border border-line bg-white p-1">
                    {DAYS.map((day) => (
                      <button key={day} type="button" data-testid={`curve-day-${day}`} onClick={() => setCurveDay(day)} className={`rounded-full px-3 py-1.5 text-xs font-semibold capitalize ${curveDay === day ? 'bg-ink text-white' : 'text-muted hover:text-ink'}`}>
                        {day}
                      </button>
                    ))}
                  </div>
                  <button type="button" data-testid="generate-default-curves" disabled={curveBusy} onClick={generateCurves} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-3.5 py-2 text-xs font-semibold text-ink hover:bg-canvas disabled:opacity-50">
                    {curveBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                    Generate Default Curve from Capacity
                  </button>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                  {Array.from({ length: 24 }, (_, hour) => (
                    <label key={hour} className="flex items-center gap-2 rounded-xl border border-line bg-canvas/50 px-2.5 py-2 text-xs font-semibold text-muted">
                      <span className="w-12 shrink-0">{String(hour).padStart(2, '0')}:00</span>
                      <input
                        type="number"
                        min="0"
                        max="180"
                        data-testid={`curve-input-${hour}`}
                        value={curveValues[curveDay]?.[hour] ?? 0}
                        onChange={(event) => setCurveValues((previous) => ({
                          ...previous,
                          [curveDay]: previous[curveDay].map((value, index) => (index === hour ? event.target.value : value)),
                        }))}
                        className="h-8 w-full rounded-lg border border-line bg-white px-2 text-right text-sm font-bold text-ink focus:border-skyborder focus:outline-none"
                      />
                      <span className="shrink-0 text-[10px]">min</span>
                    </label>
                  ))}
                </div>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-muted">Powder-day multiplier defaults to 1.35 and snow demand is applied on top of these baselines.</span>
                  <button type="button" data-testid="save-curves-button" disabled={curveBusy} onClick={saveCurves} className="inline-flex items-center gap-2 rounded-full bg-ink px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50">
                    {curveBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                    Save historical curves
                  </button>
                </div>
              </>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Ski-school QR seed tokens                                           */
/* ------------------------------------------------------------------ */

function SeedsTab({ resortId, toast }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [groupLabel, setGroupLabel] = useState('');
  const [tokenCode, setTokenCode] = useState('');
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const result = await api.admin.seedTokens(resortId);
      setData(result);
    } catch (loadError) {
      setError(loadError?.message || 'Could not load seed tokens.');
    } finally {
      setLoading(false);
    }
  }, [resortId]);

  useEffect(() => { load(); }, [load]);

  const createToken = async (event) => {
    event.preventDefault();
    if (!groupLabel.trim()) { setError('Group label is required (for example, "Alpental Ski School").'); return; }
    setCreating(true);
    setError(null);
    try {
      const payload = { group_label: groupLabel.trim(), ...(tokenCode.trim() ? { token_code: tokenCode.trim() } : {}) };
      const result = await api.admin.createSeedToken(resortId, payload);
      toast.push(`Created seed campaign ${result.token.token_code}. QR code ready.`, 'success');
      setGroupLabel('');
      setTokenCode('');
      await load();
    } catch (createError) {
      setError(createError?.message || 'Could not create seed token.');
    } finally {
      setCreating(false);
    }
  };

  const toggleToken = async (token) => {
    try {
      await api.admin.updateSeedToken(token.id, { is_active: !token.is_active });
      toast.push(`${token.token_code} ${token.is_active ? 'paused' : 'reactivated'}.`, 'info');
      await load();
    } catch (toggleError) {
      toast.push(toggleError?.message || 'Could not update token.', 'error');
    }
  };

  const deleteToken = async (token) => {
    if (!window.confirm(`Delete seed campaign ${token.token_code}? Existing QR codes will stop validating.`)) return;
    try {
      await api.admin.deleteSeedToken(token.id);
      toast.push(`Deleted ${token.token_code}.`, 'info');
      await load();
    } catch (deleteError) {
      toast.push(deleteError?.message || 'Could not delete token.', 'error');
    }
  };

  if (loading) return <div className="card flex justify-center py-12"><Loader2 className="h-5 w-5 animate-spin text-muted" /></div>;

  return (
    <div className="space-y-4" data-testid="seeds-tab">
      {error && <div role="alert" className="rounded-2xl border border-red-200 bg-peakfill px-4 py-3 text-sm font-semibold text-peaktext">{error}</div>}
      <Card icon={QrCode} title="Ski School Seed & QR Code Manager" subtitle="Instructors share a QR link (/?seed_token=CODE). Riders validate once, then their zero-PII passive checkpoints tag anonymously to the campaign. No rider identity is attached.">
        <form onSubmit={createToken} className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label="Group label" className="sm:col-span-1">
            <input data-testid="token-group-label" value={groupLabel} onChange={(event) => setGroupLabel(event.target.value)} placeholder="Alpental Ski School" className={inputClass} />
          </Field>
          <Field label="Custom token code (optional)" hint="Letters, numbers, and hyphens. Generated when blank.">
            <input data-testid="token-code" value={tokenCode} onChange={(event) => setTokenCode(event.target.value.toUpperCase())} placeholder="ALP-SCHOOL-26" className={inputClass} />
          </Field>
          <div className="flex items-end">
            <button type="submit" data-testid="create-token-submit" disabled={creating} className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-full bg-ink px-4 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50">
              {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
              Create QR campaign
            </button>
          </div>
        </form>

        <div className="mt-4 rounded-2xl border border-line bg-canvas/60 p-3">
          <div className="text-[11px] font-bold uppercase tracking-wide text-muted">Anonymous seed observations by lift</div>
          <div className="mt-2 flex flex-wrap gap-2">
            {(data?.lifts || []).map((lift) => (
              <span key={lift.id} data-testid={`seed-lift-count-${lift.id}`} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-2.5 py-1.5 text-xs font-semibold text-ink">
                {lift.name} <span className="rounded-full bg-skyfill px-1.5 py-0.5 text-[10px] font-bold text-skytext">{data?.lift_counts?.[lift.id] || 0}</span>
              </span>
            ))}
          </div>
        </div>
      </Card>

      {(data?.tokens || []).length === 0 ? (
        <div className="card p-10 text-center text-sm text-muted">No ski-school seed campaigns yet. Create one above to generate a printable QR code.</div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {data.tokens.map((token) => (
            <article key={token.id} data-testid={`seed-token-${token.id}`} className={`card p-4 sm:p-5 ${token.is_active ? '' : 'bg-canvas/60'}`}>
              <div className="flex flex-col gap-4 sm:flex-row">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-display text-lg font-bold text-ink">{token.group_label}</h3>
                    <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${token.is_active ? 'bg-walkon text-walkontext' : 'bg-peakfill text-peaktext'}`}>{token.is_active ? 'Active' : 'Paused'}</span>
                  </div>
                  <div className="mt-1 font-mono text-sm font-bold text-skytext">{token.token_code}</div>
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <div className="rounded-xl border border-line bg-canvas/60 p-2.5">
                      <div className="text-[10px] font-bold uppercase tracking-wide text-muted">QR activations</div>
                      <div data-testid={`token-activations-${token.id}`} className="mt-0.5 text-xl font-bold tabular-nums text-ink">{token.activation_count}</div>
                    </div>
                    <div className="rounded-xl border border-line bg-canvas/60 p-2.5">
                      <div className="text-[10px] font-bold uppercase tracking-wide text-muted">Seed observations</div>
                      <div data-testid={`token-observations-${token.id}`} className="mt-0.5 text-xl font-bold tabular-nums text-ink">{token.observations_count}</div>
                    </div>
                  </div>
                  <p className="mt-3 text-[11px] leading-relaxed text-muted">
                    Printed QR opens <span className="font-mono">/?seed_token={token.token_code}</span>. Activations increment once per browser visit; outbound checkpoint observations use source <span className="font-mono">instructor_seed</span> with zero personal data.
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" data-testid={`token-toggle-${token.id}`} onClick={() => toggleToken(token)} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-3 py-1.5 text-xs font-semibold text-ink hover:bg-canvas">
                      {token.is_active ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                      {token.is_active ? 'Pause' : 'Resume'}
                    </button>
                    <button type="button" data-testid={`token-delete-${token.id}`} onClick={() => deleteToken(token)} className="inline-flex items-center gap-1.5 rounded-full border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-peaktext hover:bg-peakfill/40">
                      <Trash2 className="h-3.5 w-3.5" /> Delete
                    </button>
                  </div>
                </div>
                <div className="w-full shrink-0 sm:w-[204px]">
                  <QrCodeCard token={token} />
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Peak-hour sponsors                                                  */
/* ------------------------------------------------------------------ */

const BLANK_SPONSOR = {
  business_name: '', category: 'lodge_dining', headline: '', offer_details: '', cta_text: 'Learn more',
  cta_url: 'https://example.com/offer', trigger_min_wait_minutes: 15, active_start_hour: 11, active_end_hour: 14, is_active: true,
};

function SponsorsTab({ resortId, toast }) {
  const [sponsors, setSponsors] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [form, setForm] = useState({ ...BLANK_SPONSOR });
  const [editingId, setEditingId] = useState(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const data = await api.admin.sponsors(resortId);
      setSponsors(data.sponsors || []);
    } catch (loadError) {
      setError(loadError?.message || 'Could not load sponsors.');
    } finally {
      setLoading(false);
    }
  }, [resortId]);

  useEffect(() => { load(); }, [load]);

  const updateForm = (key, value) => setForm((previous) => ({ ...previous, [key]: value }));

  const resetForm = () => { setForm({ ...BLANK_SPONSOR }); setEditingId(null); };

  const startEdit = (sponsor) => {
    setEditingId(sponsor.id);
    setForm({
      business_name: sponsor.business_name,
      category: sponsor.category,
      headline: sponsor.headline,
      offer_details: sponsor.offer_details || '',
      cta_text: sponsor.cta_text || 'Learn more',
      cta_url: sponsor.cta_url,
      trigger_min_wait_minutes: sponsor.trigger_min_wait_minutes,
      active_start_hour: sponsor.active_start_hour,
      active_end_hour: sponsor.active_end_hour,
      is_active: Boolean(sponsor.is_active),
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const submit = async (event) => {
    event.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const payload = {
        business_name: form.business_name.trim(),
        category: form.category,
        headline: form.headline.trim(),
        offer_details: form.offer_details.trim(),
        cta_text: form.cta_text.trim() || 'Learn more',
        cta_url: form.cta_url.trim(),
        trigger_min_wait_minutes: Number(form.trigger_min_wait_minutes),
        active_start_hour: Number(form.active_start_hour),
        active_end_hour: Number(form.active_end_hour),
        is_active: Boolean(form.is_active),
      };
      if (editingId) {
        await api.admin.updateSponsor(editingId, payload);
        toast.push(`Updated ${payload.business_name}.`, 'success');
      } else {
        await api.admin.createSponsor(resortId, payload);
        toast.push(`Created campaign for ${payload.business_name}.`, 'success');
      }
      resetForm();
      await load();
    } catch (saveError) {
      setError(saveError?.message || 'Could not save sponsor campaign.');
    } finally {
      setSaving(false);
    }
  };

  const toggleSponsor = async (sponsor) => {
    try {
      await api.admin.updateSponsor(sponsor.id, { is_active: !sponsor.is_active });
      toast.push(`${sponsor.business_name} ${sponsor.is_active ? 'paused' : 'resumed'}.`, 'info');
      await load();
    } catch (toggleError) {
      toast.push(toggleError?.message || 'Could not update sponsor.', 'error');
    }
  };

  const deleteSponsor = async (sponsor) => {
    if (!window.confirm(`Delete sponsor campaign for ${sponsor.business_name}?`)) return;
    try {
      await api.admin.deleteSponsor(sponsor.id);
      toast.push(`Deleted ${sponsor.business_name}.`, 'info');
      if (editingId === sponsor.id) resetForm();
      await load();
    } catch (deleteError) {
      toast.push(deleteError?.message || 'Could not delete sponsor.', 'error');
    }
  };

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-5" data-testid="sponsors-tab">
      <Card icon={Pencil} title={editingId ? 'Edit sponsor campaign' : 'New peak-hour sponsor'} subtitle="Eligible only while active, when resort average wait exceeds the trigger, and inside the local hour window (inclusive)." className="xl:col-span-2">
        <form onSubmit={submit} className="space-y-3">
          <Field label="Business name">
            <input data-testid="sponsor-business-name" required value={form.business_name} onChange={(event) => updateForm('business_name', event.target.value)} placeholder="Alpental Lodge & Grill" className={inputClass} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Category">
              <select data-testid="sponsor-category" value={form.category} onChange={(event) => updateForm('category', event.target.value)} className={inputClass}>
                {Object.entries(SPONSOR_CATEGORY_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </Field>
            <Field label="Trigger wait (min)" hint="Average wait must exceed this.">
              <input data-testid="sponsor-trigger" type="number" min="0" max="120" value={form.trigger_min_wait_minutes} onChange={(event) => updateForm('trigger_min_wait_minutes', event.target.value)} className={inputClass} />
            </Field>
          </div>
          <Field label="Headline">
            <input data-testid="sponsor-headline" required value={form.headline} onChange={(event) => updateForm('headline', event.target.value)} placeholder="Hot cocoa + fries after the laps" className={inputClass} />
          </Field>
          <Field label="Offer details">
            <input data-testid="sponsor-offer" value={form.offer_details} onChange={(event) => updateForm('offer_details', event.target.value)} placeholder="$5 cocoa and fries combo from 11am–2pm" className={inputClass} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="CTA text">
              <input data-testid="sponsor-cta-text" value={form.cta_text} onChange={(event) => updateForm('cta_text', event.target.value)} className={inputClass} />
            </Field>
            <Field label="CTA URL">
              <input data-testid="sponsor-cta-url" required value={form.cta_url} onChange={(event) => updateForm('cta_url', event.target.value)} placeholder="https://example.com/offer" className={inputClass} />
            </Field>
            <Field label="Active start hour (0–23)" hint={`Local ${formatHour12(form.active_start_hour)}`}>
              <input data-testid="sponsor-start-hour" type="number" min="0" max="23" value={form.active_start_hour} onChange={(event) => updateForm('active_start_hour', event.target.value)} className={inputClass} />
            </Field>
            <Field label="Active end hour (0–23)" hint={`Local ${formatHour12(form.active_end_hour)}`}>
              <input data-testid="sponsor-end-hour" type="number" min="0" max="23" value={form.active_end_hour} onChange={(event) => updateForm('active_end_hour', event.target.value)} className={inputClass} />
            </Field>
          </div>
          <label className="flex items-center gap-2 text-xs font-bold text-ink">
            <input data-testid="sponsor-active" type="checkbox" checked={form.is_active} onChange={(event) => updateForm('is_active', event.target.checked)} className="h-4 w-4 accent-[#0F172A]" />
            Active (eligible for impressions)
          </label>
          {error && <div role="alert" className="rounded-xl border border-red-200 bg-peakfill px-3 py-2 text-xs font-semibold text-peaktext">{error}</div>}
          <div className="flex flex-wrap gap-2">
            <button type="submit" data-testid="sponsor-submit" disabled={saving} className="inline-flex items-center gap-2 rounded-full bg-ink px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50">
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : editingId ? <Save className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
              {editingId ? 'Update sponsor' : 'Create sponsor'}
            </button>
            {editingId && <button type="button" data-testid="sponsor-cancel-edit" onClick={resetForm} className="rounded-full border border-line bg-white px-4 py-2.5 text-sm font-semibold text-muted hover:text-ink">Cancel edit</button>}
          </div>
        </form>
      </Card>

      <div className="space-y-3 xl:col-span-3">
        {loading ? (
          <div className="card flex justify-center py-12"><Loader2 className="h-5 w-5 animate-spin text-muted" /></div>
        ) : sponsors.length === 0 ? (
          <div className="card p-10 text-center text-sm text-muted">No sponsor placements yet. Create a peak-hour placement to show a Local Mountain Partner card in the feed.</div>
        ) : sponsors.map((sponsor) => (
          <article key={sponsor.id} data-testid={`sponsor-row-${sponsor.id}`} className={`card p-4 ${sponsor.is_active ? '' : 'bg-canvas/60'}`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-display text-base font-bold text-ink">{sponsor.business_name}</h3>
                  <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${sponsor.is_active ? 'bg-walkon text-walkontext' : 'bg-peakfill text-peaktext'}`}>{sponsor.is_active ? 'Active' : 'Paused'}</span>
                  <span className="rounded-full border border-line bg-canvas px-2.5 py-0.5 text-[11px] font-semibold text-muted">{SPONSOR_CATEGORY_LABELS[sponsor.category] || sponsor.category}</span>
                </div>
                <p className="mt-1 text-sm font-semibold text-skytext">{sponsor.headline}</p>
                {sponsor.offer_details && <p className="mt-0.5 text-xs text-muted">{sponsor.offer_details}</p>}
                <p className="mt-2 text-[11px] font-medium text-muted">
                  Trigger: avg wait &gt; {sponsor.trigger_min_wait_minutes} min · Window {formatHour12(sponsor.active_start_hour)}–{formatHour12(sponsor.active_end_hour)} local · CTA: {sponsor.cta_text} → {sponsor.cta_url}
                </p>
              </div>
              <div className="flex shrink-0 flex-wrap gap-1.5">
                <button type="button" data-testid={`sponsor-edit-${sponsor.id}`} onClick={() => startEdit(sponsor)} className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-3 py-1.5 text-xs font-semibold text-ink hover:bg-canvas"><Pencil className="h-3 w-3" /> Edit</button>
                <button type="button" data-testid={`sponsor-toggle-${sponsor.id}`} onClick={() => toggleSponsor(sponsor)} className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-3 py-1.5 text-xs font-semibold text-ink hover:bg-canvas">
                  {sponsor.is_active ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />} {sponsor.is_active ? 'Pause' : 'Resume'}
                </button>
                <button type="button" data-testid={`sponsor-delete-${sponsor.id}`} onClick={() => deleteSponsor(sponsor)} className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-peaktext hover:bg-peakfill/40"><Trash2 className="h-3 w-3" /> Delete</button>
              </div>
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2 border-t border-line pt-3">
              <div className="rounded-xl bg-canvas/70 px-3 py-2">
                <div className="text-[10px] font-bold uppercase tracking-wide text-muted">Impressions</div>
                <div data-testid={`sponsor-impressions-${sponsor.id}`} className="mt-0.5 text-lg font-bold tabular-nums text-ink">{sponsor.impressions}</div>
              </div>
              <div className="rounded-xl bg-canvas/70 px-3 py-2">
                <div className="text-[10px] font-bold uppercase tracking-wide text-muted">Clicks</div>
                <div data-testid={`sponsor-clicks-${sponsor.id}`} className="mt-0.5 text-lg font-bold tabular-nums text-ink">{sponsor.clicks}</div>
              </div>
              <div className="rounded-xl bg-canvas/70 px-3 py-2">
                <div className="text-[10px] font-bold uppercase tracking-wide text-muted">Click-through rate</div>
                <div data-testid={`sponsor-ctr-${sponsor.id}`} className="mt-0.5 text-lg font-bold tabular-nums text-ink">{sponsor.ctr_pct}%</div>
              </div>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Feed & RFID                                                         */
/* ------------------------------------------------------------------ */

function FeedTab({ detail, reload, toast }) {
  const resort = detail.resort;
  const [feedType, setFeedType] = useState(resort.status_feed_type || 'manual');
  const [feedUrl, setFeedUrl] = useState(resort.status_feed_url || '');
  const [mappingText, setMappingText] = useState(resort.status_feed_mapping ? JSON.stringify(resort.status_feed_mapping, null, 2) : '');
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [rfidKey, setRfidKey] = useState(null);
  const [rotating, setRotating] = useState(false);

  useEffect(() => {
    setFeedType(resort.status_feed_type || 'manual');
    setFeedUrl(resort.status_feed_url || '');
    setMappingText(resort.status_feed_mapping ? JSON.stringify(resort.status_feed_mapping, null, 2) : '');
  }, [resort.id, resort.status_feed_type, resort.status_feed_url, resort.status_feed_mapping]);

  const parseMapping = () => {
    if (!mappingText.trim()) return { ok: true, value: null };
    try {
      const parsed = JSON.parse(mappingText);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ok: false, error: 'Mapping must be a JSON object.' };
      return { ok: true, value: parsed };
    } catch (parseError) {
      return { ok: false, error: `Mapping JSON is invalid: ${parseError.message}` };
    }
  };

  const saveFeed = async () => {
    setError(null);
    const mapping = parseMapping();
    if (!mapping.ok) { setError(mapping.error); return; }
    setSaving(true);
    try {
      await api.admin.updateResort(resort.id, {
        status_feed_type: feedType,
        status_feed_url: feedUrl.trim() || null,
        status_feed_mapping: mapping.value,
      });
      toast.push('Status feed settings saved.', 'success');
      await reload();
    } catch (saveError) {
      setError(saveError?.message || 'Could not save feed settings.');
    } finally {
      setSaving(false);
    }
  };

  const testFeed = async (apply) => {
    setError(null);
    setResult(null);
    setTesting(true);
    try {
      const response = await api.admin.testFeed(resort.id, { apply });
      setResult(response);
      if (apply && response.applied) {
        toast.push(`Applied ${response.updates.length} status update${response.updates.length === 1 ? '' : 's'} and recalculated forecasts.`, 'success');
        await reload();
      } else if (response.ok) {
        toast.push(response.summary || 'Feed tested.', 'info');
      }
    } catch (testError) {
      setError(testError?.message || 'Feed test failed.');
    } finally {
      setTesting(false);
    }
  };

  const rotateRfid = async () => {
    setRotating(true);
    setError(null);
    try {
      const response = await api.admin.rotateRfid(resort.id);
      setRfidKey(response);
      toast.push('New RFID API key generated. Copy it now; only its hash is stored.', 'success');
      await reload();
    } catch (rotateError) {
      setError(rotateError?.message || 'Could not rotate RFID key.');
    } finally {
      setRotating(false);
    }
  };

  const copyKey = async () => {
    if (!rfidKey?.rfid_api_key) return;
    try { await navigator.clipboard.writeText(rfidKey.rfid_api_key); toast.push('RFID key copied.', 'success'); } catch { toast.push('Copy failed — select the key text manually.', 'error'); }
  };

  return (
    <div className="space-y-4" data-testid="feed-tab">
      <Card icon={FileJson} title="Live Status Feed Integration" subtitle="Configure automated resort status polling. JSON feeds use path mapping; HTML scrapers parse data-lift-id/data-status attributes or 'Lift Name: open' text. Manual status toggles are always available in Live Operations.">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label="Feed type">
            <select data-testid="feed-type" value={feedType} onChange={(event) => setFeedType(event.target.value)} className={inputClass}>
              <option value="manual">Manual status toggles only</option>
              <option value="json_endpoint">JSON endpoint</option>
              <option value="html_scraper">HTML scraper</option>
            </select>
          </Field>
          <Field label="Status feed URL" className="sm:col-span-2">
            <input data-testid="feed-url" value={feedUrl} onChange={(event) => setFeedUrl(event.target.value)} placeholder="https://resort.example.com/api/lift-status" className={inputClass} />
          </Field>
        </div>
        <Field label="JSON path mapping" hint='Example: {"array_path":"lifts","id_path":"id","name_path":"name","status_path":"status"}. Leave blank for a root array, {"lifts":[...]}, or an object keyed by lift ID/name.'>
          <textarea data-testid="feed-mapping" value={mappingText} onChange={(event) => setMappingText(event.target.value)} rows={4} spellCheck={false} placeholder='{"array_path":"lifts","id_path":"id","name_path":"name","status_path":"status"}' className="mt-1 w-full rounded-xl border border-line bg-white p-3 font-mono text-[11px] text-ink focus:border-skyborder focus:outline-none" />
        </Field>
        {error && <div role="alert" className="mt-3 rounded-xl border border-red-200 bg-peakfill px-3 py-2 text-xs font-semibold text-peaktext">{error}</div>}
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" data-testid="feed-save" disabled={saving} onClick={saveFeed} className="inline-flex items-center gap-2 rounded-full bg-ink px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save feed settings
          </button>
          <button type="button" data-testid="feed-test" disabled={testing || saving} onClick={() => testFeed(false)} className="inline-flex items-center gap-2 rounded-full border border-line bg-white px-4 py-2.5 text-sm font-semibold text-ink hover:bg-canvas disabled:opacity-50">
            {testing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Eye className="h-4 w-4" />} Test Feed Now
          </button>
          <button type="button" data-testid="feed-apply" disabled={testing || saving} onClick={() => testFeed(true)} className="inline-flex items-center gap-2 rounded-full border border-line bg-white px-4 py-2.5 text-sm font-semibold text-ink hover:bg-canvas disabled:opacity-50">
            <RefreshCw className="h-4 w-4" /> Test &amp; apply statuses
          </button>
        </div>
        {result && (
          <div data-testid="feed-test-result" className={`mt-3 rounded-2xl border p-3.5 text-sm ${result.ok ? 'border-emerald-200 bg-walkon text-walkontext' : 'border-amber-200 bg-modfill text-modtext'}`}>
            <div className="flex items-center gap-2 font-bold">
              {result.ok ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
              {result.ok ? result.summary : result.error}
              {result.applied ? ' · applied and recalculated' : ''}
            </div>
            {result.updates?.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-2">
                {result.updates.map((update, index) => (
                  <span key={`${update.lift_id}-${index}`} className="rounded-full bg-white/80 px-2.5 py-1 text-xs font-semibold text-ink">{update.lift_name} → {STATUS_LABELS[update.status] || update.status}</span>
                ))}
              </div>
            )}
            {result.fetched_at && <div className="mt-1.5 text-[11px] font-medium opacity-80">Fetched {formatClockTime(result.fetched_at)} from {result.feed_url}</div>}
          </div>
        )}
      </Card>

      <Card icon={KeyRound} title="Scoped RFID Throughput API Key" subtitle="Partner resorts can push real-time gate scan rates to POST /api/v1/integrations/rfid-throughput. vrtIQ derives queue length from scans_per_minute versus uphill capacity and stores only a SHA-256 hash of the key.">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`rounded-full px-3 py-1.5 text-xs font-bold ${resort.has_rfid_key ? 'bg-walkon text-walkontext' : 'bg-canvas text-muted ring-1 ring-line'}`}>
            {resort.has_rfid_key ? 'RFID key configured' : 'No RFID key generated yet'}
          </span>
          <button type="button" data-testid="rfid-rotate" disabled={rotating} onClick={rotateRfid} className="inline-flex items-center gap-2 rounded-full bg-ink px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50">
            {rotating ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
            {resort.has_rfid_key ? 'Rotate RFID API key' : 'Generate RFID API key'}
          </button>
        </div>
        {rfidKey && (
          <div className="mt-3 rounded-2xl border border-sky-200 bg-skyfill/60 p-3.5">
            <div className="text-xs font-bold text-skytext">{rfidKey.notice}</div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <code data-testid="rfid-key-value" className="flex-1 break-all rounded-xl bg-ink px-3 py-2 font-mono text-xs text-white">{rfidKey.rfid_api_key}</code>
              <button type="button" onClick={copyKey} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-3 py-2 text-xs font-semibold text-ink hover:bg-canvas"><Clipboard className="h-3.5 w-3.5" /> Copy</button>
            </div>
          </div>
        )}
        <pre className="mt-3 overflow-auto rounded-2xl bg-ink p-3 text-[11px] leading-relaxed text-slate-100">{`curl -X POST ${typeof window !== 'undefined' ? window.location.origin : ''}/api/v1/integrations/rfid-throughput \\
  -H "x-rfid-api-key: <RFID_API_KEY>" \\
  -H "Content-Type: application/json" \\
  -d '{"resort_id":"${resort.id}","lift_id":"${detail.lifts[0]?.id || 'lift-id'}","scans_per_minute":38}'`}</pre>
        <p className="mt-2 text-[11px] text-muted">At 38 scans/min with a 2,400/hr chair, derived wait ≈ 6 minutes (ratio to capacity × 6 min). Each push is stored as a zero-PII rfid_scan observation and triggers forecast recalculation.</p>
      </Card>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Telemetry & privacy audit                                           */
/* ------------------------------------------------------------------ */

function TelemetryTab({ resortId }) {
  const [health, setHealth] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const data = await api.admin.telemetryHealth(resortId);
      setHealth(data);
    } catch (loadError) {
      setError(loadError?.message || 'Could not load telemetry health.');
    } finally {
      setLoading(false);
    }
  }, [resortId]);

  useEffect(() => { load(); }, [load]);

  if (loading && !health) return <div className="card flex justify-center py-12"><Loader2 className="h-5 w-5 animate-spin text-muted" /></div>;
  if (error && !health) return <div className="card p-8 text-center text-sm font-medium text-peaktext">{error}</div>;

  return (
    <div className="space-y-4" data-testid="telemetry-tab">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-lg font-bold text-ink">Telemetry Health &amp; Anonymization Audit</h2>
          <p className="text-xs text-muted">Last refreshed {formatClockTime(health.generated_at)}{error ? ` · ${error}` : ''}</p>
        </div>
        <button type="button" data-testid="telemetry-refresh" onClick={load} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-3.5 py-2 text-sm font-semibold text-ink hover:bg-canvas"><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh</button>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="card p-4"><div className="text-[11px] font-bold uppercase tracking-wide text-muted">Total observations</div><div data-testid="telemetry-total-observations" className="mt-1 font-display text-3xl font-bold text-ink">{health.ingest.total_observations}</div><div className="mt-0.5 text-[11px] text-muted">{health.ingest.last_15m} in last 15m · {health.ingest.offline_backfill_count} offline backfill</div></div>
        <div className="card p-4"><div className="text-[11px] font-bold uppercase tracking-wide text-muted">Live / blended / forecast</div><div className="mt-1 font-display text-3xl font-bold text-ink">{health.coverage.live_lift_count} / {health.coverage.blended_lift_count} / {health.coverage.predictive_forecast_lift_count}</div><div className="mt-0.5 text-[11px] text-muted">{health.coverage.lifts_total} lifts tracked</div></div>
        <div className="card p-4"><div className="text-[11px] font-bold uppercase tracking-wide text-muted">Stale lifts (&gt;15m or forecast)</div><div data-testid="telemetry-stale-count" className="mt-1 font-display text-3xl font-bold text-ink">{health.coverage.stale_lift_count}</div><div className="mt-0.5 text-[11px] text-muted">Automatically on predictive forecast</div></div>
        <div className="card p-4"><div className="text-[11px] font-bold uppercase tracking-wide text-muted">Rejected outliers</div><div data-testid="telemetry-outlier-total" className="mt-1 font-display text-3xl font-bold text-ink">{health.rejections.total_rejected}</div><div className="mt-0.5 text-[11px] text-muted"><span data-testid="telemetry-outliers-below">&lt;15s: {health.rejections.outlier_below_15s}</span> · <span data-testid="telemetry-outliers-above">&gt;7200s: {health.rejections.outlier_above_7200s}</span></div></div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card icon={ShieldCheck} title="Anonymization audit" subtitle={health.anonymization_audit.policy}>
          <div data-testid="telemetry-zero-pii" className={`inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-bold ${health.anonymization_audit.verified_zero_pii ? 'bg-walkon text-walkontext' : 'bg-peakfill text-peaktext'}`}>
            {health.anonymization_audit.verified_zero_pii ? <CheckCircle2 className="h-4 w-4" /> : <XCircle className="h-4 w-4" />}
            {health.anonymization_audit.verified_zero_pii ? 'Zero-PII verified · forbidden columns persisted: 0' : `PII columns found: ${health.anonymization_audit.forbidden_columns_persisted.join(', ')}`}
          </div>
          <div className="mt-3">
            <div className="text-[11px] font-bold uppercase tracking-wide text-muted">anonymized_queue_observations columns</div>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {health.anonymization_audit.observation_table_columns.map((column) => (
                <span key={column} className="rounded-full border border-line bg-canvas px-2.5 py-1 font-mono text-[11px] font-semibold text-ink">{column}</span>
              ))}
            </div>
          </div>
          <div className="mt-3">
            <div className="text-[11px] font-bold uppercase tracking-wide text-muted">Stripped field names (values are never stored or logged)</div>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {Object.keys(health.anonymization_audit.stripped_fields_by_name).length === 0 ? (
                <span className="text-xs text-muted">No extra fields have reached the ingest boundary yet. Send a batch with user_id, device_id, ip, lat, or lng to see them stripped here.</span>
              ) : Object.entries(health.anonymization_audit.stripped_fields_by_name).map(([field, count]) => (
                <span key={field} className="rounded-full bg-peakfill px-2.5 py-1 font-mono text-[11px] font-semibold text-peaktext">{field} × {count}</span>
              ))}
            </div>
          </div>
          <div className="mt-3">
            <div className="text-[11px] font-bold uppercase tracking-wide text-muted">Ingest by source</div>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {Object.keys(health.ingest.by_source).length === 0 ? <span className="text-xs text-muted">No observations yet.</span> : Object.entries(health.ingest.by_source).map(([source, count]) => (
                <span key={source} className="rounded-full bg-skyfill px-2.5 py-1 text-[11px] font-semibold text-skytext">{source}: {count}</span>
              ))}
            </div>
          </div>
        </Card>

        <Card icon={Eye} title="Live payload inspector" subtitle="Only safe, lift-level rows are persisted. The inspector shows the exact stored columns for recent queue observations.">
          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full min-w-[560px] text-left text-[11px]">
              <thead className="bg-canvas text-[10px] font-bold uppercase tracking-wide text-muted">
                <tr><th className="px-2.5 py-2">Observation</th><th className="px-2.5 py-2">Lift</th><th className="px-2.5 py-2">Observed (UTC)</th><th className="px-2.5 py-2">Wait s</th><th className="px-2.5 py-2">Source</th><th className="px-2.5 py-2">Offline</th></tr>
              </thead>
              <tbody className="divide-y divide-line bg-white font-mono">
                {health.recent_observations.length === 0 ? (
                  <tr><td colSpan={6} className="px-2.5 py-4 text-center font-sans text-muted">No observations stored yet.</td></tr>
                ) : health.recent_observations.map((obs) => (
                  <tr key={obs.observation_id}>
                    <td className="px-2.5 py-2 text-muted">{obs.observation_id.slice(0, 8)}…</td>
                    <td className="px-2.5 py-2 text-ink">{obs.lift_id}</td>
                    <td className="px-2.5 py-2 text-muted">{obs.observed_at_utc.replace('T', ' ').slice(0, 19)}</td>
                    <td className="px-2.5 py-2 font-bold text-ink">{obs.wait_seconds}</td>
                    <td className="px-2.5 py-2 text-skytext">{obs.source}</td>
                    <td className="px-2.5 py-2 text-muted">{obs.is_offline_backfill ? 'yes' : 'no'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-[11px] text-muted">No user ID, device ID, IP address, raw latitude/longitude, or GPS trail column exists in this table.</p>
        </Card>
      </div>

      <Card icon={ShieldCheck} title="Recent ingest audit log" subtitle="Accepted and rejected items. Stripped fields are recorded by name only — never by value.">
        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full min-w-[760px] text-left text-[11px]">
            <thead className="bg-canvas text-[10px] font-bold uppercase tracking-wide text-muted">
              <tr><th className="px-2.5 py-2">Received (UTC)</th><th className="px-2.5 py-2">Lift</th><th className="px-2.5 py-2">Source</th><th className="px-2.5 py-2">Result</th><th className="px-2.5 py-2">Wait s</th><th className="px-2.5 py-2">Offline</th><th className="px-2.5 py-2">Stripped fields</th></tr>
            </thead>
            <tbody className="divide-y divide-line bg-white">
              {health.recent_audit.length === 0 ? (
                <tr><td colSpan={7} className="px-2.5 py-5 text-center text-muted">No ingest events yet.</td></tr>
              ) : health.recent_audit.map((audit, index) => (
                <tr key={audit.id} data-testid={`audit-row-${index}`}>
                  <td className="px-2.5 py-2 font-mono text-muted">{audit.received_at_utc.replace('T', ' ').slice(0, 19)}</td>
                  <td className="px-2.5 py-2 font-mono text-ink">{audit.lift_id || '—'}</td>
                  <td className="px-2.5 py-2 text-muted">{audit.source || '—'}</td>
                  <td className="px-2.5 py-2">
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${audit.accepted ? 'bg-walkon text-walkontext' : 'bg-peakfill text-peaktext'}`}>
                      {audit.accepted ? 'accepted' : `rejected · ${audit.rejection_reason || 'invalid'}`}
                    </span>
                  </td>
                  <td className="px-2.5 py-2 font-mono text-muted">{audit.wait_seconds ?? '—'}</td>
                  <td className="px-2.5 py-2 text-muted">{audit.is_offline_backfill ? 'yes' : 'no'}</td>
                  <td className="px-2.5 py-2 font-mono text-peaktext">{audit.stripped_fields.length > 0 ? audit.stripped_fields.join(', ') : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {health.coverage.stale_lifts.length > 0 && (
        <Card icon={AlertTriangle} title="Stale lifts currently on predictive forecast" subtitle="No live reading inside 15 minutes (or never observed). Forecast combines curves, snow demand, powder boost, and closure overflow.">
          <div className="flex flex-wrap gap-2">
            {health.coverage.stale_lifts.map((lift) => (
              <span key={lift.lift_id} className="rounded-full border border-line bg-canvas px-3 py-1.5 text-xs font-semibold text-ink">
                {lift.lift_name} <span className="font-mono text-[10px] text-muted">({lift.data_mode})</span>
              </span>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Page shell                                                          */
/* ------------------------------------------------------------------ */

const TABS = [
  { key: 'operations', label: 'Live Operations' },
  { key: 'lifts', label: 'Lifts & Geofences' },
  { key: 'seeds', label: 'Ski-School QR Seeds' },
  { key: 'sponsors', label: 'Peak-Hour Sponsors' },
  { key: 'feed', label: 'Feed & RFID' },
  { key: 'telemetry', label: 'Telemetry & Privacy' },
];

function AdminResortDetailContent() {
  const { id } = useParams();
  const { user } = useAuth();
  const toast = useToast();
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [activeTab, setActiveTab] = useState('operations');

  const reload = useCallback(async () => {
    const data = await api.admin.resort(id);
    setDetail(data);
    setError(null);
    return data;
  }, [id]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setDetail(null);
    api.admin.resort(id)
      .then((data) => { if (!cancelled) setDetail(data); })
      .catch((loadError) => { if (!cancelled) setError(loadError?.message || 'Could not load resort.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [id]);

  if (loading) {
    return <div className="mx-auto max-w-6xl px-4 py-12"><div className="card flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-muted" /></div></div>;
  }
  if (error || !detail) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-12">
        <div className="card p-8 text-center">
          <AlertTriangle className="mx-auto h-8 w-8 text-modtext" />
          <h1 className="mt-3 font-display text-xl font-bold text-ink">{error?.includes('access') ? 'Access denied' : 'Resort unavailable'}</h1>
          <p className="mt-1 text-sm text-muted">{error}</p>
          <div className="mt-4 flex justify-center gap-2">
            <Link to="/admin" className="rounded-full border border-line bg-white px-4 py-2 text-sm font-semibold text-ink">Admin home</Link>
            <button type="button" onClick={() => { setLoading(true); reload().catch((reloadError) => { setError(reloadError.message); setLoading(false); }).finally(() => setLoading(false)); }} className="rounded-full bg-ink px-4 py-2 text-sm font-semibold text-white">Retry</button>
          </div>
        </div>
      </div>
    );
  }

  const resort = detail.resort;

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 lg:px-6">
      <Link to="/admin" className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-ink"><ArrowLeft className="h-4 w-4" /> Admin home</Link>
      <div className="mt-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-display text-2xl font-bold tracking-tight text-ink sm:text-3xl">{resort.name}</h1>
            <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${resort.is_active ? 'bg-walkon text-walkontext' : 'bg-peakfill text-peaktext'}`}>{resort.is_active ? 'Active' : 'Inactive'}</span>
            <span className="rounded-full border border-line bg-white px-2.5 py-1 text-[11px] font-semibold text-muted">{PASS_TIER_LABELS[resort.pass_tier] || resort.pass_tier}</span>
          </div>
          <p className="mt-1 text-xs font-medium text-muted">
            <span className="font-mono">{resort.id}</span> · {resort.region} · {resort.timezone} · {detail.lifts.length} lift{detail.lifts.length === 1 ? '' : 's'} · {PASS_TIER_LABELS[resort.pass_tier] || resort.pass_tier} pass
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to={`/?resorts=${resort.id}`} className="rounded-full border border-line bg-white px-3.5 py-2 text-sm font-semibold text-ink hover:bg-canvas">View board</Link>
          <Link to={`/b2b?resort=${resort.id}`} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-3.5 py-2 text-sm font-semibold text-ink hover:bg-canvas"><BarChart3 className="h-4 w-4" /> B2B analytics</Link>
        </div>
      </div>

      <div className="mt-4 flex gap-1 overflow-x-auto rounded-2xl border border-line bg-white p-1.5" role="tablist" aria-label="Resort admin sections">
        {TABS.map((tab) => (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.key}
            data-testid={`admin-tab-${tab.key}`}
            onClick={() => setActiveTab(tab.key)}
            className={`shrink-0 rounded-xl px-3.5 py-2 text-sm font-semibold transition ${activeTab === tab.key ? 'bg-ink text-white' : 'text-muted hover:bg-canvas hover:text-ink'}`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="mt-4">
        {activeTab === 'operations' && <OperationsTab detail={detail} reload={reload} toast={toast} />}
        {activeTab === 'lifts' && <LiftsTab detail={detail} reload={reload} toast={toast} />}
        {activeTab === 'seeds' && <SeedsTab resortId={resort.id} toast={toast} />}
        {activeTab === 'sponsors' && <SponsorsTab resortId={resort.id} toast={toast} />}
        {activeTab === 'feed' && <FeedTab detail={detail} reload={reload} toast={toast} />}
        {activeTab === 'telemetry' && <TelemetryTab resortId={resort.id} />}
      </div>
      {user.role === 'resort_operator' && (
        <p className="mt-5 text-center text-[11px] text-muted">Signed in as resort operator for {resort.id}. Other resorts are not accessible from this account.</p>
      )}
    </div>
  );
}

export default function AdminResortDetail() {
  return (
    <AuthGate title="Resort control center" subtitle="Sign in to manage live operations, lifts, geofences, ski-school QR campaigns, sponsors, feeds, and telemetry.">
      <AdminResortDetailContent />
    </AuthGate>
  );
}
