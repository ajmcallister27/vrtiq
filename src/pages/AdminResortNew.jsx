import React, { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, CheckCircle2, FileJson, Loader2, Plus, Sparkles, XCircle } from 'lucide-react';
import { api } from '@/api/client';
import { useAuth } from '@/lib/AuthContext';
import { useToast } from '@/lib/toast';
import { AuthGate } from '@/components/AuthGate';
import MapZoneEditor, { validateAndNormalizeZoneGeoJson } from '@/components/MapZoneEditor';
import { geometryCentroid, squarePolygonAround } from '@/lib/geofence';
import { PASS_TIER_LABELS, LIFT_TYPE_LABELS, STATUS_LABELS } from '@/lib/format';

const INITIAL_FORM = {
  name: '', id: '', region: '', timezone: 'America/Los_Angeles', pass_tier: 'independent',
  base_elevation_ft: 3000, summit_elevation_ft: 5400,
};
const INITIAL_SNOW = { new_snow_24h_inches: 0, base_depth_inches: 40, surface_condition: 'Packed powder', wind_mph: 0, demand_multiplier: 1 };
const INITIAL_LIFT = {
  name: '', lift_type: 'high_speed_quad', status: 'open', active_runs_count: 3, total_runs_count: 4,
  terrain_difficulty: ['green', 'blue'], snowboard_friendly: true, traverse_warning: '',
  vertical_feet: 900, ride_time_minutes: 6, uphill_capacity_per_hour: 1800,
};
const EMPTY_ZONES = { queue_entry_geofence: null, chair_load_geofence: null, top_unload_geofence: null };

function Field({ label, hint, children }) {
  return (
    <label className="block text-xs font-bold text-ink">
      {label}
      {children}
      {hint && <span className="mt-1 block text-[11px] font-medium text-muted">{hint}</span>}
    </label>
  );
}

const inputClass = 'mt-1 h-10 w-full rounded-xl border border-line bg-white px-3 text-sm font-medium text-ink focus:border-skyborder focus:outline-none focus:ring-2 focus:ring-skyfill';

