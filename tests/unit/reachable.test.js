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

  it('routes through an accessible bridge lift when the shortest line is not directly accessible', () => {
    const zones = {
      lifts: [
        { id: 'start', name: 'Start', resort_id: 'r1', next_lift_mode: 'custom' },
        { id: 'bridge', name: 'Bridge', resort_id: 'r1', next_lift_mode: 'auto' },
        { id: 'goal', name: 'Goal', resort_id: 'r1', next_lift_mode: 'custom' },
      ],
      connections: [{ from_lift_id: 'start', to_lift_id: 'bridge', status: 'open' }],
    };
    const board = {
      resorts: [{
        id: 'r1', name: 'One Resort',
        lifts: [
          { id: 'start', name: 'Start', status: 'closed', state: { predicted_arrival_wait_minutes: 20 }, terrain_difficulty: ['blue'] },
          { id: 'bridge', name: 'Bridge', status: 'open', state: { predicted_arrival_wait_minutes: 9 }, terrain_difficulty: ['blue'] },
          { id: 'goal', name: 'Goal', status: 'open', state: { predicted_arrival_wait_minutes: 1 }, terrain_difficulty: ['blue'] },
        ],
      }],
    };
    const best = pickBestOfflineLift({ zones, board, fromLiftId: 'start', goal: 'shortest_lines' });
    expect(best.primary).toMatchObject({
      lift_id: 'goal', lift_name: 'Goal', via_lift_id: 'bridge', via_lift_name: 'Bridge', final_goal: true,
    });
    expect(best.primary.route.map((item) => item.lift_id)).toEqual(['bridge', 'goal']);
    expect(best.message).toContain('Your final goal is Goal');
    expect(best.accessible_lifts.map((item) => item.lift_id)).toEqual(['bridge']);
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

  it('tells the rider to take the bridge lift first and names the final goal', () => {
    const primary = {
      lift_id: 'goal', lift_name: 'Dodge Ridge', resort_name: 'Summit at Snoqualmie-West',
      from_resort_name: 'Summit at Snoqualmie-West', predicted_arrival_wait_minutes: 1,
      via_lift_id: 'julies', via_lift_name: "Julie's", final_goal: true,
      route: [
        { lift_id: 'julies', lift_name: "Julie's", role: 'first_lift' },
        { lift_id: 'goal', lift_name: 'Dodge Ridge', role: 'final_goal' },
      ],
    };
    expect(buildNextLiftCue({ fromLiftName: 'Wildside', primary })).toBe("That was Wildside. Take Julie's next, then Dodge Ridge. Your final goal is Dodge Ridge. About 1 minute at the bottom.");
    expect(notificationTitle(primary)).toBe('Final goal: Dodge Ridge');
    expect(buildNotificationBody(primary, { fromLiftName: 'Wildside' })).toBe("From Wildside. Take Julie's next. Your final goal is Dodge Ridge. About 1 min at the bottom.");
  });
});
