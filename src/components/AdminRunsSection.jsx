// Admin list and editor for resort runs. Staff can add runs by hand, edit any
// saved run, and remove runs. Website sync keeps staff-added runs in place.

import React, { useMemo, useState } from 'react';
import { Loader2, Mountain, Pencil, Plus, Save, Trash2, X } from 'lucide-react';
import { api } from '@/api/client';
import { formatRelativeTime } from '@/lib/format';
import { humanizeRunValue, runDifficultyBadge, runGroomedLabel, runStatusClass } from '@/lib/runs';
import { sortRuns } from '@/lib/sortLists';

const STATUS_OPTIONS = [
  { value: 'open', label: 'Open' },
  { value: 'closed', label: 'Closed' },
  { value: 'hold', label: 'On hold' },
  { value: 'unknown', label: 'Unknown' },
];

const DIFFICULTY_OPTIONS = [
  { value: '', label: 'Unrated' },
  { value: 'green', label: 'Beginner' },
  { value: 'blue', label: 'Intermediate' },
  { value: 'black', label: 'Advanced' },
  { value: 'double_black', label: 'Expert' },
  { value: 'terrain_park', label: 'Terrain park' },
  { value: 'gate', label: 'Gate' },
];

const KIND_OPTIONS = [
  { value: 'trail', label: 'Trail' },
  { value: 'non_designated_trail', label: 'Non-designated trail' },
  { value: 'terrain_park', label: 'Terrain park' },
  { value: 'pipe', label: 'Pipe' },
  { value: 'gate', label: 'Gate' },
];

const GROOMED_OPTIONS = [
  { value: '', label: 'Not set' },
  { value: 'yes', label: 'Groomed' },
  { value: 'no', label: 'Not groomed' },
];

function emptyForm() {
  return {
    name: '',
    status: 'open',
    difficulty: '',
    kind: 'trail',
    groomed: '',
    length: '',
    comment: '',
    served_lift_ids: [],
  };
}

function formForRun(run, servedLiftIds = []) {
  if (!run) return { ...emptyForm(), served_lift_ids: [...servedLiftIds] };
  return {
    name: run.name || '',
    status: run.status || 'open',
    difficulty: run.difficulty || '',
    kind: run.kind || 'trail',
    groomed: run.groomed === true ? 'yes' : run.groomed === false ? 'no' : '',
    length: run.length || '',
    comment: run.comment || '',
    served_lift_ids: [...new Set(servedLiftIds)],
  };
}

function statusChoices(current) {
  if (STATUS_OPTIONS.some((option) => option.value === current)) return STATUS_OPTIONS;
  return [...STATUS_OPTIONS, { value: current, label: humanizeRunValue(current) }];
}

function difficultyChoices(current, run) {
  const base = DIFFICULTY_OPTIONS.map((option) => (
    option.value === '' && run && !run.difficulty && run.difficulty_label
      ? { ...option, label: run.difficulty_label }
      : option
  ));
  if (!current || base.some((option) => option.value === current)) return base;
  return [...base, { value: current, label: humanizeRunValue(current) }];
}

function kindChoices(current) {
  if (KIND_OPTIONS.some((option) => option.value === current)) return KIND_OPTIONS;
  return [...KIND_OPTIONS, { value: current, label: humanizeRunValue(current) }];
}

