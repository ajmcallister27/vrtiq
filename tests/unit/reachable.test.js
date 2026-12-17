import { describe, expect, it } from 'vitest';
import { pickBestOfflineLift, resolveReachableLiftIds } from '../../src/lib/reachable.js';
import { buildNextLiftCue, buildNoLiftCue, buildNotificationBody, notificationTitle } from '../../src/lib/cues.js';

const ZONES = {
  lifts: [
    { id: 'wildside', name: 'Wildside', resort_id: 'snoqualmie-west', next_lift_mode: 'auto' },
    { id: 'julies', name: "Julie's", resort_id: 'snoqualmie-west', next_lift_mode: 'auto' },
    { id: 'triple-60', name: 'Triple 60', resort_id: 'snoqualmie-central', next_lift_mode: 'auto' },
    { id: 'central-express', name: 'Central Express', resort_id: 'snoqualmie-central', next_lift_mode: 'auto' },
    { id: 'armstrong-express', name: 'Armstrong Express', resort_id: 'alpental', next_lift_mode: 'auto' },
    { id: 'custom-lift', name: 'Custom Lift', resort_id: 'snoqualmie-west', next_lift_mode: 'custom' },
  ],
  connections: [
    { from_lift_id: 'wildside', to_lift_id: 'triple-60', status: 'open' },
    { from_lift_id: 'custom-lift', to_lift_id: 'triple-60', status: 'open' },
  ],
};

const BOARD = {
  resorts: [
    {
      id: 'snoqualmie-west', name: 'Summit at Snoqualmie-West',
      lifts: [
        { id: 'wildside', name: 'Wildside', status: 'wind_hold', state: { predicted_arrival_wait_minutes: 1 }, terrain_difficulty: ['blue'] },
        { id: 'julies', name: "Julie's", status: 'open', state: { predicted_arrival_wait_minutes: 16 }, terrain_difficulty: ['blue'] },
        { id: 'custom-lift', name: 'Custom Lift', status: 'closed', state: { predicted_arrival_wait_minutes: 2 }, terrain_difficulty: ['blue'] },
      ],
    },
    {
      id: 'snoqualmie-central', name: 'Summit at Snoqualmie-Central',
      lifts: [
        { id: 'triple-60', name: 'Triple 60', status: 'open', state: { predicted_arrival_wait_minutes: 8 }, terrain_difficulty: ['blue'] },
        { id: 'central-express', name: 'Central Express', status: 'open', state: { predicted_arrival_wait_minutes: 5 }, terrain_difficulty: ['blue'] },
      ],
    },
    {
      id: 'alpental', name: 'Alpental',
      lifts: [
        { id: 'armstrong-express', name: 'Armstrong Express', status: 'open', state: { predicted_arrival_wait_minutes: 2 }, terrain_difficulty: ['blue'] },
      ],
    },
  ],
};

describe('next-lift reachability helpers', () => {
  it('allows same-mountain lifts plus open connection destinations in auto mode', () => {
    const ids = resolveReachableLiftIds(ZONES, 'wildside');
    expect(ids).toEqual(expect.arrayContaining(['wildside', 'julies', 'triple-60']));
    expect(ids).not.toContain('central-express');
    expect(ids).not.toContain('armstrong-express');
  });

  it('allows only open connection destinations in custom mode', () => {
    expect(resolveReachableLiftIds(ZONES, 'custom-lift')).toEqual(['triple-60']);
    const closed = { ...ZONES, connections: [{ from_lift_id: 'custom-lift', to_lift_id: 'triple-60', status: 'closed' }] };
    expect(resolveReachableLiftIds(closed, 'custom-lift')).toEqual([]);
  });

  it('picks the best offline lift only from reachable lifts', () => {
    const best = pickBestOfflineLift({ zones: ZONES, board: BOARD, fromLiftId: 'wildside', goal: 'balanced' });
    expect(best.primary.lift_name).toBe('Triple 60');
    expect(best.primary.resort_id).toBe('snoqualmie-central');
    expect(best.accessible_lifts.map((lift) => lift.lift_id)).not.toContain('armstrong-express');
    expect(best.accessible_lifts.map((lift) => lift.lift_id)).not.toContain('central-express');
  });

  it('does not send a rider to another mountain when the crossover is closed', () => {
    const closed = { ...ZONES, connections: [] };
    const best = pickBestOfflineLift({ zones: closed, board: BOARD, fromLiftId: 'wildside', goal: 'balanced' });
    expect(best.primary.lift_name).toBe("Julie's");
    expect(best.primary.resort_id).toBe('snoqualmie-west');
    const custom = pickBestOfflineLift({ zones: closed, board: BOARD, fromLiftId: 'custom-lift', goal: 'balanced' });
    expect(custom.primary).toBeNull();
    expect(custom.message).toContain('No open lift you can reach from Custom Lift');
  });

  it('picks a resort lift by goal when no starting lift is given', () => {
    const best = pickBestOfflineLift({ zones: ZONES, board: BOARD, resortId: 'snoqualmie-central', goal: 'balanced' });
    expect(best.primary.lift_id).toBe('central-express');
    const short = pickBestOfflineLift({ zones: ZONES, board: BOARD, resortId: 'snoqualmie-west', goal: 'shortest_lines' });
    expect(short.primary).toBeNull();
  });
});

describe('voice cue and notification phrasing', () => {
  it('names the lift just ridden and the next reachable lift', () => {
    const cue = buildNextLiftCue({
      fromLiftName: 'Wildside',
      primary: { lift_name: 'Triple 60', resort_name: 'Summit at Snoqualmie-Central', predicted_arrival_wait_minutes: 6.4 },
      resortName: 'Summit at Snoqualmie-West',
    });
    expect(cue).toBe('That was Wildside. Next up is Triple 60 over at Summit at Snoqualmie-Central. About 6 minutes at the bottom.');
    expect(buildNoLiftCue({ fromLiftName: 'Wildside' })).toContain('That was Wildside.');
    expect(buildNoLiftCue({ fromLiftName: 'Wildside' })).toContain('you can reach');
  });

  it('builds a local notification with the next lift and wait', () => {
    const primary = { lift_name: 'Triple 60', resort_name: 'Summit at Snoqualmie-Central', from_resort_name: 'Summit at Snoqualmie-West', predicted_arrival_wait_minutes: 7 };
    expect(notificationTitle(primary)).toBe('Next lift: Triple 60');
    expect(buildNotificationBody(primary, { fromLiftName: 'Wildside' })).toBe('From Wildside. Summit at Snoqualmie-Central · About 7 min at the bottom.');
    expect(notificationTitle(null)).toContain('No reachable lift');
  });
});
