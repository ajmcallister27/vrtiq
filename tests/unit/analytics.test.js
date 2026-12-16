import { describe, expect, it } from 'vitest';
import {
  ABOVE_PREDICTION_MIN_MINUTES, ACCURACY_WITHIN_MINUTES, LARGE_OUTLIER_MINUTES,
  addDaysDateString, classifyWaitOutlier, hashVisitorKey, outlierFlagLabel, summarizeAccuracy,
} from '../../backend/server/lib/analytics.js';

describe('admin analytics helpers', () => {
  it('flags very long waits and waits far above the prediction', () => {
    expect(LARGE_OUTLIER_MINUTES).toBe(45);
    expect(ABOVE_PREDICTION_MIN_MINUTES).toBe(30);
    expect(classifyWaitOutlier({ waitSeconds: 44 * 60, expectedMinutes: null })).toBeNull();
    expect(classifyWaitOutlier({ waitSeconds: 44 * 60, expectedMinutes: 20 })).toBeNull();
    expect(classifyWaitOutlier({ waitSeconds: 45 * 60, expectedMinutes: 10 })).toBe('very_long_wait');
    expect(classifyWaitOutlier({ waitSeconds: 30 * 60, expectedMinutes: 8 })).toBe('far_above_prediction');
    expect(classifyWaitOutlier({ waitSeconds: 29 * 60, expectedMinutes: 8 })).toBeNull();
    // 12 min prediction → threshold is max(30, 36) = 36 min.
    expect(classifyWaitOutlier({ waitSeconds: 35 * 60, expectedMinutes: 12 })).toBeNull();
    expect(classifyWaitOutlier({ waitSeconds: 36 * 60, expectedMinutes: 12 })).toBe('far_above_prediction');
    // Short waits are never flagged as large outliers.
    expect(classifyWaitOutlier({ waitSeconds: 20 * 60, expectedMinutes: 4 })).toBeNull();
    expect(classifyWaitOutlier({ waitSeconds: 0, expectedMinutes: 8 })).toBeNull();
    expect(classifyWaitOutlier({ waitSeconds: 300, expectedMinutes: null })).toBeNull();
    expect(outlierFlagLabel('very_long_wait')).toBe('Very long wait');
    expect(outlierFlagLabel('far_above_prediction')).toBe('Much longer than predicted');
    expect(outlierFlagLabel('over_limit')).toBe('Reported wait over 2 hours');
  });

  it('summarizes prediction accuracy with average error, bias, and within-3-minute share', () => {
    expect(ACCURACY_WITHIN_MINUTES).toBe(3);
    expect(summarizeAccuracy([])).toEqual({ evaluated: 0, avg_error_minutes: null, within_3_min_pct: null, bias_minutes: null });
    const summary = summarizeAccuracy([
      { error_minutes: -2, abs_error_minutes: 2 },
      { error_minutes: 4, abs_error_minutes: 4 },
      { error_minutes: 1, abs_error_minutes: 1 },
      { error_minutes: -3, abs_error_minutes: 3 },
    ]);
    expect(summary).toEqual({ evaluated: 4, avg_error_minutes: 2.5, within_3_min_pct: 75, bias_minutes: 0 });
  });

  it('hashes a visitor key with a daily rotation and never keeps the raw key', () => {
    const activityDate = '2026-12-16';
    const secret = 'unit-secret';
    const first = hashVisitorKey('visitor-key-0001', { secret, activityDate });
    const again = hashVisitorKey('visitor-key-0001', { secret, activityDate });
    const nextDay = hashVisitorKey('visitor-key-0001', { secret, activityDate: '2026-12-17' });
    const otherSecret = hashVisitorKey('visitor-key-0001', { secret: 'other-secret', activityDate });
    expect(first).toBe(again);
    expect(first).toHaveLength(40);
    expect(first).not.toContain('visitor-key-0001');
    expect(nextDay).not.toBe(first);
    expect(otherSecret).not.toBe(first);
  });

  it('adds days to local date strings across month and year boundaries', () => {
    expect(addDaysDateString('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDaysDateString('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDaysDateString('2026-12-16', -6)).toBe('2026-12-10');
  });
});
