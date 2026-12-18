import { describe, expect, it } from 'vitest';
import { pickBestOfflineLift, resolveReachableLiftIds } from '../../src/lib/reachable.js';
import { buildAlertsTestCue, buildNextLiftCue, buildNoLiftCue, buildNotificationBody, notificationTitle } from '../../src/lib/cues.js';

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

  it('offline terrain goals pick reachable lifts by terrain', () => {
    const terrainBoard = {
      resorts: [{
        id: 'r1', name: 'Resort One',
        lifts: [
          { id: 'green-lift', name: 'Green Lift', status: 'open', state: { predicted_arrival_wait_minutes: 8 }, terrain_difficulty: ['green'] },
          { id: 'black-lift', name: 'Black Lift', status: 'open', state: { predicted_arrival_wait_minutes: 4 }, terrain_difficulty: ['black'] },
          { id: 'double-lift', name: 'Double Lift', status: 'open', state: { predicted_arrival_wait_minutes: 6 }, terrain_difficulty: ['double_black'] },
          { id: 'park-lift', name: 'Park Lift', status: 'open', state: { predicted_arrival_wait_minutes: 2 }, terrain_difficulty: ['terrain_park'] },
        ],
      }],
    };
    expect(pickBestOfflineLift({ board: terrainBoard, resortId: 'r1', goal: 'green_runs' }).primary.lift_id).toBe('green-lift');
    expect(pickBestOfflineLift({ board: terrainBoard, resortId: 'r1', goal: 'black_runs' }).primary.lift_id).toBe('black-lift');
    expect(pickBestOfflineLift({ board: terrainBoard, resortId: 'r1', goal: 'double_black_runs' }).primary.lift_id).toBe('double-lift');
    expect(pickBestOfflineLift({ board: terrainBoard, resortId: 'r1', goal: 'terrain_park' }).primary.lift_id).toBe('park-lift');
    const none = pickBestOfflineLift({
      board: { resorts: [{ id: 'r1', name: 'Resort One', lifts: [terrainBoard.resorts[0].lifts[0]] }] },
      resortId: 'r1', goal: 'terrain_park',
    });
    expect(none.primary).toBeNull();
    expect(none.message).toBe('No open terrain-park lift is available right now.');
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

describe('offline routing with dual queue lines', () => {
  const zones = { lifts: [{ id: 'dual-lift', name: 'Dual Lift', resort_id: 'r1', next_lift_mode: 'auto' }], connections: [] };
  const boardWith = (leftWait, rightWait) => ({
    resorts: [{
      id: 'r1', name: 'Resort One',
      lifts: [
        {
          id: 'dual-lift', name: 'Dual Lift', status: 'open', terrain_difficulty: ['blue'],
          state: { predicted_arrival_wait_minutes: 6, displayed_wait_minutes: 6 },
          queue: {
            mode: 'dual',
            sides: {
              left: { side: 'left', label: 'Left line', predicted_arrival_wait_minutes: leftWait, displayed_wait_minutes: leftWait, data_mode: 'live', samples: 3 },
              right: { side: 'right', label: 'Right line', predicted_arrival_wait_minutes: rightWait, displayed_wait_minutes: rightWait, data_mode: 'live', samples: 3 },
            },
          },
        },
        { id: 'slow-lift', name: 'Slow Lift', status: 'open', state: { predicted_arrival_wait_minutes: 9, displayed_wait_minutes: 9 }, terrain_difficulty: ['blue'] },
      ],
    }],
  });

  it('uses the faster line wait and passes the side into offline recommendations and cues', () => {
    const best = pickBestOfflineLift({ zones, board: boardWith(2, 8), resortId: 'r1', goal: 'balanced' });
    expect(best.primary).toMatchObject({
      lift_id: 'dual-lift', predicted_arrival_wait_minutes: 2,
      queue_mode: 'dual', queue_side: 'left', queue_side_label: 'Left line', queue_side_wait_minutes: 2,
      queue_side_view: 'skiing_toward_lift', queue_side_hint: 'Left as you ski toward the bottom of the lift.',
    });
    expect(best.primary.queue_lines.sides.left.is_recommended).toBe(true);
    expect(best.primary.queue_lines.sides.right.is_recommended).toBe(false);
    expect(best.primary.queue_lines.side_view).toBe('skiing_toward_lift');
    expect(best.primary.queue_lines.side_hint).toBe('Left and right are as you ski toward the bottom of the lift.');
    expect(best.message).toContain('use the left line');
    expect(best.message).toContain('left as you ski toward the bottom of the lift');
    expect(buildNextLiftCue({ primary: best.primary })).toContain('Use the left line, on your left as you ski toward the bottom of the lift.');
    expect(buildNotificationBody(best.primary)).toContain('Use the left line, on your left as you ski toward the bottom of the lift.');
  });

  it('does not name a side when both lines are even offline', () => {
    const best = pickBestOfflineLift({ zones, board: boardWith(4, 4), resortId: 'r1', goal: 'balanced' });
    expect(best.primary.queue_side).toBeNull();
    expect(best.primary.queue_side_label).toBeNull();
    expect(best.primary.predicted_arrival_wait_minutes).toBe(4);
    expect(best.message).not.toMatch(/use the/i);
    expect(buildNextLiftCue({ primary: best.primary })).not.toContain('Use the');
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

  it('plays the alerts test line when alerts turn on', () => {
    expect(buildAlertsTestCue()).toBe('This is what alerts will sound like.');
  });

  it('names the run to take for the next lift in cues and notifications', () => {
    const primary = {
      lift_id: 'julie', lift_name: "Julie's", resort_name: 'Summit at Snoqualmie-West', from_resort_name: 'Summit at Snoqualmie-West',
      predicted_arrival_wait_minutes: 4,
      runs_to_take: [{ run_id: 'r1', run_name: 'Lower Wildside', to_lift_id: 'julie', to_lift_name: "Julie's", difficulty: 'green', status: 'open' }],
    };
    expect(buildNextLiftCue({ fromLiftName: 'Wildside', primary })).toBe("That was Wildside. Take Lower Wildside to Julie's next. About 4 minutes at the bottom.");
    expect(buildNotificationBody(primary, { fromLiftName: 'Wildside' })).toBe("From Wildside. Take Lower Wildside to Julie's. About 4 min at the bottom.");
  });

  it('names both runs for a bridge lift and then the final goal', () => {
    const primary = {
      lift_id: 'goal', lift_name: 'Dodge Ridge', resort_name: 'Summit at Snoqualmie-West', from_resort_name: 'Summit at Snoqualmie-West',
      predicted_arrival_wait_minutes: 1, via_lift_id: 'julies', via_lift_name: "Julie's", final_goal: true,
      runs_to_take: [
        { run_name: 'Easy Street', to_lift_id: 'julies', to_lift_name: "Julie's", difficulty: 'green', status: 'open' },
        { run_name: 'Dodge Ridge Run', to_lift_id: 'goal', to_lift_name: 'Dodge Ridge', difficulty: 'blue', status: 'open' },
      ],
    };
    expect(buildNextLiftCue({ fromLiftName: 'Wildside', primary })).toBe("That was Wildside. Take Easy Street to Julie's next, then Dodge Ridge Run to Dodge Ridge. Your final goal is Dodge Ridge. About 1 minute at the bottom.");
    expect(buildNotificationBody(primary, { fromLiftName: 'Wildside' })).toBe("From Wildside. Take Easy Street to Julie's next, then Dodge Ridge Run to Dodge Ridge. Your final goal is Dodge Ridge. About 1 min at the bottom.");
  });
});
