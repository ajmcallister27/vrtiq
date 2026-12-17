// Search picker for choosing reachable next lifts, including other resorts.

import React, { useMemo, useState } from 'react';
import { Check, Plus, Search, X } from 'lucide-react';

export function AccessibleLiftsChecklist({
  lifts = [],
  selectedIds = [],
  onToggle,
  onSelectAll,
  onClear,
  disabled = false,
  testIdPrefix = 'admin-lift-access',
}) {
  const selected = new Set(selectedIds);
  return (
    <fieldset data-testid="accessible-lifts-fieldset" className="rounded-2xl border border-line bg-canvas/60 p-3.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <legend className="text-xs font-bold text-ink">Lifts accessible after riding this lift</legend>
          <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
            Check each lift at this resort a rider can go to next. Unchecked lifts are not offered after this lift.
          </p>
        </div>
        {!disabled && lifts.length > 0 && (
          <div className="flex items-center gap-2">
            <button type="button" onClick={onSelectAll} className="text-[11px] font-bold text-skytext hover:underline">Select all</button>
            <button type="button" onClick={onClear} className="text-[11px] font-bold text-muted hover:text-ink">Clear</button>
          </div>
        )}
      </div>
      {lifts.length === 0 ? (
        <p data-testid="accessible-lifts-empty" className="mt-2 rounded-xl border border-dashed border-line bg-surface px-3 py-2.5 text-xs font-medium text-muted">
          No other lifts at this resort yet.
        </p>
      ) : (
        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
          {lifts.map((item) => {
            const checked = selected.has(item.id);
            return (
              <label
                key={item.id}
                className={`flex cursor-pointer items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-xs font-semibold transition ${
                  checked ? 'border-skyborder bg-skyfill text-skytext' : 'border-line bg-surface text-muted hover:text-ink'
                } ${disabled ? 'cursor-default opacity-70' : ''}`}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <input
                    type="checkbox"
                    data-testid={`${testIdPrefix}-${item.id}`}
                    checked={checked}
                    disabled={disabled}
                    onChange={() => onToggle?.(item.id)}
                    className="h-4 w-4 shrink-0 rounded border-line"
                  />
                  <span className="truncate">{item.name}</span>
                </span>
                <span className="shrink-0 text-[10px] font-medium opacity-80">{item.status}</span>
              </label>
            );
          })}
        </div>
      )}
    </fieldset>
  );
}

