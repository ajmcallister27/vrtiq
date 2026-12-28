// Admin panel listing riders currently waiting on or riding one lift.

import React from 'react';
import { Clock3, Loader2, UserCheck } from 'lucide-react';
import { LiftMotionBadge } from '@/components/Badges';
import { formatRelativeTime, formatWaitMinutes } from '@/lib/format';

function accuracySummary(accuracy) {
  if (!accuracy || !accuracy.evaluated) return 'No accuracy checks yet';
  return `${formatWaitMinutes(accuracy.avg_error_minutes)} average error · ${accuracy.within_3_min_pct}% within 3 min · ${accuracy.evaluated} check${accuracy.evaluated === 1 ? '' : 's'}`;
}

function personWaitText(person) {
  if (person.state === 'riding') {
    return person.wait_minutes !== null && person.wait_minutes !== undefined
      ? `Riding now · waited ${formatWaitMinutes(person.wait_minutes)} in line`
      : 'Riding now · wait time not recorded';
  }
  return `In line now · ${formatWaitMinutes(person.waited_so_far_minutes)} so far`;
}

export default function LiftActivityPanel({ liftName, liftId, loading, error, activity }) {
  if (loading) {
    return (
      <div className="flex items-center gap-2 border-t border-line px-3.5 py-4 text-xs font-medium text-muted">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading app users on this lift…
      </div>
    );
  }
  if (error) {
    return <div role="alert" className="border-t border-line px-3.5 py-4 text-xs font-medium text-peaktext">{error}</div>;
  }
  if (!activity) return null;

  const users = activity.current_users || { total: 0, riding: 0, in_queue: 0, people: [] };
  const accuracy = activity.accuracy || {};
  const recent = Array.isArray(activity.recent_waits) ? activity.recent_waits : [];

  return (
    <div className="space-y-3 border-t border-line px-3.5 py-3.5" data-testid={`lift-activity-${liftId}`}>
      <div>
        <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-ink">
          <UserCheck className="h-4 w-4 text-skytext" />
          On {liftName} now
          <span data-testid={`lift-activity-count-${liftId}`} className="rounded-full bg-surface px-2.5 py-1 text-[11px] font-bold tabular-nums text-ink ring-1 ring-line">
            {users.total} app user{users.total === 1 ? '' : 's'}
          </span>
          <span className="text-[11px] font-semibold text-muted">{users.riding} riding · {users.in_queue} in line</span>
          <LiftMotionBadge motion={activity.lift?.motion} liftId={`activity-${liftId}`} />
          {activity.lift?.auto_status && (
            <span data-testid={`lift-activity-auto-${liftId}`} className="rounded-full bg-modfill px-2 py-0.5 text-[10px] font-bold text-modtext">
              Status set from rider reports
            </span>
          )}
        </div>

        {users.people.length === 0 ? (
          <p data-testid={`lift-activity-empty-${liftId}`} className="mt-2 rounded-xl border border-dashed border-line bg-surface px-3 py-2.5 text-xs text-muted">
            No app users are on this lift right now. Counts update as riders use the app with location on.
          </p>
        ) : (
          <ul data-testid={`lift-activity-people-${liftId}`} className="mt-2 space-y-1.5">
            {users.people.map((person) => (
              <li
                key={person.key}
                data-testid={`lift-activity-person-${liftId}-${person.key}`}
                className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
                  person.outlier ? 'border-line bg-modfill' : 'border-line bg-surface'
                }`}
              >
                <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
                  {person.label}
                  <span className="font-medium text-muted">· {person.state === 'riding' ? 'Riding now' : 'In line now'}</span>
                </span>
                <span className="inline-flex flex-wrap items-center gap-1.5 font-semibold tabular-nums text-ink">
                  {personWaitText(person)}
                  {person.outlier && (
                    <span data-testid={`lift-activity-outlier-${liftId}-${person.key}`} className="rounded-full bg-peakfill px-2 py-0.5 text-[10px] font-bold text-peaktext">
                      {person.outlier_label}
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="rounded-xl border border-line bg-surface px-3 py-2.5">
        <div className="text-[11px] font-bold uppercase tracking-wide text-muted">Prediction accuracy on this lift</div>
        <div data-testid={`lift-activity-accuracy-${liftId}`} className="mt-1 text-xs font-semibold text-ink">
          {accuracySummary(accuracy)}
        </div>
        <div className="mt-0.5 text-[11px] text-muted">
          {accuracy.predictions_today ?? 0} prediction{(accuracy.predictions_today ?? 0) === 1 ? '' : 's'} today · {accuracy.predictions_7d ?? 0} in the last 7 days · {accuracy.reports_7d ?? 0} rider wait{(accuracy.reports_7d ?? 0) === 1 ? '' : 's'}
        </div>
      </div>

      {recent.length > 0 && (
        <div>
          <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-muted">Recent waits from the app</div>
          <ul data-testid={`lift-activity-recent-${liftId}`} className="space-y-1">
            {recent.map((item) => (
              <li
                key={item.observation_id}
                className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 rounded-lg px-2.5 py-1.5 text-[11px] ${
                  item.outlier ? 'bg-modfill text-modtext' : 'bg-surface text-muted'
                }`}
              >
                <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
                  <Clock3 className="h-3 w-3 text-muted" />
                  {formatRelativeTime(item.observed_at_utc)} · waited {formatWaitMinutes(item.wait_minutes)}
                </span>
                <span className="font-medium">
                  {item.predicted_wait_minutes !== null && item.predicted_wait_minutes !== undefined
                    ? `Predicted ${formatWaitMinutes(item.predicted_wait_minutes)} · off by ${formatWaitMinutes(item.abs_error_minutes)}`
                    : 'No prediction nearby'}
                  {item.outlier && (
                    <span className="ml-1.5 rounded-full bg-peakfill px-2 py-0.5 text-[10px] font-bold text-peaktext">{item.outlier_label}</span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
