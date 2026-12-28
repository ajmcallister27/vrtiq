// Modal to dispute a ride log entry, fix the current lift, or add a missed ride.
// Wait and elevation estimates are saved only on this device.

import React, { useMemo, useState } from 'react';
import { Clock3, Mountain, Trash2, X } from 'lucide-react';

const WAIT_PRESETS = [0, 5, 10, 15, 20, 30];

function toMinutes(seconds) {
  const value = Number(seconds);
  if (seconds === null || seconds === undefined || seconds === '' || !Number.isFinite(value)) return '';
  return String(Math.round((value / 60) * 10) / 10);
}

function toNumberOrNull(value) {
  if (value === '' || value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function localDateTimeInput(date = new Date()) {
  const pad = (part) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export default function RideEditDialog({
  mode = 'log',
  ride = null,
  currentSnapshot = null,
  resorts = [],
  lifts = [],
  defaultResortId = '',
  onClose,
  onSave,
  onDelete,
}) {
  const liftById = useMemo(() => new Map(lifts.map((lift) => [lift.id, lift])), [lifts]);
  const liftsByResort = useMemo(() => {
    const map = new Map();
    for (const resort of resorts) map.set(resort.id, { id: resort.id, name: resort.name, lifts: [] });
    for (const lift of lifts) {
      if (!map.has(lift.resort_id)) map.set(lift.resort_id, { id: lift.resort_id, name: lift.resort_id, lifts: [] });
      map.get(lift.resort_id).lifts.push(lift);
    }
    return [...map.values()]
      .map((group) => ({ ...group, lifts: [...group.lifts].sort((a, b) => a.name.localeCompare(b.name)) }))
      .filter((group) => group.lifts.length > 0)
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [resorts, lifts]);

  const initialLiftId = ride?.lift_id || currentSnapshot?.lift_id || '';
  const initialLift = liftById.get(initialLiftId);
  const initialResortId = ride?.resort_id || initialLift?.resort_id || currentSnapshot?.resort_id || defaultResortId
    || liftsByResort[0]?.id || '';

  const [liftId, setLiftId] = useState(initialLiftId || '');
  const [phase, setPhase] = useState(
    mode === 'current' ? (currentSnapshot?.state === 'IN_QUEUE' ? 'queue' : 'riding') : 'riding'
  );
  const [waitMinutes, setWaitMinutes] = useState(() => toMinutes(ride?.wait_seconds));
  const [rideMinutes, setRideMinutes] = useState(() => toMinutes(ride?.ride_seconds));
  const [useElevation, setUseElevation] = useState(() => Boolean(
    ride && (ride.estimated_base_elevation_ft !== null || ride.estimated_top_elevation_ft !== null || ride.estimate_basis === 'elevation')
  ));
  const [baseElevation, setBaseElevation] = useState(() => (ride?.estimated_base_elevation_ft ?? ''));
  const [topElevation, setTopElevation] = useState(() => (ride?.estimated_top_elevation_ft ?? ''));
  const [note, setNote] = useState(() => ride?.note || '');
  const [riddenAt, setRiddenAt] = useState(() => localDateTimeInput());
  const [error, setError] = useState('');

  const selectedLift = liftById.get(liftId) || null;
  const selectedResort = selectedLift
    ? resorts.find((resort) => resort.id === selectedLift.resort_id)
    : resorts.find((resort) => resort.id === initialResortId);
  const verticalGain = useMemo(() => {
    const base = toNumberOrNull(baseElevation);
    const top = toNumberOrNull(topElevation);
    if (base === null || top === null || top < base) return null;
    return Math.round(top - base);
  }, [baseElevation, topElevation]);

  const title = mode === 'current'
    ? 'Fix which lift I am on'
    : mode === 'new'
      ? 'Add a ride'
      : 'Dispute this ride';
  const waitEnabled = !(mode === 'current' && phase === 'queue');
  const rideTimeEnabled = mode !== 'current';

  const handleSubmit = (event) => {
    event.preventDefault();
    setError('');
    if (!liftId) {
      setError('Pick the lift first.');
      return;
    }
    if (waitEnabled && waitMinutes !== '') {
      const wait = Number(waitMinutes);
      if (!Number.isFinite(wait) || wait < 0 || wait > 180) {
        setError('Enter the wait in minutes from 0 to 180.');
        return;
      }
    }
    if (rideTimeEnabled && rideMinutes !== '') {
      const rideValue = Number(rideMinutes);
      if (!Number.isFinite(rideValue) || rideValue < 0 || rideValue > 60) {
        setError('Enter the time on the lift in minutes from 0 to 60.');
        return;
      }
    }
    const base = useElevation ? toNumberOrNull(baseElevation) : null;
    const top = useElevation ? toNumberOrNull(topElevation) : null;
    if (useElevation) {
      if ((baseElevation !== '' && base === null) || (topElevation !== '' && top === null)) {
        setError('Enter elevations as numbers of feet.');
        return;
      }
      if (base !== null && top !== null && top < base) {
        setError('Top elevation must be at least the bottom elevation.');
        return;
      }
    }
    const estimateBasis = useElevation ? 'elevation' : (note.trim() ? 'other' : 'timer');
    onSave?.({
      liftId,
      phase,
      waitMinutes: waitEnabled && waitMinutes !== '' ? Number(waitMinutes) : null,
      rideMinutes: rideTimeEnabled && rideMinutes !== '' ? Number(rideMinutes) : null,
      estimatedBaseElevationFt: base,
      estimatedTopElevationFt: top,
      estimateBasis,
      note: note.trim(),
      riddenAt: mode === 'new' ? riddenAt : undefined,
    });
  };

  const handleDelete = () => {
    if (onDelete && ride?.id) onDelete(ride.id);
  };

  return (
    <div
      className="fixed inset-0 z-[95] flex items-end justify-center bg-ink/55 p-3 backdrop-blur-sm sm:items-center sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ride-edit-title"
      data-testid="ride-edit-dialog"
      onClick={(event) => { if (event.target === event.currentTarget) onClose?.(); }}
    >
      <form
        onSubmit={handleSubmit}
        className="max-h-[calc(100dvh-1.5rem)] w-full max-w-lg overflow-y-auto rounded-3xl border border-line bg-surface shadow-2xl sm:max-h-[calc(100dvh-3rem)]"
      >
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div>
            <h2 id="ride-edit-title" className="font-display text-xl font-bold text-ink">{title}</h2>
            <p className="mt-0.5 text-xs font-medium text-muted">
              Your fix and elevation estimates stay on this phone.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close ride editor"
            data-testid="ride-edit-cancel-x"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-muted transition hover:text-ink"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 px-5 py-4">
          {mode === 'current' && (
            <div>
              <div className="text-xs font-bold text-ink">What is happening now?</div>
              <div className="mt-1.5 grid grid-cols-2 gap-2" role="group" aria-label="Current lift phase">
                <button
                  type="button"
                  data-testid="ride-edit-phase-queue"
                  aria-pressed={phase === 'queue'}
                  onClick={() => setPhase('queue')}
                  className={`min-h-[48px] rounded-xl border px-3 py-2 text-sm font-bold transition ${
                    phase === 'queue' ? 'border-transparent bg-ink text-onink' : 'border-line bg-canvas text-muted hover:text-ink'
                  }`}
                >
                  In line
                </button>
                <button
                  type="button"
                  data-testid="ride-edit-phase-riding"
                  aria-pressed={phase === 'riding'}
                  onClick={() => setPhase('riding')}
                  className={`min-h-[48px] rounded-xl border px-3 py-2 text-sm font-bold transition ${
                    phase === 'riding' ? 'border-transparent bg-ink text-onink' : 'border-line bg-canvas text-muted hover:text-ink'
                  }`}
                >
                  On the chair
                </button>
              </div>
            </div>
          )}

          <label className="block text-xs font-bold text-ink">
            Lift
            <select
              data-testid="ride-edit-lift"
              value={liftId}
              onChange={(event) => setLiftId(event.target.value)}
              className="field mt-1 min-h-[48px] text-base"
            >
              <option value="">Choose a lift</option>
              {liftsByResort.map((group) => (
                <optgroup key={group.id} label={group.name}>
                  {group.lifts.map((lift) => (
                    <option key={lift.id} value={lift.id}>{lift.name}</option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
          {selectedResort && (
            <div className="flex items-center gap-1.5 text-xs font-semibold text-muted">
              <Mountain className="h-3.5 w-3.5" />
              {selectedResort.name}
              {selectedLift?.vertical_feet ? ` · ${selectedLift.vertical_feet} ft vertical` : ''}
            </div>
          )}

          {mode === 'current' && phase === 'queue' && (
            <p className="rounded-xl border border-line bg-canvas/70 px-3 py-2.5 text-xs font-medium leading-relaxed text-muted">
              Saving starts a new line timer now. When you load the chair, the wait is added to your ride log.
            </p>
          )}

          {waitEnabled && (
            <div>
              <label className="block text-xs font-bold text-ink">
                {mode === 'current' ? 'Estimated wait in line (minutes)' : 'How long did you wait in line? (minutes)'}
                <div className="mt-1 flex items-center gap-2">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-canvas text-muted">
                    <Clock3 className="h-4 w-4" />
                  </span>
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    max="180"
                    step="0.5"
                    data-testid="ride-edit-wait"
                    value={waitMinutes}
                    onChange={(event) => setWaitMinutes(event.target.value)}
                    placeholder="Not sure"
                    className="field min-h-[48px] text-base"
                  />
                </div>
              </label>
              <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Quick wait times">
                {WAIT_PRESETS.map((minutes) => (
                  <button
                    key={minutes}
                    type="button"
                    data-testid={`ride-edit-wait-preset-${minutes}`}
                    onClick={() => setWaitMinutes(String(minutes))}
                    className={`rounded-full border px-3 py-1.5 text-xs font-bold transition ${
                      String(waitMinutes) === String(minutes)
                        ? 'border-transparent bg-skyfill text-skytext'
                        : 'border-line bg-surface text-muted hover:text-ink'
                    }`}
                  >
                    {minutes === 0 ? 'Walk-on' : `${minutes} min`}
                  </button>
                ))}
              </div>
            </div>
          )}

          {rideTimeEnabled && (
            <label className="block text-xs font-bold text-ink">
              Time on the lift (minutes, optional)
              <input
                type="number"
                inputMode="decimal"
                min="0"
                max="60"
                step="0.5"
                data-testid="ride-edit-ride-time"
                value={rideMinutes}
                onChange={(event) => setRideMinutes(event.target.value)}
                placeholder="Not sure"
                className="field mt-1 min-h-[48px] text-base"
              />
            </label>
          )}

          <div className="rounded-2xl border border-line bg-canvas/50 p-3.5">
            <label className="flex items-start gap-2.5 text-xs font-bold text-ink">
              <input
                type="checkbox"
                data-testid="ride-edit-use-elevation"
                checked={useElevation}
                onChange={(event) => setUseElevation(event.target.checked)}
                className="mt-0.5 h-4 w-4 accent-skytext"
              />
              <span>
                I estimated this from my elevation data
                <span className="mt-0.5 block text-[11px] font-medium leading-relaxed text-muted">
                  Enter the bottom and top elevation from your watch or phone. The gain is saved with this ride.
                </span>
              </span>
            </label>
            {useElevation && (
              <div className="mt-3 space-y-2.5">
                <div className="grid grid-cols-2 gap-2.5">
                  <label className="block text-[11px] font-bold text-ink">
                    Bottom elevation (ft)
                    <input
                      type="number"
                      inputMode="numeric"
                      min="0"
                      max="20000"
                      step="10"
                      data-testid="ride-edit-base-elevation"
                      value={baseElevation}
                      onChange={(event) => setBaseElevation(event.target.value)}
                      placeholder="e.g. 3100"
                      className="field mt-1 min-h-[48px] text-base"
                    />
                  </label>
                  <label className="block text-[11px] font-bold text-ink">
                    Top elevation (ft)
                    <input
                      type="number"
                      inputMode="numeric"
                      min="0"
                      max="20000"
                      step="10"
                      data-testid="ride-edit-top-elevation"
                      value={topElevation}
                      onChange={(event) => setTopElevation(event.target.value)}
                      placeholder="e.g. 4300"
                      className="field mt-1 min-h-[48px] text-base"
                    />
                  </label>
                </div>
                {verticalGain !== null && (
                  <div data-testid="ride-edit-vertical-gain" className="rounded-xl bg-skyfill px-3 py-2 text-sm font-bold text-skytext">
                    Elevation gain: +{verticalGain.toLocaleString()} ft
                  </div>
                )}
                <p className="text-[11px] font-medium text-muted">
                  Phone elevation is saved with the ride log. It stays on this phone and is not uploaded.
                </p>
              </div>
            )}
          </div>

          {mode === 'new' && (
            <label className="block text-xs font-bold text-ink">
              When did you ride?
              <input
                type="datetime-local"
                data-testid="ride-edit-when"
                value={riddenAt}
                onChange={(event) => setRiddenAt(event.target.value)}
                className="field mt-1 min-h-[48px] text-base"
              />
            </label>
          )}

          <label className="block text-xs font-bold text-ink">
            Note (optional)
            <input
              type="text"
              data-testid="ride-edit-note"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              maxLength={280}
              placeholder="e.g. watch showed 1,250 ft climb"
              className="field mt-1 min-h-[48px] text-base"
            />
          </label>

          {error && (
            <p role="alert" data-testid="ride-edit-error" className="rounded-xl border border-line bg-peakfill px-3 py-2 text-xs font-semibold text-peaktext">
              {error}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-5 py-4">
          {mode === 'log' && onDelete ? (
            <button
              type="button"
              data-testid="ride-edit-delete"
              onClick={handleDelete}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-line bg-surface px-3 py-2 text-xs font-bold text-peaktext transition hover:bg-peakfill"
            >
              <Trash2 className="h-4 w-4" /> Remove ride
            </button>
          ) : <span />}
          <div className="flex items-center gap-2">
            <button type="button" data-testid="ride-edit-cancel" onClick={onClose} className="btn-secondary !min-h-[44px] !px-4 !py-2">
              Cancel
            </button>
            <button type="submit" data-testid="ride-edit-save" className="btn-primary !min-h-[44px] !px-5 !py-2">
              {mode === 'new' ? 'Add ride' : mode === 'current' ? 'Save fix' : 'Save correction'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
