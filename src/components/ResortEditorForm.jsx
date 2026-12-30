// Admin form for resort details, map area, and status feed settings.

import React, { useMemo, useState } from 'react';
import { Loader2, Save, Trash2, X } from 'lucide-react';
import GeofenceMapEditor from './GeofenceMapEditor';
import { PASS_TIER_LABELS } from '@/lib/format';
import { RESORT_BOX_SIZE_METERS, hasMinimumVertices } from '@/lib/mapGeometry';

const PASS_TIERS = ['independent', 'mid_tier', 'mega_pass'];
const LIFT_ZONE_KEYS = ['queue_entry_geofence', 'chair_load_geofence', 'top_unload_geofence'];

export default function ResortEditorForm({
  resort,
  lifts = [],
  canDelete = false,
  saving = false,
  deleting = false,
  error = null,
  onSave,
  onCancel,
  onDelete,
}) {
  const [form, setForm] = useState(() => ({
    name: resort.name || '',
    region: resort.region || '',
    timezone: resort.timezone || 'America/Los_Angeles',
    pass_tier: resort.pass_tier || 'independent',
    base_elevation_ft: resort.base_elevation_ft ?? 0,
    summit_elevation_ft: resort.summit_elevation_ft ?? 0,
    is_active: resort.is_active !== false,
    runs_feed_type: resort.runs_feed_type === 'reportpal' ? 'reportpal' : 'manual',
    runs_feed_url: resort.runs_feed_url || '',
    runs_feed_area: resort.runs_feed_area || '',
  }));
  const [perimeter, setPerimeter] = useState(resort.perimeter_polygon);
  const [localError, setLocalError] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const setField = (key, value) => setForm((previous) => ({ ...previous, [key]: value }));

  const layers = useMemo(() => {
    const list = [{ key: 'perimeter', label: 'Mountain area', color: '#0284C7', value: perimeter, editable: true, boxSize: RESORT_BOX_SIZE_METERS }];
    for (const lift of lifts) {
      for (const zoneKey of LIFT_ZONE_KEYS) {
        if (lift[zoneKey]) {
          list.push({
            key: `${lift.id}-${zoneKey}`,
            label: lift.name,
            color: '#F59E0B',
            value: lift[zoneKey],
            editable: false,
            fillOpacity: 0.07,
          });
        }
      }
    }
    return list;
  }, [perimeter, lifts]);

  const handleSubmit = (event) => {
    event.preventDefault();
    setLocalError(null);
    const name = form.name.trim();
    if (!name) {
      setLocalError('Enter a mountain name.');
      return;
    }
    if (!hasMinimumVertices(perimeter)) {
      setLocalError('The mountain area needs at least 3 points.');
      return;
    }
    const base = Math.round(Number(form.base_elevation_ft));
    const summit = Math.round(Number(form.summit_elevation_ft));
    if (!Number.isFinite(base) || base < 0 || !Number.isFinite(summit) || summit < 0) {
      setLocalError('Enter base and summit elevations as numbers of 0 or more.');
      return;
    }
    if (summit < base) {
      setLocalError('Summit elevation must be at least the base elevation.');
      return;
    }
    if (!form.timezone.trim()) {
      setLocalError('Enter a timezone, for example America/Los_Angeles.');
      return;
    }
    const runsUrl = form.runs_feed_url.trim();
    const runsArea = form.runs_feed_area.trim();
    if (form.runs_feed_type !== 'manual') {
      if (!runsUrl) {
        setLocalError('Enter the resort runs page URL.');
        return;
      }
      if (!/^https?:\/\//i.test(runsUrl)) {
        setLocalError('The runs page URL must start with http:// or https://.');
        return;
      }
      if (!runsArea) {
        setLocalError('Enter the area name on the runs report, for example Alpental.');
        return;
      }
    }
    onSave({
      name,
      region: form.region.trim(),
      timezone: form.timezone.trim(),
      pass_tier: form.pass_tier,
      base_elevation_ft: base,
      summit_elevation_ft: summit,
      is_active: form.is_active,
      perimeter_polygon: perimeter,
      runs_feed_type: form.runs_feed_type,
      runs_feed_url: runsUrl || null,
      runs_feed_area: runsArea || null,
    });
  };

  const shownError = localError || error;

  return (
    <form onSubmit={handleSubmit} data-testid="admin-resort-editor" className="card mt-4 p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-ink text-onink"><Save className="h-4 w-4" /></span>
          <div>
            <h2 className="font-display text-base font-bold text-ink">Edit {resort.name}</h2>
            <p className="mt-0.5 max-w-3xl text-xs leading-relaxed text-muted">
              Change the mountain details and set the mountain area on the map. Drag the blue points, or type a coordinate to make a box. Amber boxes show lift zones.
            </p>
          </div>
        </div>
        <button type="button" onClick={onCancel} aria-label="Close mountain editor" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-muted transition hover:text-ink">
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className="text-xs font-bold text-ink">
          Mountain name
          <input
            data-testid="admin-resort-edit-name"
            value={form.name}
            onChange={(event) => setField('name', event.target.value)}
            className="field mt-1"
            required
          />
        </label>
        <label className="text-xs font-bold text-ink">
          Region
          <input
            data-testid="admin-resort-edit-region"
            value={form.region}
            onChange={(event) => setField('region', event.target.value)}
            placeholder="e.g. Snoqualmie Pass, WA"
            className="field mt-1"
          />
        </label>
        <label className="text-xs font-bold text-ink">
          Timezone
          <input
            data-testid="admin-resort-edit-timezone"
            value={form.timezone}
            onChange={(event) => setField('timezone', event.target.value)}
            placeholder="America/Los_Angeles"
            className="field mt-1"
          />
        </label>
        <label className="text-xs font-bold text-ink">
          Pass type
          <select
            data-testid="admin-resort-edit-pass-tier"
            value={form.pass_tier}
            onChange={(event) => setField('pass_tier', event.target.value)}
            className="field mt-1"
          >
            {PASS_TIERS.map((tier) => (
              <option key={tier} value={tier}>{PASS_TIER_LABELS[tier] || tier}</option>
            ))}
          </select>
        </label>
        <label className="text-xs font-bold text-ink">
          Base elevation (ft)
          <input
            data-testid="admin-resort-edit-base"
            type="number"
            min="0"
            step="1"
            value={form.base_elevation_ft}
            onChange={(event) => setField('base_elevation_ft', event.target.value)}
            className="field mt-1"
          />
        </label>
        <label className="text-xs font-bold text-ink">
          Summit elevation (ft)
          <input
            data-testid="admin-resort-edit-summit"
            type="number"
            min="0"
            step="1"
            value={form.summit_elevation_ft}
            onChange={(event) => setField('summit_elevation_ft', event.target.value)}
            className="field mt-1"
          />
        </label>
      </div>

      <label className="mt-3 inline-flex items-center gap-2 text-xs font-semibold text-ink">
        <input
          data-testid="admin-resort-edit-active"
          type="checkbox"
          checked={form.is_active}
          onChange={(event) => setField('is_active', event.target.checked)}
          className="h-4 w-4 rounded border-line text-skytext"
        />
        Show this mountain on the public board
      </label>

      <div className="mt-4 rounded-2xl border border-line bg-canvas/50 p-3.5">
        <div className="mb-2">
          <h3 className="font-display text-sm font-bold text-ink">Mountain area on the map</h3>
          <p className="mt-0.5 text-xs leading-relaxed text-muted">
            Drag a dot to move it, or type a coordinate above the map to make a box. Tap + on a line to add a point. Tap a dot, then Remove point to delete it. Keep every lift zone (amber) inside the blue area.
          </p>
        </div>
        <GeofenceMapEditor
          layers={layers}
          activeKey="perimeter"
          fitKey={`resort-${resort.id}`}
          onChange={(_, geometry) => { setPerimeter(geometry); setLocalError(null); }}
          testId="resort-map"
          legend={[{ label: 'Mountain area', color: '#0284C7' }, { label: 'Lift zones', color: '#F59E0B' }]}
        />
      </div>

      <div className="mt-4 rounded-2xl border border-line bg-canvas/50 p-3.5" data-testid="admin-resort-runs-settings">
        <h3 className="font-display text-sm font-bold text-ink">Runs and lifts from the resort website</h3>
        <p className="mt-0.5 max-w-3xl text-xs leading-relaxed text-muted">
          vrtIQ reads the resort trail report page and stores every run and lift with the status and details the resort publishes. The report also sets each matched lift open or closed and its daily opening and closing times on the board. New lifts get map zones and starter wait curves. The server checks the page every 15 minutes, so phones make no extra requests.
        </p>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label className="text-xs font-bold text-ink">
            Runs source
            <select
              data-testid="admin-resort-edit-runs-type"
              value={form.runs_feed_type}
              onChange={(event) => setField('runs_feed_type', event.target.value)}
              className="field mt-1"
            >
              <option value="manual">No automatic runs source</option>
              <option value="reportpal">Resort trail report page</option>
            </select>
          </label>
          <label className="text-xs font-bold text-ink sm:col-span-2">
            Runs page URL
            <input
              data-testid="admin-resort-edit-runs-url"
              value={form.runs_feed_url}
              onChange={(event) => setField('runs_feed_url', event.target.value)}
              placeholder="https://summitatsnoqualmie.com/alpental/mountain-report"
              className="field mt-1"
            />
          </label>
          <label className="text-xs font-bold text-ink">
            Area name on the report
            <input
              data-testid="admin-resort-edit-runs-area"
              value={form.runs_feed_area}
              onChange={(event) => setField('runs_feed_area', event.target.value)}
              placeholder="e.g. Alpental or Summit West"
              className="field mt-1"
            />
          </label>
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-muted">
          For Summit at Snoqualmie, use the Mountain Report page. Use the area name from that report, such as Alpental, Summit West, or Summit Central.
        </p>
      </div>

      {shownError && (
        <div role="alert" data-testid="admin-resort-edit-error" className="mt-3 rounded-xl border border-line bg-peakfill px-3 py-2 text-xs font-medium text-peaktext">
          {shownError}
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
        <div className="flex flex-wrap items-center gap-2">
          <button type="submit" data-testid="admin-resort-save" disabled={saving || deleting} className="btn-primary !min-h-[40px] !px-4 !py-2">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            {saving ? 'Saving…' : 'Save changes'}
          </button>
          <button type="button" data-testid="admin-resort-cancel" onClick={onCancel} disabled={saving} className="btn-secondary !min-h-[40px] !px-3.5 !py-2">
            Cancel
          </button>
        </div>

        {canDelete && !confirmDelete && (
          <button
            type="button"
            data-testid="admin-resort-delete"
            onClick={() => setConfirmDelete(true)}
            disabled={saving || deleting}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-full border border-line bg-surface px-3.5 py-2 text-sm font-semibold text-peaktext transition hover:bg-peakfill disabled:opacity-50"
          >
            <Trash2 className="h-4 w-4" />
            Delete mountain
          </button>
        )}
      </div>

      {canDelete && confirmDelete && (
        <div data-testid="admin-resort-delete-confirm" className="mt-3 rounded-2xl border border-line bg-peakfill/60 px-3.5 py-3">
          <p className="text-sm font-semibold text-ink">
            Delete {resort.name}{lifts.length > 0 ? ` and its ${lifts.length} lift${lifts.length === 1 ? '' : 's'}` : ''}?
          </p>
          <p className="mt-0.5 text-xs text-muted">This cannot be undone. Wait reports and predictions for this mountain are removed too.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              data-testid="admin-confirm-delete-resort"
              onClick={onDelete}
              disabled={deleting}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-full bg-peaktext px-4 py-2 text-sm font-semibold text-onink transition hover:opacity-90 disabled:opacity-50"
            >
              {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
              {deleting ? 'Deleting…' : 'Yes, delete mountain'}
            </button>
            <button
              type="button"
              data-testid="admin-cancel-delete-resort"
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
