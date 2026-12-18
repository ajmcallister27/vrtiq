import { describe, expect, it } from 'vitest';
import { GOAL_RUN_DIFFICULTY, buildLiftsById, pickRunForLeg, runsToTakeForRecommendation } from '../../src/lib/runChoice.js';

const fromLift = {
  id: 'from',
  name: 'Armstrong',
  runs_served: [
    { id: 'g', name: 'Easy Street', difficulty: 'green', status: 'open' },
    { id: 'b', name: 'Cascade', difficulty: 'blue', status: 'open' },
    { id: 'k', name: 'Hang Ten', difficulty: 'black', status: 'open' },
    { id: 'kc', name: 'Closed Black', difficulty: 'black', status: 'closed' },
    { id: 'd', name: 'The Face', difficulty: 'double_black', status: 'open' },
    { id: 'p', name: 'Park Line', difficulty: 'terrain_park', status: 'open' },
  ],
};

const sharedToLift = {
  id: 'shared',
  name: 'Next Lift',
  runs_served: [{ id: 's1', name: ' cascade ', difficulty: 'blue', status: 'open' }],
};

const emptyToLift = { id: 'none', name: 'Empty Lift', runs_served: [] };

describe('pickRunForLeg', () => {
  it('prefers a shared run, ignoring case and extra spaces in the name', () => {
    const pick = pickRunForLeg({ fromLift, toLift: sharedToLift, goal: 'balanced' });
    expect(pick).toMatchObject({ run_id: 'b', run_name: 'Cascade', difficulty: 'blue', status: 'open' });
  });

  it('falls back to runs served by the lift just ridden when no run is shared', () => {
    const pick = pickRunForLeg({ fromLift, toLift: emptyToLift, goal: 'blue_runs' });
    expect(pick.run_name).toBe('Cascade');
  });

  it('returns null when the lift just ridden has no run data', () => {
    expect(pickRunForLeg({ fromLift: { id: 'x', runs_served: [] }, toLift: emptyToLift, goal: 'balanced' })).toBeNull();
  });

  it('matches each terrain goal to the run difficulty, and skips closed runs', () => {
    expect(GOAL_RUN_DIFFICULTY).toMatchObject({
      green_runs: 'green', blue_runs: 'blue', black_runs: 'black',
      double_black_runs: 'double_black', terrain_park: 'terrain_park',
    });
    const nameFor = (goal) => pickRunForLeg({ fromLift, toLift: emptyToLift, goal })?.run_name;
    expect(nameFor('green_runs')).toBe('Easy Street');
    expect(nameFor('blue_runs')).toBe('Cascade');
    expect(nameFor('black_runs')).toBe('Hang Ten');
    expect(nameFor('double_black_runs')).toBe('The Face');
    expect(nameFor('terrain_park')).toBe('Park Line');
  });

  it('prefers open, easier runs for goals without a terrain preference', () => {
    const nameFor = (goal) => pickRunForLeg({ fromLift, toLift: emptyToLift, goal })?.run_name;
    expect(nameFor('balanced')).toBe('Easy Street');
    expect(nameFor('shortest_lines')).toBe('Easy Street');
    expect(nameFor('most_vert')).toBe('Easy Street');
  });

  it('still returns a run when every run is closed', () => {
    const closedOnly = {
      id: 'closed', runs_served: [{ id: 'c', name: 'Closed Black', difficulty: 'black', status: 'closed' }],
    };
    expect(pickRunForLeg({ fromLift: closedOnly, toLift: emptyToLift, goal: 'black_runs' })?.run_name).toBe('Closed Black');
  });
});

describe('runsToTakeForRecommendation', () => {
  const board = {
    resorts: [{
      id: 'r1',
      lifts: [
        {
          id: 'from', name: 'Armstrong',
          runs_served: [
            { id: 'f1', name: 'Easy Street', difficulty: 'green', status: 'open' },
            { id: 'f2', name: 'Cascade', difficulty: 'blue', status: 'open' },
          ],
        },
        {
          id: 'next', name: 'Next Lift',
          runs_served: [
            { id: 'n1', name: 'Cascade', difficulty: 'blue', status: 'open' },
            { id: 'n2', name: 'Easy Street', difficulty: 'green', status: 'open' },
          ],
        },
        {
          id: 'via', name: "Julie's",
          runs_served: [
            { id: 'v1', name: 'Cascade', difficulty: 'blue', status: 'open' },
            { id: 'v2', name: 'Link Up', difficulty: 'green', status: 'open' },
          ],
        },
        {
          id: 'goal', name: 'Dodge Ridge',
          runs_served: [
            { id: 'g1', name: 'Link Up', difficulty: 'green', status: 'open' },
            { id: 'g2', name: 'Summit Face', difficulty: 'black', status: 'open' },
          ],
        },
      ],
    }],
  };
  const liftsById = buildLiftsById(board.resorts);

  it('maps board lift ids to lifts with their runs', () => {
    expect(liftsById.get('from')?.name).toBe('Armstrong');
    expect(liftsById.get('goal')?.runs_served).toHaveLength(2);
  });

  it('picks the shared run that matches the terrain goal for a direct leg', () => {
    const primary = { lift_id: 'next', lift_name: 'Next Lift' };
    const green = runsToTakeForRecommendation({ primary, fromLiftId: 'from', liftsById, goal: 'green_runs' });
    expect(green).toHaveLength(1);
    expect(green[0]).toMatchObject({ run_name: 'Easy Street', to_lift_id: 'next', to_lift_name: 'Next Lift', difficulty: 'green' });
    const blue = runsToTakeForRecommendation({ primary, fromLiftId: 'from', liftsById, goal: 'blue_runs' });
    expect(blue[0]).toMatchObject({ run_name: 'Cascade', to_lift_id: 'next', difficulty: 'blue' });
  });

  it('builds one run per leg when a bridge lift comes first', () => {
    const primary = { lift_id: 'goal', lift_name: 'Dodge Ridge', via_lift_id: 'via', via_lift_name: "Julie's" };
    const runs = runsToTakeForRecommendation({ primary, fromLiftId: 'from', liftsById, goal: 'green_runs' });
    expect(runs).toHaveLength(2);
    expect(runs[0]).toMatchObject({ run_name: 'Cascade', to_lift_id: 'via', to_lift_name: "Julie's" });
    expect(runs[1]).toMatchObject({ run_name: 'Link Up', to_lift_id: 'goal', to_lift_name: 'Dodge Ridge', difficulty: 'green' });
  });

  it('returns no runs without a from lift or recommendation', () => {
    expect(runsToTakeForRecommendation({ primary: { lift_id: 'next', lift_name: 'Next Lift' }, fromLiftId: null, liftsById })).toEqual([]);
    expect(runsToTakeForRecommendation({ primary: null, fromLiftId: 'from', liftsById })).toEqual([]);
  });
});
