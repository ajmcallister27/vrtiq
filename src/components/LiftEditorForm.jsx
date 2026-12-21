// Admin form for lift details, status, map zones, and next-lift connections.

import React, { useMemo, useState } from 'react';
import { Loader2, Save, Trash2, X } from 'lucide-react';
import GeofenceMapEditor from './GeofenceMapEditor';
import CrossResortConnectionPicker, { AccessibleLiftsChecklist } from './LiftConnectionPicker';
import { LIFT_TYPE_LABELS, STATUS_LABELS, TERRAIN_LABELS } from '@/lib/format';
import { LIFT_ZONE_BOX_SIZES_METERS, hasMinimumVertices } from '@/lib/mapGeometry';

const LIFT_TYPES = ['high_speed_quad', 'six_pack', 'fixed_grip', 'gondola', 'surface', 'magic_carpet'];
const STATUSES = ['open', 'hold', 'wind_hold', 'closed'];
const TERRAIN = ['green', 'blue', 'black', 'double_black', 'terrain_park'];
const ZONE_TABS = [
  { key: 'queue_entry_geofence', label: 'Queue line', color: '#D97706' },
  { key: 'chair_load_geofence', label: 'Chair load', color: '#7C3AED' },
  { key: 'top_unload_geofence', label: 'Top unload', color: '#059669' },
];

