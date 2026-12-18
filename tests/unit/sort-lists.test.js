import { describe, expect, it } from 'vitest';
import { hasOpenLifts, sortLifts, sortResorts, sortRuns } from '../../src/lib/sortLists.js';

describe('list sorting', () => {
  it('puts open lifts first by wait, then hold lifts, then closed lifts', () => {
    const sorted = sortLifts([
      { id: 'closed', name: 'A Closed', status: 'closed' },
      { id: 'hold', name: 'B Hold', status: 'hold' },
      { id: 'slow', name: 'C Open', status: 'open', state: { predicted_arrival_wait_minutes: 12 } },
      { id: 'fast', name: 'D Open', status: 'open', state: { predicted_arrival_wait_minutes: 3 } },
      { id: 'wind', name: 'E Wind', status: 'wind_hold' },
    ]);
    expect(sorted.map((lift) => lift.id)).toEqual(['fast', 'slow', 'hold', 'wind', 'closed']);
  });

  it('puts resorts with open lifts first and resorts with no open lifts last', () => {
    const sorted = sortResorts([
      { id: 'shut', name: 'A Shut', summary: { open_lifts_count: 0, avg_wait_minutes: null } },
      { id: 'busy', name: 'B Busy', summary: { open_lifts_count: 3, avg_wait_minutes: 14 } },
      { id: 'quiet', name: 'C Quiet', summary: { open_lifts_count: 2, avg_wait_minutes: 4 } },
      { id: 'shut2', name: 'D Shut', summary: { open_lifts_count: 0, avg_wait_minutes: null } },
    ]);
    expect(sorted.map((resort) => resort.id)).toEqual(['quiet', 'busy', 'shut', 'shut2']);
    expect(hasOpenLifts({ lifts: [{ status: 'closed' }, { status: 'open' }] })).toBe(true);
    expect(hasOpenLifts({ lifts: [{ status: 'closed' }] })).toBe(false);
  });

  it('puts open runs first, then closed runs by name', () => {
    const sorted = sortRuns([
      { id: 'c2', name: 'Zulu', status: 'closed' },
      { id: 'c1', name: 'Alpha', status: 'closed' },
      { id: 'o2', name: 'Charlie', status: 'open' },
      { id: 'o1', name: 'Bravo', status: 'open' },
    ]);
    expect(sorted.map((run) => run.id)).toEqual(['o1', 'o2', 'c1', 'c2']);
  });
});