function AdminResortNewContent() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [tab, setTab] = useState('form');
  const [form, setForm] = useState(INITIAL_FORM);
  const [snow, setSnow] = useState(INITIAL_SNOW);
  const [addFirstLift, setAddFirstLift] = useState(true);
  const [lift, setLift] = useState(INITIAL_LIFT);
  const [perimeter, setPerimeter] = useState(null);
  const [zones, setZones] = useState(EMPTY_ZONES);
  const [activeZone, setActiveZone] = useState('perimeter');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);
  const [bulkText, setBulkText] = useState('');
  const [bulkSubmitting, setBulkSubmitting] = useState(false);
  const [bulkError, setBulkError] = useState(null);

  const isSuperAdmin = user.role === 'super_admin';

  const zoneDefs = useMemo(() => [
    { key: 'perimeter', label: 'Resort Perimeter', color: '#0F172A', allowMulti: true, value: perimeter },
    ...(addFirstLift ? [
      { key: 'queue_entry_geofence', label: 'Queue Entry (amber)', color: '#D97706', value: zones.queue_entry_geofence },
      { key: 'chair_load_geofence', label: 'Chair Load (green)', color: '#16A34A', value: zones.chair_load_geofence },
      { key: 'top_unload_geofence', label: 'Top Unload (blue)', color: '#2563EB', value: zones.top_unload_geofence },
    ] : []),
  ], [perimeter, zones, addFirstLift]);

  const mapCenter = useMemo(() => {
    if (!perimeter) return { lat: 47.4458, lng: -121.426 };
    return geometryCentroid(perimeter) || { lat: 47.4458, lng: -121.426 };
  }, [perimeter]);

  const handleZoneChange = (key, geometry) => {
    if (key === 'perimeter') setPerimeter(geometry);
    else setZones((previous) => ({ ...previous, [key]: geometry }));
  };

  const fillStarterZones = () => {
    if (!perimeter) {
      setError('Draw or paste the resort perimeter first, then use starter zones.');
      return;
    }
    const center = geometryCentroid(perimeter) || mapCenter;
    setZones({
      queue_entry_geofence: squarePolygonAround(center.lng - 0.003, center.lat - 0.001, 0.00045, 0.00025),
      chair_load_geofence: squarePolygonAround(center.lng - 0.002, center.lat - 0.001, 0.00035, 0.00022),
      top_unload_geofence: squarePolygonAround(center.lng + 0.001, center.lat + 0.007, 0.001, 0.0006),
    });
    setError(null);
    toast.push('Starter lift zones placed near the perimeter center. Adjust them on the map as needed.', 'info');
  };

  const updateForm = (key, value) => setForm((previous) => ({ ...previous, [key]: value }));
  const updateSnow = (key, value) => setSnow((previous) => ({ ...previous, [key]: value }));
  const updateLift = (key, value) => setLift((previous) => ({ ...previous, [key]: value }));

  const toggleTerrain = (value) => {
    setLift((previous) => ({
      ...previous,
      terrain_difficulty: previous.terrain_difficulty.includes(value)
        ? previous.terrain_difficulty.filter((item) => item !== value)
        : [...previous.terrain_difficulty, value],
    }));
  };

  const handleCreate = async (event) => {
    event.preventDefault();
    setError(null);
    if (!form.name.trim()) { setError('Resort name is required.'); return; }
    if (!perimeter) { setError('Draw, paste, or import the resort perimeter polygon.'); return; }
    if (addFirstLift && !lift.name.trim()) { setError('Add a name for the first lift, or turn off the first-lift option.'); return; }
    if (addFirstLift && (!zones.queue_entry_geofence || !zones.chair_load_geofence || !zones.top_unload_geofence)) {
      setError('The first lift needs all three geofences: queue entry, chair load, and top unload.');
      setActiveZone(!zones.queue_entry_geofence ? 'queue_entry_geofence' : !zones.chair_load_geofence ? 'chair_load_geofence' : 'top_unload_geofence');
      return;
    }
    setSubmitting(true);
    try {
      const resortPayload = {
        name: form.name.trim(),
        ...(form.id.trim() ? { id: form.id.trim() } : {}),
        region: form.region.trim(),
        timezone: form.timezone.trim(),
        pass_tier: form.pass_tier,
        base_elevation_ft: Number(form.base_elevation_ft),
        summit_elevation_ft: Number(form.summit_elevation_ft),
        perimeter_polygon: perimeter,
      };
      const snowPayload = {
        new_snow_24h_inches: Number(snow.new_snow_24h_inches),
        base_depth_inches: Number(snow.base_depth_inches),
        surface_condition: snow.surface_condition,
        wind_mph: Number(snow.wind_mph),
        demand_multiplier: Number(snow.demand_multiplier),
      };
      let detail;
      if (addFirstLift) {
        const bundle = {
          resort: resortPayload,
          snow_conditions: snowPayload,
          lifts: [{
            ...lift,
            name: lift.name.trim(),
            active_runs_count: Number(lift.active_runs_count),
            total_runs_count: Number(lift.total_runs_count),
            vertical_feet: Number(lift.vertical_feet),
            ride_time_minutes: Number(lift.ride_time_minutes),
            uphill_capacity_per_hour: Number(lift.uphill_capacity_per_hour),
            snowboard_friendly: Boolean(lift.snowboard_friendly),
            traverse_warning: lift.traverse_warning.trim() || null,
            adjacent_overflow_lift_ids: [],
            queue_entry_geofence: zones.queue_entry_geofence,
            chair_load_geofence: zones.chair_load_geofence,
            top_unload_geofence: zones.top_unload_geofence,
          }],
        };
        detail = await api.admin.bulkImport(bundle);
      } else {
        detail = await api.admin.createResort({ ...resortPayload, snow: snowPayload });
      }
      toast.push(`Created ${detail.resort.name}${addFirstLift ? ' with its first lift and geofences' : ''}.`, 'success');
      navigate(`/admin/resorts/${detail.resort.id}`);
    } catch (createError) {
      setError(createError?.message || 'Could not create the resort.');
    } finally {
      setSubmitting(false);
    }
  };

  const bulkValidation = useMemo(() => {
    if (!bulkText.trim()) return { status: 'empty', message: 'Upload or paste a Resort Configuration JSON bundle. Include resort, snow_conditions, and lifts with three geofences.' };
    try {
      const parsed = JSON.parse(bulkText);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { status: 'invalid', message: 'Bundle must be a JSON object with "resort" and "lifts".' };
      const liftCount = Array.isArray(parsed.lifts) ? parsed.lifts.length : 0;
      if (liftCount === 0) return { status: 'invalid', message: 'Bundle needs at least one lift (with geofences or default curves).' };
      return { status: 'valid', message: `Valid JSON bundle · ${liftCount} lift${liftCount === 1 ? '' : 's'} · ${parsed.sponsors?.length || 0} sponsor(s) · ${parsed.seed_tokens?.length || 0} seed token(s)` };
    } catch (parseError) {
      return { status: 'invalid', message: `Invalid JSON: ${parseError.message}` };
    }
  }, [bulkText]);

  const handleBulkImport = async () => {
    setBulkError(null);
    if (bulkValidation.status !== 'valid') { setBulkError(bulkValidation.message); return; }
    setBulkSubmitting(true);
    try {
      const bundle = JSON.parse(bulkText);
      const detail = await api.admin.bulkImport(bundle);
      toast.push(`Imported ${detail.resort.name} with ${detail.lifts.length} lift${detail.lifts.length === 1 ? '' : 's'}.`, 'success');
      navigate(`/admin/resorts/${detail.resort.id}`);
    } catch (importError) {
      setBulkError(importError?.message || 'Bulk import failed.');
    } finally {
      setBulkSubmitting(false);
    }
  };

  if (!isSuperAdmin) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-12">
        <div className="card p-8 text-center">
          <AlertTriangle className="mx-auto h-8 w-8 text-modtext" />
          <h1 className="mt-3 font-display text-xl font-bold text-ink">Resort creation is limited to super admins</h1>
          <p className="mt-1 text-sm text-muted">Your operator account can manage its assigned resort from the admin home.</p>
          <Link to="/admin" className="mt-4 inline-flex rounded-full bg-ink px-4 py-2 text-sm font-semibold text-white">Back to admin</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 lg:px-6">
      <Link to="/admin" className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-ink">
        <ArrowLeft className="h-4 w-4" /> Admin home
      </Link>
      <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink sm:text-3xl">Create a Resort</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">Use the guided wizard to draw or paste geofences, or import a complete Resort Configuration JSON bundle to create the resort and all lifts in one step.</p>
        </div>
        <div className="inline-flex rounded-full border border-line bg-white p-1" role="tablist" aria-label="Resort creation mode">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'form'}
            data-testid="wizard-tab-form"
            onClick={() => setTab('form')}
            className={`rounded-full px-4 py-2 text-sm font-semibold ${tab === 'form' ? 'bg-ink text-white' : 'text-muted hover:text-ink'}`}
          >
            Guided wizard
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'json'}
            data-testid="wizard-tab-json"
            onClick={() => setTab('json')}
            className={`rounded-full px-4 py-2 text-sm font-semibold ${tab === 'json' ? 'bg-ink text-white' : 'text-muted hover:text-ink'}`}
          >
            Bulk JSON import
          </button>
        </div>
      </div>

      {tab === 'json' ? (
        <div className="card mt-5 p-5">
          <div className="flex items-start gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-ink text-white"><FileJson className="h-4 w-4" /></div>
            <div>
              <h2 className="font-display text-lg font-bold text-ink">Resort Configuration JSON bundle</h2>
              <p className="mt-0.5 text-sm text-muted">
                One JSON object creates the resort, snow defaults, lifts, three geofence polygons per lift, optional historical curves, sponsors, and seed tokens. Lifts without curves receive a capacity-based default curve.
              </p>
            </div>
          </div>
          <textarea
            data-testid="bulk-json-input"
            value={bulkText}
            onChange={(event) => setBulkText(event.target.value)}
            rows={18}
            spellCheck={false}
            placeholder={`{
  "resort": {
    "id": "crystal-ridge",
    "name": "Crystal Ridge",
    "region": "Cascade Range, WA",
    "timezone": "America/Los_Angeles",
    "pass_tier": "independent",
    "base_elevation_ft": 4400,
    "summit_elevation_ft": 7000,
    "perimeter_polygon": { "type": "Polygon", "coordinates": [[[...]]] }
  },
  "snow_conditions": {
    "new_snow_24h_inches": 4, "base_depth_inches": 62,
    "surface_condition": "Packed powder", "wind_mph": 6, "demand_multiplier": 1.1
  },
  "lifts": [
    {
      "id": "crystal-ridge-north-express",
      "name": "North Express",
      "lift_type": "high_speed_quad",
      "status": "open",
      "active_runs_count": 4, "total_runs_count": 5,
      "terrain_difficulty": ["green", "blue"],
      "snowboard_friendly": true,
      "vertical_feet": 1500, "ride_time_minutes": 6.5,
      "uphill_capacity_per_hour": 2200,
      "adjacent_overflow_lift_ids": [],
      "queue_entry_geofence": { "type": "Polygon", "coordinates": [[[...]]] },
      "chair_load_geofence": { "type": "Polygon", "coordinates": [[[...]]] },
      "top_unload_geofence": { "type": "Polygon", "coordinates": [[[...]]] }
    }
  ],
  "sponsors": [],
  "seed_tokens": []
}`}
            className="mt-4 w-full rounded-2xl border border-line bg-canvas/60 p-3.5 font-mono text-[11px] leading-relaxed text-ink focus:border-skyborder focus:outline-none focus:ring-2 focus:ring-skyfill"
          />
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <span
              data-testid="bulk-json-validation"
              className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                bulkValidation.status === 'valid' ? 'text-walkontext' : bulkValidation.status === 'invalid' ? 'text-peaktext' : 'text-muted'
              }`}
            >
              {bulkValidation.status === 'valid' ? <CheckCircle2 className="h-4 w-4" /> : bulkValidation.status === 'invalid' ? <XCircle className="h-4 w-4" /> : null}
              {bulkValidation.message}
            </span>
            <button
              type="button"
              data-testid="bulk-import-submit"
              onClick={handleBulkImport}
              disabled={bulkSubmitting || bulkValidation.status !== 'valid'}
              className="inline-flex items-center gap-2 rounded-full bg-ink px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:opacity-40"
            >
              {bulkSubmitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileJson className="h-4 w-4" />}
              Import bundle &amp; create resort
            </button>
          </div>
          {bulkError && <div role="alert" className="mt-3 rounded-xl border border-red-200 bg-peakfill px-3 py-2 text-xs font-semibold text-peaktext">{bulkError}</div>}
        </div>
      ) : (
        <form onSubmit={handleCreate} className="mt-5 space-y-4" data-testid="resort-wizard-form">
          <section className="card p-4 sm:p-5">
            <h2 className="font-display text-base font-bold text-ink">1. Resort basics</h2>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="Resort name">
                <input data-testid="resort-name" required value={form.name} onChange={(event) => updateForm('name', event.target.value)} placeholder="Crystal Ridge" className={inputClass} />
              </Field>
              <Field label="Slug / ID (optional)" hint="Generated from the name when left blank.">
                <input data-testid="resort-id" value={form.id} onChange={(event) => updateForm('id', event.target.value)} placeholder="crystal-ridge" className={inputClass} />
              </Field>
              <Field label="Region">
                <input data-testid="resort-region" value={form.region} onChange={(event) => updateForm('region', event.target.value)} placeholder="Cascade Range, WA" className={inputClass} />
              </Field>
              <Field label="Pass tier">
                <select data-testid="resort-pass-tier" value={form.pass_tier} onChange={(event) => updateForm('pass_tier', event.target.value)} className={inputClass}>
                  {Object.entries(PASS_TIER_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </Field>
              <Field label="IANA timezone">
                <input data-testid="resort-timezone" required value={form.timezone} onChange={(event) => updateForm('timezone', event.target.value)} placeholder="America/Los_Angeles" className={inputClass} />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Base elevation (ft)">
                  <input data-testid="resort-base-elevation" type="number" min="0" value={form.base_elevation_ft} onChange={(event) => updateForm('base_elevation_ft', event.target.value)} className={inputClass} />
                </Field>
                <Field label="Summit elevation (ft)">
                  <input data-testid="resort-summit-elevation" type="number" min="0" value={form.summit_elevation_ft} onChange={(event) => updateForm('summit_elevation_ft', event.target.value)} className={inputClass} />
                </Field>
              </div>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3 border-t border-line pt-4 sm:grid-cols-5">
              <Field label="24h new snow (in)">
                <input data-testid="resort-new-snow" type="number" step="0.1" min="0" value={snow.new_snow_24h_inches} onChange={(event) => updateSnow('new_snow_24h_inches', event.target.value)} className={inputClass} />
              </Field>
              <Field label="Base depth (in)">
                <input data-testid="resort-base-depth" type="number" min="0" value={snow.base_depth_inches} onChange={(event) => updateSnow('base_depth_inches', event.target.value)} className={inputClass} />
              </Field>
              <Field label="Surface condition">
                <input data-testid="resort-surface" value={snow.surface_condition} onChange={(event) => updateSnow('surface_condition', event.target.value)} className={inputClass} />
              </Field>
              <Field label="Wind (mph)">
                <input data-testid="resort-wind" type="number" min="0" value={snow.wind_mph} onChange={(event) => updateSnow('wind_mph', event.target.value)} className={inputClass} />
              </Field>
              <Field label="Demand multiplier">
                <input data-testid="resort-demand-multiplier" type="number" step="0.05" min="0.5" max="3" value={snow.demand_multiplier} onChange={(event) => updateSnow('demand_multiplier', event.target.value)} className={inputClass} />
              </Field>
            </div>
          </section>

          <section className="card p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-bold text-ink">2. Geofence polygon drawer</h2>
                <p className="mt-0.5 max-w-2xl text-sm text-muted">
                  Draw the outer resort perimeter in ink, then add the first lift’s three checkpoint zones: queue entry in amber, chair load in green, and top unload in blue. Draw vertices, drag them, paste GeoJSON, or test a point.
                </p>
              </div>
              <div className="inline-flex items-center gap-2 rounded-full border border-line bg-canvas px-3 py-2 text-xs font-semibold text-ink">
                <input
                  id="first-lift-toggle"
                  data-testid="first-lift-toggle"
                  type="checkbox"
                  checked={addFirstLift}
                  onChange={(event) => {
                    setAddFirstLift(event.target.checked);
                    if (!event.target.checked && activeZone !== 'perimeter') setActiveZone('perimeter');
                  }}
                  className="h-4 w-4 accent-[#0F172A]"
                />
                <label htmlFor="first-lift-toggle">Add first lift + 3 zones</label>
              </div>
            </div>

            <div className="mt-4">
              <MapZoneEditor
                zones={zoneDefs}
                activeKey={activeZone}
                onActiveKeyChange={setActiveZone}
                onZoneChange={handleZoneChange}
                center={mapCenter}
                zoom={14}
                height={410}
              />
            </div>
            {addFirstLift && (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="fill-starter-zones"
                  onClick={fillStarterZones}
                  className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-3.5 py-2 text-xs font-semibold text-ink hover:bg-canvas"
                >
                  <Sparkles className="h-3.5 w-3.5 text-skytext" /> Fill starter lift zones near perimeter center
                </button>
                <span className="text-[11px] font-medium text-muted">Helpful starting shapes — drag or redraw them before saving.</span>
              </div>
            )}
          </section>

          {addFirstLift && (
            <section className="card p-4 sm:p-5">
              <h2 className="font-display text-base font-bold text-ink">3. First lift configuration</h2>
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <Field label="Lift name">
                  <input data-testid="lift-name" value={lift.name} onChange={(event) => updateLift('name', event.target.value)} placeholder="North Express" className={inputClass} />
                </Field>
                <Field label="Lift type">
                  <select data-testid="lift-type" value={lift.lift_type} onChange={(event) => updateLift('lift_type', event.target.value)} className={inputClass}>
                    {Object.entries(LIFT_TYPE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </Field>
                <Field label="Status">
                  <select data-testid="lift-status" value={lift.status} onChange={(event) => updateLift('status', event.target.value)} className={inputClass}>
                    {Object.entries(STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </Field>
                <Field label="Snowboard friendly">
                  <select data-testid="lift-snowboard-friendly" value={lift.snowboard_friendly ? 'true' : 'false'} onChange={(event) => updateLift('snowboard_friendly', event.target.value === 'true')} className={inputClass}>
                    <option value="true">Yes</option>
                    <option value="false">No</option>
                  </select>
                </Field>
                <Field label="Uphill capacity / hour">
                  <input data-testid="lift-capacity" type="number" min="1" value={lift.uphill_capacity_per_hour} onChange={(event) => updateLift('uphill_capacity_per_hour', event.target.value)} className={inputClass} />
                </Field>
                <Field label="Vertical feet">
                  <input data-testid="lift-vertical" type="number" min="0" value={lift.vertical_feet} onChange={(event) => updateLift('vertical_feet', event.target.value)} className={inputClass} />
                </Field>
                <Field label="Ride time (minutes)">
                  <input data-testid="lift-ride-time" type="number" step="0.1" min="0.5" value={lift.ride_time_minutes} onChange={(event) => updateLift('ride_time_minutes', event.target.value)} className={inputClass} />
                </Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Active runs">
                    <input data-testid="lift-active-runs" type="number" min="0" value={lift.active_runs_count} onChange={(event) => updateLift('active_runs_count', event.target.value)} className={inputClass} />
                  </Field>
                  <Field label="Total runs">
                    <input data-testid="lift-total-runs" type="number" min="0" value={lift.total_runs_count} onChange={(event) => updateLift('total_runs_count', event.target.value)} className={inputClass} />
                  </Field>
                </div>
              </div>
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <div className="text-xs font-bold text-ink">Terrain served</div>
                  <div className="mt-1.5 flex flex-wrap gap-2">
                    {['green', 'blue', 'black', 'double_black'].map((terrain) => (
                      <label key={terrain} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-3 py-1.5 text-xs font-semibold capitalize text-ink">
                        <input type="checkbox" data-testid={`terrain-${terrain}`} checked={lift.terrain_difficulty.includes(terrain)} onChange={() => toggleTerrain(terrain)} className="h-3.5 w-3.5 accent-[#0F172A]" />
                        {terrain.replace('_', ' ')}
                      </label>
                    ))}
                  </div>
                </div>
                <Field label="Traverse warning (optional)">
                  <input data-testid="lift-traverse-warning" value={lift.traverse_warning} onChange={(event) => updateLift('traverse_warning', event.target.value)} placeholder="Flat cat-track exit to the base" className={inputClass} />
                </Field>
              </div>
            </section>
          )}

          {error && (
            <div role="alert" data-testid="resort-wizard-error" className="rounded-2xl border border-red-200 bg-peakfill px-4 py-3 text-sm font-semibold text-peaktext">{error}</div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-muted">The new resort appears on the consumer Lift Time Board as soon as it is active. Default historical curves are created on the lift page.</p>
            <button
              type="submit"
              data-testid="create-resort-submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 rounded-full bg-ink px-6 py-3 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:opacity-50"
            >
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
              Create resort{addFirstLift ? ' + first lift' : ''}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

export default function AdminResortNew() {
  return (
    <AuthGate title="Create a resort" subtitle="Sign in with a super admin account to create resorts, geofences, and lifts.">
      <AdminResortNewContent />
    </AuthGate>
  );
}