export default function CrossResortConnectionPicker({
  resorts = [],
  allLifts = [],
  currentResortId = '',
  currentLiftId = null,
  selected = [],
  onChange,
  disabled = false,
}) {
  const [resortQuery, setResortQuery] = useState('');
  const [chosenResortId, setChosenResortId] = useState('');
  const [liftQuery, setLiftQuery] = useState('');

  const otherResorts = useMemo(
    () => resorts.filter((resort) => resort.id !== currentResortId),
    [resorts, currentResortId]
  );
  const chosenResort = otherResorts.find((resort) => resort.id === chosenResortId) || null;
  const selectedIds = useMemo(() => new Set(selected.map((item) => item.lift_id)), [selected]);
  const query = resortQuery.trim().toLowerCase();
  const resortMatches = query
    ? otherResorts.filter((resort) => resort.name.toLowerCase().includes(query)).slice(0, 6)
    : [];
  const liftsAtResort = allLifts.filter((lift) => lift.resort_id === chosenResortId && lift.id !== currentLiftId);
  const liftTerm = liftQuery.trim().toLowerCase();
  const liftMatches = chosenResort
    ? liftsAtResort.filter((lift) => !liftTerm || lift.name.toLowerCase().includes(liftTerm)).slice(0, 8)
    : [];

  const chooseResort = (resort) => {
    setChosenResortId(resort.id);
    setResortQuery(resort.name);
    setLiftQuery('');
  };

  const resetResort = () => {
    setChosenResortId('');
    setResortQuery('');
    setLiftQuery('');
  };

  const addLift = (lift) => {
    if (selectedIds.has(lift.id) || !chosenResort) return;
    onChange?.([
      ...selected,
      { lift_id: lift.id, lift_name: lift.name, resort_id: chosenResort.id, resort_name: chosenResort.name },
    ]);
    setLiftQuery('');
  };

  const removeLift = (liftId) => {
    onChange?.(selected.filter((item) => item.lift_id !== liftId));
  };

  return (
    <div data-testid="cross-resort-picker" className="rounded-2xl border border-line bg-canvas/60 p-3.5">
      <h4 className="text-xs font-bold text-ink">Connections to other resorts</h4>
      <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
        Add only the lifts at other resorts that connect from this lift. Search by resort first, then search for the lift.
      </p>

      {selected.length > 0 ? (
        <ul data-testid="external-connections-list" className="mt-2 space-y-1.5">
          {selected.map((item) => (
            <li key={item.lift_id} data-testid={`admin-lift-external-${item.lift_id}`} className="flex items-center justify-between gap-2 rounded-xl border border-skyborder bg-skyfill px-3 py-2 text-xs font-semibold text-skytext">
              <span className="min-w-0 truncate">{item.resort_name} · {item.lift_name}</span>
              {!disabled && (
                <button
                  type="button"
                  data-testid={`admin-lift-external-remove-${item.lift_id}`}
                  onClick={() => removeLift(item.lift_id)}
                  aria-label={`Remove connection to ${item.lift_name}`}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-muted transition hover:text-peaktext"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p data-testid="external-connections-empty" className="mt-2 rounded-xl border border-dashed border-line bg-surface px-3 py-2.5 text-xs font-medium text-muted">
          No other-resort connections.
        </p>
      )}

      {otherResorts.length === 0 ? (
        <p className="mt-2 text-[11px] font-medium text-muted">No other resorts are available yet.</p>
      ) : (
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="text-[11px] font-bold text-muted">
              1. Search resort
              <span className="relative mt-1 block">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
                <input
                  data-testid="admin-cross-resort-search"
                  value={resortQuery}
                  disabled={disabled}
                  onChange={(event) => {
                    setResortQuery(event.target.value);
                    if (chosenResort && event.target.value !== chosenResort.name) {
                      setChosenResortId('');
                      setLiftQuery('');
                    }
                  }}
                  placeholder="Type a resort name…"
                  className="field !h-10 !pl-8 !text-xs disabled:opacity-60"
                />
              </span>
            </label>
            {chosenResort ? (
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface px-3 py-2 text-xs font-semibold text-ink">
                <span data-testid="admin-cross-resort-chosen">{chosenResort.name}</span>
                <button type="button" onClick={resetResort} disabled={disabled} className="text-[11px] font-bold text-skytext hover:underline disabled:opacity-50">
                  Change resort
                </button>
              </div>
            ) : resortMatches.length > 0 ? (
              <ul className="mt-2 space-y-1" data-testid="admin-cross-resort-results">
                {resortMatches.map((resort) => (
                  <li key={resort.id}>
                    <button
                      type="button"
                      data-testid={`admin-cross-resort-option-${resort.id}`}
                      onClick={() => chooseResort(resort)}
                      disabled={disabled}
                      className="flex w-full items-center justify-between gap-2 rounded-xl border border-line bg-surface px-3 py-2 text-left text-xs font-semibold text-ink transition hover:bg-canvas disabled:opacity-50"
                    >
                      {resort.name}
                      <Plus className="h-3.5 w-3.5 text-muted" />
                    </button>
                  </li>
                ))}
              </ul>
            ) : query ? (
              <p className="mt-2 text-[11px] font-medium text-muted">No resorts match that search.</p>
            ) : (
              <p className="mt-2 text-[11px] font-medium text-muted">Type a resort name to see matches.</p>
            )}
          </div>

          {chosenResort && (
            <div>
              <label className="text-[11px] font-bold text-muted">
                2. Search lifts at {chosenResort.name}
                <span className="relative mt-1 block">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
                  <input
                    data-testid="admin-cross-lift-search"
                    value={liftQuery}
                    disabled={disabled}
                    onChange={(event) => setLiftQuery(event.target.value)}
                    placeholder="Type a lift name…"
                    className="field !h-10 !pl-8 !text-xs disabled:opacity-60"
                  />
                </span>
              </label>
              {liftMatches.length > 0 ? (
                <ul className="mt-2 space-y-1" data-testid="admin-cross-lift-results">
                  {liftMatches.map((lift) => {
                    const added = selectedIds.has(lift.id);
                    return (
                      <li key={lift.id}>
                        <button
                          type="button"
                          data-testid={`admin-cross-lift-option-${lift.id}`}
                          onClick={() => addLift(lift)}
                          disabled={disabled || added}
                          className="flex w-full items-center justify-between gap-2 rounded-xl border border-line bg-surface px-3 py-2 text-left text-xs font-semibold text-ink transition hover:bg-canvas disabled:opacity-50"
                        >
                          {lift.name}
                          {added ? <Check className="h-3.5 w-3.5 text-skytext" /> : <Plus className="h-3.5 w-3.5 text-muted" />}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="mt-2 text-[11px] font-medium text-muted">No lifts match that search.</p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