export default function LiftEditorForm({
  lift,
  perimeter,
  resortLifts = [],
  allLifts = [],
  resorts = [],
  saving = false,
  deleting = false,
  error = null,
  onSave,
  onCancel,
  onDelete,
}) {
  const initialDeclaredStatus = lift.declared_status || lift.status || 'closed';
  const sameResortLifts = useMemo(
    () => resortLifts.filter((item) => item.id !== lift.id),
    [resortLifts, lift.id]
  );
  const [accessibleIds, setAccessibleIds] = useState(() => {
    const effective = Array.isArray(lift.accessible_lift_ids)
      ? lift.accessible_lift_ids
      : (lift.next_lift_mode || 'auto') !== 'custom'
        ? sameResortLifts.map((item) => item.id)
        : [];
    return sameResortLifts.filter((item) => effective.includes(item.id)).map((item) => item.id);
  });
  const [externalConnections, setExternalConnections] = useState(() => (
    (Array.isArray(lift.cross_resort_connections) ? lift.cross_resort_connections : []).map((connection) => ({
      lift_id: connection.to_lift_id,
      lift_name: connection.to_lift_name,
      resort_id: connection.to_resort_id,
      resort_name: connection.to_resort_name,
    }))
  ));
  const [form, setForm] = useState(() => ({
    name: lift.name || '',
    lift_type: lift.lift_type || 'fixed_grip',
    queue_mode: lift.queue_mode === 'dual' ? 'dual' : 'single',
    status: initialDeclaredStatus,
    active_runs_count: Number(lift.active_runs_count ?? 0),
    total_runs_count: Number(lift.total_runs_count ?? 1),
    vertical_feet: Number(lift.vertical_feet ?? 0),
    ride_time_minutes: Number(lift.ride_time_minutes ?? 5),
    uphill_capacity_per_hour: Number(lift.uphill_capacity_per_hour ?? 1200),
    traverse_warning: lift.traverse_warning || '',
    terrain_difficulty: Array.isArray(lift.terrain_difficulty) ? [...lift.terrain_difficulty] : [],
  }));
  const [zones, setZones] = useState(() => ({
    queue_entry_geofence: lift.queue_entry_geofence,
    chair_load_geofence: lift.chair_load_geofence,
    top_unload_geofence: lift.top_unload_geofence,
  }));
  const [activeZone, setActiveZone] = useState('queue_entry_geofence');
  const [localError, setLocalError] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const setField = (key, value) => setForm((previous) => ({ ...previous, [key]: value }));

  const handleStatusChange = (nextStatus) => {
    setForm((previous) => {
      let activeRuns = Number(previous.active_runs_count) || 0;
      const totalRuns = Number(previous.total_runs_count) || 0;
      if (nextStatus !== 'open') activeRuns = 0;
      else if (activeRuns === 0) activeRuns = Math.max(1, totalRuns);
      return { ...previous, status: nextStatus, active_runs_count: activeRuns };
    });
  };

  const toggleTerrain = (item) => {
    setForm((previous) => ({
      ...previous,
      terrain_difficulty: previous.terrain_difficulty.includes(item)
        ? previous.terrain_difficulty.filter((value) => value !== item)
        : [...previous.terrain_difficulty, item],
    }));
  };

  const toggleAccessible = (id) => {
    setAccessibleIds((previous) => (previous.includes(id) ? previous.filter((value) => value !== id) : [...previous, id]));
  };

  const layers = useMemo(() => [
    { key: 'perimeter', label: 'Mountain area', color: '#0284C7', value: perimeter, editable: false, dashed: true, fillOpacity: 0.04 },
    ...ZONE_TABS.map((zone) => ({ key: zone.key, label: zone.label, color: zone.color, value: zones[zone.key], editable: true, boxSize: LIFT_ZONE_BOX_SIZES_METERS[zone.key] })),
  ], [perimeter, zones]);

  const handleSubmit = (event) => {
    event.preventDefault();
    setLocalError(null);
    const name = form.name.trim();
    if (!name) {
      setLocalError('Enter a lift name.');
      return;
    }
    for (const zone of ZONE_TABS) {
      if (!hasMinimumVertices(zones[zone.key])) {
        setLocalError(`The ${zone.label.toLowerCase()} zone needs at least 3 points.`);
        return;
      }
    }
    const activeRuns = Math.round(Number(form.active_runs_count));
    const totalRuns = Math.round(Number(form.total_runs_count));
    const vertical = Math.round(Number(form.vertical_feet));
    const rideTime = Number(form.ride_time_minutes);
    const capacity = Math.round(Number(form.uphill_capacity_per_hour));
    if (!Number.isFinite(activeRuns) || activeRuns < 0 || !Number.isFinite(totalRuns) || totalRuns < 0) {
      setLocalError('Run counts must be whole numbers of 0 or more.');
      return;
    }
    if (activeRuns > totalRuns) {
      setLocalError('Active runs cannot be more than total runs.');
      return;
    }
    if (!Number.isFinite(vertical) || vertical < 0) {
      setLocalError('Vertical feet must be a number of 0 or more.');
      return;
    }
    if (!Number.isFinite(rideTime) || rideTime <= 0 || rideTime > 60) {
      setLocalError('Ride time must be more than 0 and at most 60 minutes.');
      return;
    }
    if (!Number.isFinite(capacity) || capacity <= 0) {
      setLocalError('Riders per hour must be a positive number.');
      return;
    }
    const payload = {
      name,
      lift_type: form.lift_type,
      queue_mode: form.queue_mode,
      active_runs_count: activeRuns,
      total_runs_count: totalRuns,
      vertical_feet: vertical,
      ride_time_minutes: rideTime,
      uphill_capacity_per_hour: capacity,
      terrain_difficulty: form.terrain_difficulty,
      traverse_warning: form.traverse_warning.trim() || null,
      accessible_lift_ids: [
        ...accessibleIds.filter((id) => sameResortLifts.some((item) => item.id === id)),
        ...externalConnections.map((item) => item.lift_id),
      ],
      queue_entry_geofence: zones.queue_entry_geofence,
      chair_load_geofence: zones.chair_load_geofence,
      top_unload_geofence: zones.top_unload_geofence,
    };
    // Only send status when the base status changes, so editing other fields
    // never clears a status that phone motion set.
    if (form.status !== initialDeclaredStatus) payload.status = form.status;
    onSave(payload);
  };

  const shownError = localError || error;

  return (
    <form onSubmit={handleSubmit} data-testid="admin-lift-editor" className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-display text-base font-bold text-ink">Edit {lift.name}</h3>
          <p className="mt-0.5 text-xs leading-relaxed text-muted">Change lift details, status, accessible lifts, and the three map zones.</p>
        </div>
        <button type="button" onClick={onCancel} aria-label="Close lift editor" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-muted transition hover:text-ink">
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className="text-xs font-bold text-ink">
          Lift name
          <input
            data-testid="admin-lift-edit-name"
            value={form.name}
            onChange={(event) => setField('name', event.target.value)}
            className="field mt-1"
            required
          />
        </label>
        <label className="text-xs font-bold text-ink">
          Lift type
          <select
            data-testid="admin-lift-edit-type"
            value={form.lift_type}
            onChange={(event) => setField('lift_type', event.target.value)}
            className="field mt-1"
          >
            {LIFT_TYPES.map((type) => (
              <option key={type} value={type}>{LIFT_TYPE_LABELS[type] || type}</option>
            ))}
          </select>
        </label>
        <label className="text-xs font-bold text-ink">
          Base status
          <select
            data-testid="admin-lift-edit-status"
            value={form.status}
            onChange={(event) => handleStatusChange(event.target.value)}
            className="field mt-1"
          >
            {STATUSES.map((status) => (
              <option key={status} value={status}>{STATUS_LABELS[status] || status}</option>
            ))}
          </select>
        </label>
        <label className="text-xs font-bold text-ink">
          Queue lines
          <select
            data-testid="admin-lift-edit-queue-mode"
            value={form.queue_mode}
            onChange={(event) => setField('queue_mode', event.target.value)}
            className="field mt-1"
          >
            <option value="single">One line</option>
            <option value="dual">Two lines (left and right)</option>
          </select>
          <span className="mt-1 block text-[11px] font-medium leading-relaxed text-muted">
            Left and right are as you ski toward the bottom of the lift. For two lines, vrtIQ times each side and suggests the faster one.
          </span>
        </label>
        <label className="text-xs font-bold text-ink">
          Active runs
          <input
            data-testid="admin-lift-edit-active-runs"
            type="number"
            min="0"
            step="1"
            value={form.active_runs_count}
            onChange={(event) => setField('active_runs_count', event.target.value)}
            className="field mt-1"
          />
        </label>
        <label className="text-xs font-bold text-ink">
          Total runs
          <input
            data-testid="admin-lift-edit-total-runs"
            type="number"
            min="0"
            step="1"
            value={form.total_runs_count}
            onChange={(event) => setField('total_runs_count', event.target.value)}
            className="field mt-1"
          />
        </label>
        <label className="text-xs font-bold text-ink">
          Vertical feet
          <input
            data-testid="admin-lift-edit-vertical"
            type="number"
            min="0"
            step="1"
            value={form.vertical_feet}
            onChange={(event) => setField('vertical_feet', event.target.value)}
            className="field mt-1"
          />
        </label>
        <label className="text-xs font-bold text-ink">
          Official ride time (minutes)
          <input
            data-testid="admin-lift-edit-ride-time"
            type="number"
            min="0.5"
            max="60"
            step="0.5"
            value={form.ride_time_minutes}
            onChange={(event) => setField('ride_time_minutes', event.target.value)}
            className="field mt-1"
          />
        </label>
        <label className="text-xs font-bold text-ink">
          Riders per hour
          <input
            data-testid="admin-lift-edit-capacity"
            type="number"
            min="1"
            step="1"
            value={form.uphill_capacity_per_hour}
            onChange={(event) => setField('uphill_capacity_per_hour', event.target.value)}
            className="field mt-1"
          />
        </label>
        <label className="text-xs font-bold text-ink sm:col-span-2 lg:col-span-1">
          Flat exit note <span className="font-medium text-muted">(optional)</span>
          <input
            data-testid="admin-lift-edit-traverse-warning"
            value={form.traverse_warning}
            onChange={(event) => setField('traverse_warning', event.target.value)}
            placeholder="e.g. Verified flat exit at the top"
            className="field mt-1"
          />
        </label>
      </div>

      <fieldset>
        <legend className="text-xs font-bold text-ink">Terrain served</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {TERRAIN.map((item) => {
            const checked = form.terrain_difficulty.includes(item);
            return (
              <label
                key={item}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                  checked ? 'border-skyborder bg-skyfill text-skytext' : 'border-line bg-surface text-muted hover:text-ink'
                }`}
              >
                <input
                  data-testid={`admin-lift-edit-terrain-${item}`}
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleTerrain(item)}
                  className="h-3.5 w-3.5 rounded border-line"
                />
                {TERRAIN_LABELS[item] || item}
              </label>
            );
          })}
        </div>
      </fieldset>

      <AccessibleLiftsChecklist
        lifts={sameResortLifts}
        selectedIds={accessibleIds}
        onToggle={toggleAccessible}
        onSelectAll={() => setAccessibleIds(sameResortLifts.map((item) => item.id))}
        onClear={() => setAccessibleIds([])}
        disabled={saving || deleting}
        testIdPrefix="admin-lift-access"
      />

      <CrossResortConnectionPicker
        resorts={resorts}
        allLifts={allLifts}
        currentResortId={lift.resort_id}
        currentLiftId={lift.id}
        selected={externalConnections}
        onChange={setExternalConnections}
        disabled={saving || deleting}
      />

      <div className="rounded-2xl border border-line bg-canvas/60 p-3.5">
        <div className="mb-2">
          <h4 className="font-display text-sm font-bold text-ink">Lift zones on the map</h4>
          <p className="mt-0.5 text-xs leading-relaxed text-muted">
            Pick a zone, then drag its dots, or type a coordinate above the map to make a box of the standard size around it. Tap + on a line to add a point. Keep all three zones inside the blue mountain area.
          </p>
        </div>
        <div className="mb-2 flex flex-wrap gap-1.5" role="group" aria-label="Choose a lift zone to edit">
          {ZONE_TABS.map((zone) => {
            const active = activeZone === zone.key;
            return (
              <button
                key={zone.key}
                type="button"
                data-testid={`lift-map-tab-${zone.key}`}
                aria-pressed={active}
                onClick={() => setActiveZone(zone.key)}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-xs font-semibold transition ${
                  active ? 'bg-ink text-onink' : 'border border-line bg-surface text-muted hover:text-ink'
                }`}
              >
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: zone.color }} />
                {zone.label}
              </button>
            );
          })}
        </div>
        <GeofenceMapEditor
          layers={layers}
          activeKey={activeZone}
          fitKey={`lift-${lift.id}-${activeZone}`}
          fitActiveOnly
          onChange={(key, geometry) => {
            setZones((previous) => ({ ...previous, [key]: geometry }));
            setLocalError(null);
          }}
          testId="lift-map"
          heightClass="h-[320px] sm:h-[400px]"
        />
      </div>

      {shownError && (
        <div role="alert" data-testid="admin-lift-edit-error" className="rounded-xl border border-line bg-peakfill px-3 py-2 text-xs font-medium text-peaktext">
          {shownError}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
        <div className="flex flex-wrap items-center gap-2">
          <button type="submit" data-testid="admin-lift-save" disabled={saving || deleting} className="btn-primary !min-h-[40px] !px-4 !py-2">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            {saving ? 'Saving…' : 'Save changes'}
          </button>
          <button type="button" data-testid="admin-lift-cancel" onClick={onCancel} disabled={saving} className="btn-secondary !min-h-[40px] !px-3.5 !py-2">
            Cancel
          </button>
        </div>

        {!confirmDelete && (
          <button
            type="button"
            data-testid="admin-lift-delete"
            onClick={() => setConfirmDelete(true)}
            disabled={saving || deleting}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-full border border-line bg-surface px-3.5 py-2 text-sm font-semibold text-peaktext transition hover:bg-peakfill disabled:opacity-50"
          >
            <Trash2 className="h-4 w-4" />
            Delete lift
          </button>
        )}
      </div>

      {confirmDelete && (
        <div data-testid="admin-lift-delete-confirm" className="rounded-2xl border border-line bg-peakfill/60 px-3.5 py-3">
          <p className="text-sm font-semibold text-ink">Delete {lift.name}?</p>
          <p className="mt-0.5 text-xs text-muted">This cannot be undone. Wait reports and predictions for this lift are removed too.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              data-testid="admin-confirm-delete-lift"
              onClick={onDelete}
              disabled={deleting}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-full bg-peaktext px-4 py-2 text-sm font-semibold text-onink transition hover:opacity-90 disabled:opacity-50"
            >
              {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
              {deleting ? 'Deleting…' : 'Yes, delete lift'}
            </button>
            <button
              type="button"
              data-testid="admin-cancel-delete-lift"
              onClick={() => setConfirmDelete(false)}
              disabled={deleting}
              className="btn-secondary !min-h-[40px] !px-3.5 !py-2"
            >
              Keep it
            </button>
          </div>
        </div>
      )}
    </form>
  );
}