export default function AdminRunsSection({
  resortId,
  resortName = '',
  runs = null,
  lifts = [],
  canEdit = false,
  onChanged,
}) {
  const items = useMemo(() => (Array.isArray(runs?.items) ? runs.items : []), [runs]);
  const sorted = useMemo(() => sortRuns(items), [items]);
  const liftNameById = useMemo(() => new Map(lifts.map((lift) => [lift.id, lift.name])), [lifts]);
  const [formOpen, setFormOpen] = useState(false);
  const [editingRun, setEditingRun] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [error, setError] = useState(null);

  const openCount = items.filter((run) => run.status === 'open').length;
  const closedCount = items.length - openCount;
  const manualCount = items.filter((run) => run.source === 'manual').length;

  const servedLiftIdsFor = (run) => {
    if (!run) return [];
    const ids = new Set(Array.isArray(run.served_lift_ids) ? run.served_lift_ids : []);
    for (const lift of lifts) {
      if ((lift.runs_served || []).some((item) => item.id === run.id)) ids.add(lift.id);
    }
    return lifts.filter((lift) => ids.has(lift.id)).map((lift) => lift.id);
  };

  const setField = (key, value) => setForm((previous) => ({ ...previous, [key]: value }));

  const closeForm = () => {
    setFormOpen(false);
    setEditingRun(null);
    setForm(emptyForm());
    setError(null);
  };

  const openAdd = () => {
    setEditingRun(null);
    setForm(emptyForm());
    setError(null);
    setConfirmDeleteId(null);
    setFormOpen(true);
  };

  const openEdit = (run) => {
    const isManual = run.source === 'manual';
    const manualLiftIds = isManual
      ? (Array.isArray(run.served_lift_ids) ? run.served_lift_ids : []).filter((id) => liftNameById.has(id))
      : [];
    setEditingRun(run);
    setForm(formForRun(run, manualLiftIds));
    setError(null);
    setConfirmDeleteId(null);
    setFormOpen(true);
  };

  const toggleLift = (liftId) => {
    setForm((previous) => ({
      ...previous,
      served_lift_ids: previous.served_lift_ids.includes(liftId)
        ? previous.served_lift_ids.filter((id) => id !== liftId)
        : [...previous.served_lift_ids, liftId],
    }));
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError(null);
    const name = form.name.trim();
    if (!name) {
      setError('Enter a run name.');
      return;
    }
    const manualRun = !editingRun || editingRun.source === 'manual';
    const payload = {
      name,
      status: form.status,
      kind: form.kind,
      groomed: form.groomed === 'yes' ? true : form.groomed === 'no' ? false : null,
      length: form.length.trim() || null,
      comment: form.comment.trim() || null,
    };
    // Website run lift links and custom difficulty labels come from the resort
    // report. Only send fields that staff can own or change.
    if (manualRun) payload.served_lift_ids = form.served_lift_ids;
    if (manualRun || form.difficulty !== (editingRun?.difficulty || '')) {
      payload.difficulty = form.difficulty || null;
    }
    setSaving(true);
    try {
      if (editingRun) {
        await api.admin.updateRun(editingRun.id, payload);
        setFormOpen(false);
        setEditingRun(null);
        setForm(emptyForm());
        await onChanged?.(`Saved run ${name}.`);
      } else {
        await api.admin.createRun(resortId, payload);
        setFormOpen(false);
        setForm(emptyForm());
        await onChanged?.(`Added run ${name}.`);
      }
    } catch (saveError) {
      setError(saveError?.message || 'Could not save the run.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (run) => {
    setDeletingId(run.id);
    setError(null);
    try {
      await api.admin.deleteRun(run.id);
      setConfirmDeleteId(null);
      if (editingRun?.id === run.id) {
        setFormOpen(false);
        setEditingRun(null);
        setForm(emptyForm());
      }
      await onChanged?.(`Deleted run ${run.name}.`);
    } catch (deleteError) {
      setError(deleteError?.message || 'Could not delete the run.');
    } finally {
      setDeletingId(null);
    }
  };

  const isWebsiteRun = Boolean(editingRun && editingRun.source !== 'manual');
  const editingLiftNames = editingRun
    ? servedLiftIdsFor(editingRun).map((id) => liftNameById.get(id)).filter(Boolean)
    : [];

  return (
    <section data-testid="admin-runs-section" className="card p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-ink text-onink">
            <Mountain className="h-4 w-4" />
          </span>
          <div>
            <h2 className="font-display text-base font-bold text-ink">
              Runs &amp; trails at {resortName || 'this mountain'}
            </h2>
            <p className="mt-0.5 max-w-3xl text-xs leading-relaxed text-muted">
              {openCount} open · {closedCount} closed · {items.length} total
              {manualCount > 0 ? ` · ${manualCount} added by staff` : ''}
              {runs?.area ? ` · ${runs.area}` : ''}
              {runs?.synced_at ? ` · website sync ${formatRelativeTime(runs.synced_at)}` : ''}
            </p>
            <p className="mt-1 max-w-3xl text-[11px] leading-relaxed text-muted">
              Add runs the resort report does not list. Staff-added runs stay when the website runs sync. A website sync replaces the details of website runs.
            </p>
          </div>
        </div>
        {canEdit && (
          <button
            type="button"
            data-testid="admin-add-run-toggle"
            aria-expanded={formOpen && !editingRun}
            onClick={() => (formOpen && !editingRun ? closeForm() : openAdd())}
            className="btn-secondary !min-h-[40px] !px-3.5 !py-2"
          >
            <Plus className={`h-4 w-4 ${formOpen && !editingRun ? 'rotate-45' : ''} transition`} />
            Add run
          </button>
        )}
      </div>

      {error && !formOpen && (
        <div role="alert" data-testid="admin-run-error" className="mb-3 rounded-xl border border-line bg-peakfill px-3 py-2 text-xs font-medium text-peaktext">
          {error}
        </div>
      )}

      {formOpen && canEdit && (
        <form onSubmit={handleSubmit} data-testid="admin-run-form" className="mb-3 rounded-2xl border border-line bg-canvas/60 p-3.5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="font-display text-sm font-bold text-ink">
                {editingRun ? `Edit ${editingRun.name}` : 'Add a run'}
              </h3>
              <p className="mt-0.5 text-xs leading-relaxed text-muted">
                {isWebsiteRun
                  ? 'Edit the run details shown on the board. The next website sync replaces these details.'
                  : 'Choose which lifts serve this run so lift cards and voice cues can name it.'}
              </p>
            </div>
            <button
              type="button"
              onClick={closeForm}
              aria-label="Close run editor"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-muted transition hover:text-ink"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label className="text-xs font-bold text-ink">
              Run name
              <input
                data-testid="admin-run-name"
                value={form.name}
                onChange={(event) => setField('name', event.target.value)}
                placeholder="e.g. Easy Street"
                className="field mt-1"
                required
              />
            </label>
            <label className="text-xs font-bold text-ink">
              Status
              <select
                data-testid="admin-run-status"
                value={form.status}
                onChange={(event) => setField('status', event.target.value)}
                className="field mt-1"
              >
                {statusChoices(form.status).map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </label>
            <label className="text-xs font-bold text-ink">
              Difficulty
              <select
                data-testid="admin-run-difficulty"
                value={form.difficulty}
                onChange={(event) => setField('difficulty', event.target.value)}
                className="field mt-1"
              >
                {difficultyChoices(form.difficulty, editingRun).map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </label>
            <label className="text-xs font-bold text-ink">
              Kind
              <select
                data-testid="admin-run-kind"
                value={form.kind}
                onChange={(event) => setField('kind', event.target.value)}
                className="field mt-1"
              >
                {kindChoices(form.kind).map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </label>
            <label className="text-xs font-bold text-ink">
              Grooming
              <select
                data-testid="admin-run-groomed"
                value={form.groomed}
                onChange={(event) => setField('groomed', event.target.value)}
                className="field mt-1"
              >
                {GROOMED_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </label>
            <label className="text-xs font-bold text-ink">
              Length <span className="font-medium text-muted">(optional)</span>
              <input
                data-testid="admin-run-length"
                value={form.length}
                onChange={(event) => setField('length', event.target.value)}
                placeholder="e.g. 1200 ft"
                className="field mt-1"
              />
            </label>
            <label className="text-xs font-bold text-ink sm:col-span-2 lg:col-span-3">
              Comment <span className="font-medium text-muted">(optional)</span>
              <input
                data-testid="admin-run-comment"
                value={form.comment}
                onChange={(event) => setField('comment', event.target.value)}
                placeholder="e.g. Narrow at the top"
                className="field mt-1"
              />
            </label>
          </div>

          {isWebsiteRun && (
            <p className="mt-3 rounded-xl border border-line bg-surface/70 px-3 py-2 text-[11px] font-medium leading-relaxed text-muted">
              Lifts that serve this run come from the resort website report.
              {editingLiftNames.length > 0 ? ` Now served by ${editingLiftNames.join(', ')}.` : ''}
              {' '}Staff lift links can be set on runs added by staff.
            </p>
          )}

          {!isWebsiteRun && lifts.length > 0 && (
            <fieldset className="mt-3">
              <legend className="text-xs font-bold text-ink">Lifts that serve this run</legend>
              <div className="mt-2 flex flex-wrap gap-2">
                {lifts.map((lift) => {
                  const checked = form.served_lift_ids.includes(lift.id);
                  return (
                    <label
                      key={lift.id}
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                        checked ? 'border-skyborder bg-skyfill text-skytext' : 'border-line bg-surface text-muted hover:text-ink'
                      }`}
                    >
                      <input
                        data-testid={`admin-run-lift-${lift.id}`}
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleLift(lift.id)}
                        className="h-3.5 w-3.5 rounded border-line"
                      />
                      {lift.name}
                    </label>
                  );
                })}
              </div>
            </fieldset>
          )}

          {error && (
            <div role="alert" data-testid="admin-run-error" className="mt-3 rounded-xl border border-line bg-peakfill px-3 py-2 text-xs font-medium text-peaktext">
              {error}
            </div>
          )}

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button type="submit" data-testid="admin-run-save" disabled={saving} className="btn-primary !min-h-[40px] !px-4 !py-2">
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              {saving ? 'Saving…' : (editingRun ? 'Save run' : 'Add run')}
            </button>
            <button type="button" data-testid="admin-run-cancel" onClick={closeForm} disabled={saving} className="btn-secondary !min-h-[40px] !px-3.5 !py-2">
              Cancel
            </button>
          </div>
        </form>
      )}

      {items.length === 0 ? (
        <p className="rounded-xl border border-dashed border-line bg-canvas/50 px-3.5 py-4 text-xs font-medium text-muted">
          {canEdit
            ? 'No runs are listed for this mountain yet. Use Add run to add one by hand.'
            : 'No runs are listed for this mountain yet.'}
        </p>
      ) : (
        <ul className="space-y-2" data-testid="admin-runs-list">
          {sorted.map((run) => {
            const badge = runDifficultyBadge(run);
            const groomedLabel = runGroomedLabel(run);
            const liftNames = servedLiftIdsFor(run).map((id) => liftNameById.get(id)).filter(Boolean);
            const busy = deletingId === run.id;
            return (
              <li key={run.id} data-testid={`admin-run-row-${run.id}`} className="rounded-2xl border border-line bg-canvas/40 p-3.5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        aria-hidden="true"
                        className={`inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full border px-1 text-[10px] font-bold leading-none ${badge.className}`}
                      >
                        {badge.symbol}
                      </span>
                      <span className="font-display text-sm font-bold text-ink sm:text-base">{run.name}</span>
                      <span className="text-[11px] font-semibold text-muted">{badge.label}</span>
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${runStatusClass(run.status)}`}>
                        {humanizeRunValue(run.status)}
                      </span>
                      {run.source === 'manual' && (
                        <span className="rounded-full bg-skyfill px-2.5 py-0.5 text-[10px] font-bold text-skytext">Added by staff</span>
                      )}
                    </div>
                    <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-medium text-muted">
                      <span>{humanizeRunValue(run.kind || 'trail')}</span>
                      {groomedLabel && <span>· {groomedLabel}</span>}
                      {run.length && <span>· {run.length}</span>}
                      {liftNames.length > 0 && <span>· Served by {liftNames.join(', ')}</span>}
                    </p>
                    {run.comment && (
                      <p className="mt-1 text-[11px] leading-relaxed text-muted">{run.comment}</p>
                    )}
                  </div>
                  {canEdit && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        data-testid={`admin-edit-run-${run.id}`}
                        aria-label={`Edit ${run.name}`}
                        onClick={() => openEdit(run)}
                        disabled={busy}
                        className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-2 text-xs font-semibold text-ink transition hover:bg-canvas disabled:opacity-50"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        Edit
                      </button>
                      <button
                        type="button"
                        data-testid={`admin-delete-run-${run.id}`}
                        aria-label={`Delete ${run.name}`}
                        onClick={() => { setConfirmDeleteId(run.id); setError(null); }}
                        disabled={busy}
                        className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-2 text-xs font-semibold text-peaktext transition hover:bg-peakfill disabled:opacity-50"
                      >
                        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                        Delete
                      </button>
                    </div>
                  )}
                </div>

                {confirmDeleteId === run.id && (
                  <div data-testid={`admin-run-delete-confirm-${run.id}`} className="mt-3 rounded-2xl border border-line bg-peakfill/60 px-3.5 py-3">
                    <p className="text-sm font-semibold text-ink">Delete {run.name}?</p>
                    <p className="mt-0.5 text-xs text-muted">
                      {run.source === 'manual'
                        ? 'This removes the run from the board and from lift cards.'
                        : 'This removes the run now. The next website sync can add it back.'}
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        data-testid={`admin-confirm-delete-run-${run.id}`}
                        onClick={() => handleDelete(run)}
                        disabled={busy}
                        className="inline-flex min-h-[40px] items-center gap-2 rounded-full bg-peaktext px-4 py-2 text-sm font-semibold text-onink transition hover:opacity-90 disabled:opacity-50"
                      >
                        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                        {busy ? 'Deleting…' : 'Yes, delete run'}
                      </button>
                      <button
                        type="button"
                        data-testid={`admin-cancel-delete-run-${run.id}`}
                        onClick={() => setConfirmDeleteId(null)}
                        disabled={busy}
                        className="btn-secondary !min-h-[40px] !px-3.5 !py-2"
                      >
                        Keep it
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
