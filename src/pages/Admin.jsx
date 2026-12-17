import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity, AlertTriangle, ArrowLeft, BarChart3, ChevronDown, CloudSnow, Loader2, LogOut, Mail, MailOpen, Mountain, Pencil, Plus, RefreshCw,
  ShieldCheck, Snowflake, ThermometerSnowflake, Users,
} from 'lucide-react';
import { api } from '@/api/client';
import { useAuth } from '@/lib/AuthContext';
import { AuthGate } from '@/components/AuthGate';
import SnowInsightChart from '@/components/SnowInsightChart';
import UsageTrendChart from '@/components/UsageTrendChart';
import LiftActivityPanel from '@/components/LiftActivityPanel';
import ResortEditorForm from '@/components/ResortEditorForm';
import LiftEditorForm from '@/components/LiftEditorForm';
import { LiftMotionBadge, LiftStatusPill } from '@/components/Badges';
import { STATUS_LABELS, forecastDayLabel, formatRelativeTime, formatWaitMinutes, snowBasisText, snowEffectText } from '@/lib/format';

const STATUS_OPTIONS = [
  { value: 'open', label: 'Open' },
  { value: 'hold', label: 'On hold' },
  { value: 'wind_hold', label: 'Wind hold' },
  { value: 'closed', label: 'Closed' },
];

const LIFT_TYPE_OPTIONS = [
  { value: '', label: 'Auto (from name)' },
  { value: 'high_speed_quad', label: 'High-speed quad' },
  { value: 'six_pack', label: 'Six-pack' },
  { value: 'fixed_grip', label: 'Fixed grip' },
  { value: 'gondola', label: 'Gondola' },
  { value: 'surface', label: 'Surface lift' },
];

function liftSnowImpactText(lift) {
  return snowEffectText(lift?.state?.forecast);
}

function liftAccuracyText(accuracy) {
  if (!accuracy || !accuracy.evaluated) return 'no accuracy checks yet';
  return `${formatWaitMinutes(accuracy.avg_error_minutes)} average error · ${accuracy.within_3_min_pct}% within 3 min`;
}

function StatTile({ label, value, hint, testId, alert = false }) {
  return (
    <div
      data-testid={testId}
      className={`rounded-xl border px-3 py-2.5 ${alert ? 'border-amber-200 bg-modfill' : 'border-line bg-canvas/60'}`}
    >
      <div className="text-[10px] font-bold uppercase tracking-wide text-muted">{label}</div>
      <div className={`mt-0.5 text-lg font-bold tabular-nums ${alert ? 'text-modtext' : 'text-ink'}`}>{value}</div>
      {hint && <div className="mt-0.5 text-[10px] font-medium leading-snug text-muted">{hint}</div>}
    </div>
  );
}

function contactEmailStatus(message) {
  const status = message?.email_status;
  if (status === 'sent') return { label: 'Forwarded to email', className: 'bg-walkon text-walkontext' };
  if (status === 'failed') return { label: 'Email forward failed', className: 'bg-peakfill text-peaktext' };
  if (status === 'not_configured') return { label: 'Email forward not set up', className: 'bg-modfill text-modtext' };
  return { label: 'Email forward pending', className: 'bg-canvas text-muted ring-1 ring-line' };
}

function ContactMessagesSection({
  messages, unreadCount, total, forwarding, loading, error, updatingId, onRefresh, onToggleRead,
}) {
  const forwardingConfigured = Boolean(forwarding?.configured);
  const forwardingText = forwarding?.to
    ? (forwardingConfigured
      ? ` New messages are also emailed to ${forwarding.to}.`
      : ` Email forwarding to ${forwarding.to} is not set up yet. Add RESEND_API_KEY on the server to turn it on.`)
    : '';
  return (
    <section className="card mt-4 p-4 sm:p-5" data-testid="admin-contact-messages">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-ink text-white"><Mail className="h-4 w-4" /></span>
          <div>
            <h2 className="font-display text-base font-bold text-ink">Contact messages</h2>
            <p data-testid="admin-contact-forwarding" className="mt-0.5 max-w-3xl text-xs leading-relaxed text-muted">
              Messages sent from the vrtIQ contact form. Only the super admin can see this list.{forwardingText}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span
            data-testid="admin-contact-unread-count"
            className={`rounded-full px-3 py-1.5 text-xs font-bold tabular-nums ${unreadCount > 0 ? 'bg-skyfill text-skytext' : 'bg-canvas text-muted ring-1 ring-line'}`}
          >
            {unreadCount} unread
          </span>
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            data-testid="admin-contact-refresh"
            className="btn-secondary !min-h-[40px] !px-3.5 !py-2"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" data-testid="admin-contact-error" className="mb-3 rounded-xl border border-red-200 bg-peakfill px-3 py-2 text-xs font-medium text-peaktext">
          {error}
        </div>
      )}

      {loading && messages.length === 0 ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-line bg-canvas/50 py-6 text-xs font-medium text-muted">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading contact messages…
        </div>
      ) : messages.length === 0 ? (
        <p data-testid="admin-contact-empty" className="rounded-xl border border-dashed border-line bg-canvas/50 px-3.5 py-4 text-xs font-medium text-muted">
          No contact messages yet.
        </p>
      ) : (
        <ul className="space-y-2" data-testid="admin-contact-list">
          {messages.map((message) => {
            const statusInfo = contactEmailStatus(message);
            const busy = updatingId === message.id;
            return (
              <li
                key={message.id}
                data-testid={`contact-message-${message.id}`}
                className={`rounded-2xl border px-3.5 py-3 ${message.is_read ? 'border-line bg-canvas/40' : 'border-sky-200 bg-skyfill/40'}`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      {!message.is_read && <span className="h-2 w-2 rounded-full bg-skytext" aria-hidden="true" />}
                      <span className="font-display text-sm font-bold text-ink">{message.name}</span>
                      <a
                        href={`mailto:${message.email}`}
                        data-testid={`contact-message-email-${message.id}`}
                        className="text-xs font-semibold text-skytext hover:underline"
                      >
                        {message.email}
                      </a>
                      <span className="text-[11px] font-medium text-muted">{formatRelativeTime(message.created_at)}</span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      <span
                        data-testid={`contact-message-email-status-${message.id}`}
                        title={message.email_error || undefined}
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${statusInfo.className}`}
                      >
                        {statusInfo.label}
                      </span>
                      {!message.is_read && (
                        <span className="rounded-full bg-skytext px-2 py-0.5 text-[10px] font-bold text-white">New</span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onToggleRead(message)}
                    disabled={busy}
                    data-testid={`contact-message-read-${message.id}`}
                    className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-3 py-2 text-xs font-semibold text-ink transition hover:bg-canvas disabled:opacity-50"
                  >
                    {busy
                      ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      : (message.is_read ? <Mail className="h-3.5 w-3.5" /> : <MailOpen className="h-3.5 w-3.5" />)}
                    {message.is_read ? 'Mark unread' : 'Mark read'}
                  </button>
                </div>
                <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">{message.message}</p>
                {message.email_status === 'failed' && message.email_error && (
                  <p className="mt-1 text-[11px] text-peaktext">Email error: {message.email_error}</p>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {total > messages.length && (
        <p className="mt-2 text-[11px] text-muted">Showing the newest {messages.length} of {total} messages.</p>
      )}
    </section>
  );
}

function AdminHomeContent() {
  const { user, logout } = useAuth();
  const [resorts, setResorts] = useState([]);
  const [selectedResortId, setSelectedResortId] = useState('');
  const [insight, setInsight] = useState(null);
  const [analytics, setAnalytics] = useState(null);
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [updatingLiftId, setUpdatingLiftId] = useState(null);
  const [expandedLiftId, setExpandedLiftId] = useState(null);
  const [liftActivity, setLiftActivity] = useState({});
  const [activityLoadingId, setActivityLoadingId] = useState(null);
  const [activityError, setActivityError] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [addResortOpen, setAddResortOpen] = useState(false);
  const [resortForm, setResortForm] = useState({ name: '', location: '', coordinates: '' });
  const [savingResort, setSavingResort] = useState(false);
  const [resortFormError, setResortFormError] = useState(null);
  const [addLiftOpen, setAddLiftOpen] = useState(false);
  const [liftForm, setLiftForm] = useState({ name: '', lift_type: '', status: 'closed' });
  const [savingLift, setSavingLift] = useState(false);
  const [liftFormError, setLiftFormError] = useState(null);
  const [editingResort, setEditingResort] = useState(false);
  const [savingResortEdit, setSavingResortEdit] = useState(false);
  const [deletingResort, setDeletingResort] = useState(false);
  const [resortEditError, setResortEditError] = useState(null);
  const [editingLiftId, setEditingLiftId] = useState(null);
  const [savingLiftEdit, setSavingLiftEdit] = useState(false);
  const [deletingLiftId, setDeletingLiftId] = useState(null);
  const [liftEditError, setLiftEditError] = useState(null);
  const [contactMessages, setContactMessages] = useState([]);
  const [contactUnreadCount, setContactUnreadCount] = useState(0);
  const [contactTotal, setContactTotal] = useState(0);
  const [contactForwarding, setContactForwarding] = useState(null);
  const [contactsLoading, setContactsLoading] = useState(false);
  const [contactsError, setContactsError] = useState(null);
  const [updatingContactId, setUpdatingContactId] = useState(null);
  const isSuperAdmin = user?.role === 'super_admin';

  const load = useCallback(async (resortId, { silent = false } = {}) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const list = await api.admin.resorts();
      const resortList = list.resorts || [];
      setResorts(resortList);
      if (resortList.length === 0) {
        setSelectedResortId('');
        setInsight(null);
        setAnalytics(null);
        setDetail(null);
        return;
      }
      const targetId = resortId && resortList.some((resort) => resort.id === resortId)
        ? resortId
        : resortList[0].id;
      const [insightResult, analyticsResult, detailResult] = await Promise.allSettled([
        api.admin.snowInsight(targetId),
        api.admin.analytics(targetId),
        api.admin.resort(targetId),
      ]);
      if (insightResult.status === 'rejected') throw insightResult.reason;
      if (detailResult.status === 'rejected') throw detailResult.reason;
      setSelectedResortId(insightResult.value.insight.resort.id);
      setInsight(insightResult.value.insight);
      setAnalytics(analyticsResult.status === 'fulfilled' ? analyticsResult.value : null);
      setDetail(detailResult.value);
    } catch (loadError) {
      setError(loadError?.message || 'Could not load the admin page.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const loadContacts = useCallback(async ({ silent = false } = {}) => {
    if (!isSuperAdmin) return;
    if (!silent) setContactsLoading(true);
    setContactsError(null);
    try {
      const data = await api.admin.contactMessages();
      setContactMessages(Array.isArray(data.messages) ? data.messages : []);
      setContactUnreadCount(Number(data.unread_count) || 0);
      setContactTotal(Number(data.total) || 0);
      setContactForwarding(data.forwarding || null);
    } catch (loadContactsError) {
      if (!silent) setContactsError(loadContactsError?.message || 'Could not load contact messages.');
    } finally {
      if (!silent) setContactsLoading(false);
    }
  }, [isSuperAdmin]);

  useEffect(() => {
    if (!isSuperAdmin) return undefined;
    loadContacts();
    const timer = setInterval(() => { loadContacts({ silent: true }); }, 30_000);
    return () => clearInterval(timer);
  }, [isSuperAdmin, loadContacts]);

  const handleToggleContactRead = async (message) => {
    setUpdatingContactId(message.id);
    setContactsError(null);
    try {
      const data = await api.admin.setContactMessageRead(message.id, !message.is_read);
      setContactMessages((previous) => previous.map((item) => (item.id === message.id ? data.message : item)));
      setContactUnreadCount(Number(data.unread_count) || 0);
    } catch (toggleError) {
      setContactsError(toggleError?.message || 'Could not update the contact message.');
    } finally {
      setUpdatingContactId(null);
    }
  };

  const loadLiftActivity = useCallback(async (liftId) => {
    setActivityLoadingId(liftId);
    setActivityError(null);
    try {
      const data = await api.admin.liftActivity(liftId);
      setLiftActivity((previous) => ({ ...previous, [liftId]: data }));
    } catch (activityLoadError) {
      setActivityError(activityLoadError?.message || 'Could not load app users for this lift.');
    } finally {
      setActivityLoadingId((current) => (current === liftId ? null : current));
    }
  }, []);

  const toggleLift = useCallback((liftId) => {
    const next = expandedLiftId === liftId ? null : liftId;
    setExpandedLiftId(next);
    setActivityError(null);
    if (next) loadLiftActivity(liftId);
  }, [expandedLiftId, loadLiftActivity]);

  // Keep live lift status, motion, and the open lift's riders fresh. Pause the
  // refresh while an edit form is open so unsaved fields keep their focus.
  useEffect(() => {
    if (!insight || !selectedResortId || editingResort || editingLiftId) return undefined;
    const timer = setInterval(() => {
      load(selectedResortId, { silent: true });
      if (expandedLiftId) loadLiftActivity(expandedLiftId);
    }, 20_000);
    return () => clearInterval(timer);
  }, [insight, selectedResortId, expandedLiftId, editingResort, editingLiftId, load, loadLiftActivity]);

  const openLiftFromOutlier = (liftId) => {
    if (expandedLiftId !== liftId) {
      setExpandedLiftId(liftId);
      setActivityError(null);
      loadLiftActivity(liftId);
    }
    setTimeout(() => {
      const element = typeof document !== 'undefined' ? document.getElementById(`analytics-lift-${liftId}`) : null;
      element?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 80);
  };

  const handleResortChange = (event) => {
    const nextId = event.target.value;
    setSelectedResortId(nextId);
    setNotice(null);
    setExpandedLiftId(null);
    setEditingResort(false);
    setResortEditError(null);
    setEditingLiftId(null);
    setLiftEditError(null);
    setLiftActivity({});
    setActivityError(null);
    load(nextId);
  };

  const handleRefreshSnow = async () => {
    if (!selectedResortId) return;
    setRefreshing(true);
    setNotice(null);
    setError(null);
    try {
      const result = await api.admin.refreshSnow(selectedResortId);
      if (result.insight) setInsight(result.insight);
      if (result.ok) {
        setNotice('Snow report updated from the weather service.');
      } else {
        setNotice('The weather service is not available right now. Showing the last saved snow report.');
      }
      const [detailResult, analyticsResult] = await Promise.allSettled([
        api.admin.resort(selectedResortId),
        api.admin.analytics(selectedResortId),
      ]);
      if (detailResult.status === 'rejected') throw detailResult.reason;
      setDetail(detailResult.value);
      setAnalytics(analyticsResult.status === 'fulfilled' ? analyticsResult.value : null);
      setLiftActivity({});
      if (expandedLiftId) loadLiftActivity(expandedLiftId);
    } catch (refreshError) {
      setNotice(refreshError?.message || 'Could not refresh the snow report right now.');
    } finally {
      setRefreshing(false);
    }
  };

  const handleAddResort = async (event) => {
    event.preventDefault();
    setResortFormError(null);
    const name = resortForm.name.trim();
    if (!name) {
      setResortFormError('Enter a mountain name.');
      return;
    }
    setSavingResort(true);
    try {
      const payload = { name };
      if (resortForm.location.trim()) payload.location = resortForm.location.trim();
      if (resortForm.coordinates.trim()) payload.coordinates = resortForm.coordinates.trim();
      const data = await api.admin.quickAddResort(payload);
      const addedId = data.resort.id;
      const liftCount = Array.isArray(data.lifts) ? data.lifts.length : 0;
      setResortForm({ name: '', location: '', coordinates: '' });
      setAddResortOpen(false);
      setEditingResort(false);
      setEditingLiftId(null);
      setNotice(`Added ${data.resort.name} with ${liftCount === 1 ? 'a first lift' : `${liftCount} lifts`} and starter wait curves. Snow data loads in the background.`);
      await load(addedId);
    } catch (addError) {
      setResortFormError(addError?.message || 'Could not add the mountain.');
    } finally {
      setSavingResort(false);
    }
  };

  const handleAddLift = async (event) => {
    event.preventDefault();
    setLiftFormError(null);
    const name = liftForm.name.trim();
    if (!name) {
      setLiftFormError('Enter a lift name.');
      return;
    }
    setSavingLift(true);
    try {
      const payload = { name, status: liftForm.status };
      if (liftForm.lift_type) payload.lift_type = liftForm.lift_type;
      const lift = await api.admin.quickAddLift(selectedResortId, payload);
      setLiftForm({ name: '', lift_type: '', status: 'closed' });
      setAddLiftOpen(false);
      setNotice(`Added ${lift.name} with map zones and starter wait curves.`);
      await load(selectedResortId, { silent: true });
    } catch (addError) {
      setLiftFormError(addError?.message || 'Could not add the lift.');
    } finally {
      setSavingLift(false);
    }
  };

  const handleSaveResort = async (payload) => {
    if (!selectedResortId) return;
    setSavingResortEdit(true);
    setResortEditError(null);
    try {
      await api.admin.updateResort(selectedResortId, payload);
      setEditingResort(false);
      setNotice('Mountain details saved.');
      await load(selectedResortId, { silent: true });
    } catch (saveError) {
      setResortEditError(saveError?.message || 'Could not save the mountain.');
    } finally {
      setSavingResortEdit(false);
    }
  };

  const handleDeleteResort = async () => {
    if (!selectedResortId) return;
    const current = detail?.resort;
    setDeletingResort(true);
    setResortEditError(null);
    try {
      await api.admin.deleteResort(selectedResortId);
      setEditingResort(false);
      setEditingLiftId(null);
      setExpandedLiftId(null);
      const remaining = resorts.filter((resort) => resort.id !== selectedResortId);
      await load(remaining[0]?.id);
      setNotice(current ? `Deleted ${current.name}.` : 'Mountain deleted.');
    } catch (deleteError) {
      setResortEditError(deleteError?.message || 'Could not delete the mountain.');
    } finally {
      setDeletingResort(false);
    }
  };

  const handleSaveLift = async (liftId, payload) => {
    setSavingLiftEdit(true);
    setLiftEditError(null);
    try {
      const updated = await api.admin.updateLift(liftId, payload);
      setEditingLiftId(null);
      setNotice(`Saved ${updated.name}.`);
      await load(selectedResortId, { silent: true });
    } catch (saveError) {
      setLiftEditError(saveError?.message || 'Could not save the lift.');
    } finally {
      setSavingLiftEdit(false);
    }
  };

  const handleDeleteLift = async (liftId) => {
    const lift = (detail?.lifts || []).find((item) => item.id === liftId);
    setDeletingLiftId(liftId);
    setLiftEditError(null);
    try {
      await api.admin.deleteLift(liftId);
      setEditingLiftId(null);
      if (expandedLiftId === liftId) setExpandedLiftId(null);
      setNotice(lift ? `Deleted ${lift.name}.` : 'Lift deleted.');
      await load(selectedResortId, { silent: true });
    } catch (deleteError) {
      setLiftEditError(deleteError?.message || 'Could not delete the lift.');
    } finally {
      setDeletingLiftId(null);
    }
  };

  const handleSetStatus = async (lift, status) => {
    setUpdatingLiftId(lift.id);
    setError(null);
    try {
      const payload = {
        status,
        active_runs_count: status === 'open' ? Math.max(1, Number(lift.total_runs_count) || 1) : 0,
      };
      await api.admin.setLiftStatus(lift.id, payload);
      await load(selectedResortId, { silent: true });
    } catch (statusError) {
      setError(statusError?.message || 'Could not update the lift status.');
    } finally {
      setUpdatingLiftId(null);
    }
  };

  const liftStats = Array.isArray(analytics?.lifts) ? analytics.lifts : [];
  const analyticsLiftById = useMemo(() => new Map(liftStats.map((item) => [item.id, item])), [liftStats]);
  const snow = insight?.snow || {};
  const current = insight?.current || {};
  const forecast = Array.isArray(insight?.forecast) ? insight.forecast : [];
  const lifts = detail?.lifts || [];
  const openLiftsCount = lifts.filter((lift) => lift.status === 'open').length;

  const usage = analytics?.usage || {};
  const predictionStats = analytics?.predictions || {};
  const reportStats = analytics?.reports || {};
  const outlierInfo = analytics?.outliers || { count: 0, items: [] };
  const outlierItems = Array.isArray(outlierInfo.items) ? outlierInfo.items : [];
  const outlierCount = Number(outlierInfo.count) || 0;

  return (
    <div className="mx-auto max-w-6xl px-4 py-5 lg:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link to="/" className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-ink">
          <ArrowLeft className="h-4 w-4" />
          Lift times
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <span className="chip max-w-full truncate">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
            {user.role === 'super_admin' ? 'Administrator' : 'Resort admin'} · {user.email}
          </span>
          <button
            type="button"
            data-testid="admin-sign-out"
            onClick={() => logout()}
            className="btn-secondary !min-h-[40px] !px-3.5 !py-2"
          >
            <LogOut className="h-4 w-4" />
            Sign out
          </button>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink sm:text-3xl">Admin</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            See app use, prediction accuracy, flagged outliers, snow effects, and lift status.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {resorts.length > 1 ? (
            <label className="flex items-center gap-2 text-xs font-bold text-ink">
              Mountain
              <select
                data-testid="admin-resort-select"
                value={selectedResortId}
                onChange={handleResortChange}
                className="field !h-11 !w-auto pr-8"
              >
                {resorts.map((resort) => (
                  <option key={resort.id} value={resort.id}>{resort.name}</option>
                ))}
              </select>
            </label>
          ) : insight ? (
            <span className="chip" data-testid="admin-resort-name">{insight.resort.name}</span>
          ) : null}
          {insight && (
            <button
              type="button"
              data-testid="admin-edit-resort-toggle"
              aria-expanded={editingResort}
              onClick={() => {
                setEditingResort((open) => !open);
                setResortEditError(null);
                setEditingLiftId(null);
                setLiftEditError(null);
              }}
              className={`!min-h-[40px] !px-3.5 !py-2 ${editingResort ? 'btn-primary' : 'btn-secondary'}`}
            >
              <Pencil className="h-4 w-4" />
              Edit mountain
            </button>
          )}
          {user.role === 'super_admin' && (
            <button
              type="button"
              data-testid="admin-add-resort-toggle"
              aria-expanded={addResortOpen}
              onClick={() => { setAddResortOpen((open) => !open); setResortFormError(null); }}
              className="btn-secondary !min-h-[40px] !px-3.5 !py-2"
            >
              <Plus className={`h-4 w-4 ${addResortOpen ? 'rotate-45' : ''} transition`} />
              Add mountain
            </button>
          )}
        </div>
      </div>

      {addResortOpen && user.role === 'super_admin' && (
        <form onSubmit={handleAddResort} data-testid="admin-add-resort-form" className="card mt-4 p-4 sm:p-5">
          <div className="flex items-start gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-ink text-white"><Mountain className="h-4 w-4" /></span>
            <div>
              <h2 className="font-display text-base font-bold text-ink">Add a mountain</h2>
              <p className="mt-0.5 max-w-3xl text-xs leading-relaxed text-muted">
                Type the name and a place. We find the location, elevation, timezone, and live snow. We draw the map area, add a first lift, and build starter wait curves.
              </p>
            </div>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="text-xs font-bold text-ink">
              Mountain name
              <input
                data-testid="admin-add-resort-name"
                value={resortForm.name}
                onChange={(event) => setResortForm((form) => ({ ...form, name: event.target.value }))}
                placeholder="e.g. Crystal Ridge"
                className="field mt-1"
                required
              />
            </label>
            <label className="text-xs font-bold text-ink">
              Town or pass <span className="font-medium text-muted">(optional)</span>
              <input
                data-testid="admin-add-resort-location"
                value={resortForm.location}
                onChange={(event) => setResortForm((form) => ({ ...form, location: event.target.value }))}
                placeholder="e.g. Snoqualmie Pass, WA"
                className="field mt-1"
              />
            </label>
            <label className="text-xs font-bold text-ink">
              Latitude, longitude <span className="font-medium text-muted">(optional)</span>
              <input
                data-testid="admin-add-resort-coordinates"
                value={resortForm.coordinates}
                onChange={(event) => setResortForm((form) => ({ ...form, coordinates: event.target.value }))}
                placeholder="47.44, -121.42"
                className="field mt-1"
              />
            </label>
          </div>
          {resortFormError && (
            <div role="alert" data-testid="admin-add-resort-error" className="mt-3 rounded-xl border border-red-200 bg-peakfill px-3 py-2 text-xs font-medium text-peaktext">
              {resortFormError}
            </div>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button type="submit" data-testid="admin-add-resort-submit" disabled={savingResort} className="btn-primary !min-h-[40px] !px-4 !py-2">
              {savingResort ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
              {savingResort ? 'Adding mountain…' : 'Add mountain'}
            </button>
            <button type="button" onClick={() => setAddResortOpen(false)} className="btn-secondary !min-h-[40px] !px-3.5 !py-2">
              Cancel
            </button>
          </div>
        </form>
      )}

      {editingResort && insight && detail && (
        <ResortEditorForm
          key={detail.resort.id}
          resort={detail.resort}
          lifts={detail.lifts || []}
          canDelete={user.role === 'super_admin'}
          saving={savingResortEdit}
          deleting={deletingResort}
          error={resortEditError}
          onSave={handleSaveResort}
          onCancel={() => { setEditingResort(false); setResortEditError(null); }}
          onDelete={handleDeleteResort}
        />
      )}

      {error && (
        <div role="alert" className="mt-4 rounded-2xl border border-red-200 bg-peakfill px-4 py-3 text-sm font-medium text-peaktext">
          {error}
        </div>
      )}

      {notice && (
        <div data-testid="admin-notice" role="status" className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-sky-100 bg-skyfill/60 px-4 py-3 text-sm font-medium text-ink">
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="rounded-full px-2.5 py-1 text-xs font-bold text-skytext transition hover:bg-white/70"
          >
            Dismiss
          </button>
        </div>
      )}

      {isSuperAdmin && (
        <ContactMessagesSection
          messages={contactMessages}
          unreadCount={contactUnreadCount}
          total={contactTotal}
          forwarding={contactForwarding}
          loading={contactsLoading}
          error={contactsError}
          updatingId={updatingContactId}
          onRefresh={() => loadContacts()}
          onToggleRead={handleToggleContactRead}
        />
      )}

      {loading && !insight ? (
        <div className="card mt-5 flex items-center justify-center gap-2 py-16 text-sm text-muted">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading admin data…
        </div>
      ) : insight ? (
        <div className="mt-5 space-y-4">
          {/* App use and prediction accuracy */}
          {analytics && (
            <section className="card p-4 sm:p-5" data-testid="admin-analytics">
              <div className="mb-3 flex items-start gap-2.5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-ink text-white"><Activity className="h-4 w-4" /></span>
                <div>
                  <h2 className="font-display text-base font-bold text-ink">App use and predictions</h2>
                  <p className="mt-0.5 max-w-3xl text-xs leading-relaxed text-muted">
                    Anonymous counts from people using the app. Predictions are recorded only while a lift is open. Each prediction is checked against wait times measured at the lifts.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                <StatTile
                  label="Using now"
                  value={Number(usage.active_now || 0).toLocaleString()}
                  hint={`${Number(usage.riding_now || 0)} riding · ${Number(usage.in_queue_now || 0)} in line`}
                  testId="analytics-active-users"
                />
                <StatTile
                  label="People today"
                  value={Number(usage.users_today || 0).toLocaleString()}
                  hint={`${Number(usage.users_yesterday || 0)} yesterday`}
                  testId="analytics-users-today"
                />
                <StatTile
                  label="People, 7 days"
                  value={Number(usage.users_7d || 0).toLocaleString()}
                  hint="Daily visits, added up"
                  testId="analytics-users-7d"
                />
                <StatTile
                  label="Predictions today"
                  value={Number(predictionStats.today || 0).toLocaleString()}
                  hint={`${Number(predictionStats.last_7d || 0).toLocaleString()} in the last 7 days`}
                  testId="analytics-predictions-today"
                />
                <StatTile
                  label="Average error"
                  value={predictionStats.evaluated ? formatWaitMinutes(predictionStats.avg_error_minutes) : '—'}
                  hint={predictionStats.evaluated
                    ? `${predictionStats.within_3_min_pct}% within 3 min · ${predictionStats.evaluated} checks`
                    : 'No checks yet'}
                  testId="analytics-avg-error"
                />
                <StatTile
                  label="Flagged outliers"
                  value={outlierCount.toLocaleString()}
                  hint="Large or unusual waits"
                  testId="analytics-outlier-count"
                  alert={outlierCount > 0}
                />
              </div>

              <p data-testid="admin-reports-summary" className="mt-2.5 text-[11px] font-medium text-muted">
                Rider wait reports: {Number(reportStats.today || 0).toLocaleString()} today and {Number(reportStats.last_7d || 0).toLocaleString()} in the last 7 days.
                Counts are anonymous and reset each day.
              </p>

              <div className="mt-4 border-t border-line pt-3">
                <UsageTrendChart days={usage.days || []} />
              </div>

              <div className="mt-4 border-t border-line pt-3">
                <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="font-display text-sm font-bold text-ink sm:text-base">Predictions and app users by lift</h3>
                  <span className="text-[11px] text-muted">Tap a lift to see who is on it now.</span>
                </div>
                <div className="space-y-2" data-testid="admin-analytics-lifts">
                  {liftStats.map((stat) => {
                    const expanded = expandedLiftId === stat.id;
                    return (
                      <div key={stat.id} id={`analytics-lift-${stat.id}`} data-testid={`analytics-lift-${stat.id}`} className="rounded-2xl border border-line bg-canvas/40">
                        <button
                          type="button"
                          onClick={() => toggleLift(stat.id)}
                          aria-expanded={expanded}
                          data-testid={`analytics-lift-toggle-${stat.id}`}
                          className="flex w-full flex-wrap items-center justify-between gap-3 rounded-2xl px-3.5 py-3 text-left transition hover:bg-white/70"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-display text-sm font-bold text-ink sm:text-base">{stat.name}</span>
                              <LiftStatusPill status={stat.status} liftId={`analytics-${stat.id}`} />
                              <LiftMotionBadge motion={stat.motion} liftId={`analytics-${stat.id}`} />
                              {stat.auto_status && (
                                <span data-testid={`analytics-lift-auto-${stat.id}`} className="rounded-full bg-modfill px-2 py-0.5 text-[10px] font-bold text-modtext">
                                  From phone motion
                                </span>
                              )}
                              {stat.active_users?.total > 0 && (
                                <span data-testid={`analytics-lift-riders-${stat.id}`} className="inline-flex items-center gap-1 rounded-full bg-skyfill px-2.5 py-1 text-[11px] font-bold text-skytext">
                                  <Users className="h-3 w-3" />
                                  {stat.active_users.total} on this lift now
                                </span>
                              )}
                            </div>
                            <p data-testid={`analytics-lift-accuracy-${stat.id}`} className="mt-1 text-[11px] font-medium text-muted">
                              {Number(stat.predictions_7d || 0).toLocaleString()} prediction{Number(stat.predictions_7d) === 1 ? '' : 's'} in 7 days · {liftAccuracyText(stat.accuracy)} · {Number(stat.reports_7d || 0).toLocaleString()} rider wait{Number(stat.reports_7d) === 1 ? '' : 's'}
                            </p>
                          </div>
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-skytext">
                            {expanded ? 'Hide' : 'View riders'}
                            <ChevronDown className={`h-4 w-4 transition ${expanded ? 'rotate-180' : ''}`} />
                          </span>
                        </button>
                        {expanded && (
                          <LiftActivityPanel
                            liftName={stat.name}
                            liftId={stat.id}
                            loading={activityLoadingId === stat.id}
                            error={activityError}
                            activity={liftActivity[stat.id]}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </section>
          )}

          {/* Flagged outliers */}
          {analytics && (
            <section className="card p-4 sm:p-5" data-testid="admin-outliers">
              <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                <div className="flex items-start gap-2.5">
                  <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white ${outlierCount > 0 ? 'bg-peaktext' : 'bg-ink'}`}>
                    <AlertTriangle className="h-4 w-4" />
                  </span>
                  <div>
                    <h2 className="font-display text-base font-bold text-ink">Flagged outliers</h2>
                    <p className="mt-0.5 max-w-3xl text-xs leading-relaxed text-muted">
                      Waits of 45 minutes or more, waits far above the prediction, or reports over the 2-hour limit. Check these for bad data.
                    </p>
                  </div>
                </div>
                <span
                  data-testid="admin-outliers-count"
                  className={`rounded-full px-3 py-1.5 text-xs font-bold tabular-nums ${outlierCount > 0 ? 'bg-peakfill text-peaktext' : 'bg-canvas text-muted ring-1 ring-line'}`}
                >
                  {outlierCount} flagged
                </span>
              </div>

              {outlierItems.length === 0 ? (
                <p data-testid="admin-outliers-empty" className="rounded-xl border border-dashed border-line bg-canvas/50 px-3.5 py-4 text-xs font-medium text-muted">
                  No large outliers in the last 7 days.
                </p>
              ) : (
                <ul className="space-y-2" data-testid="admin-outliers-list">
                  {outlierItems.map((item, index) => {
                    const canOpen = liftStats.some((stat) => stat.id === item.lift_id);
                    return (
                      <li
                        key={`${item.kind}-${item.id}-${index}`}
                        data-testid={`admin-outlier-${index}`}
                        data-lift-id={item.lift_id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-200 bg-modfill/60 px-3.5 py-3"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded-full bg-peakfill px-2.5 py-0.5 text-[10px] font-bold text-peaktext">{item.flag_label}</span>
                            <span className="font-display text-sm font-bold text-ink">{item.lift_name}</span>
                            <span className="text-[11px] font-medium text-muted">{formatRelativeTime(item.observed_at_utc)}</span>
                          </div>
                          <p className="mt-1 text-xs font-medium text-ink">
                            {item.kind === 'rejected_report'
                              ? `A rider reported ${formatWaitMinutes(item.wait_minutes) || 'a very long wait'}. The app did not use it.`
                              : (
                                <>
                                  A rider waited {formatWaitMinutes(item.wait_minutes)}
                                  {item.predicted_wait_minutes !== null && item.predicted_wait_minutes !== undefined
                                    ? ` · predicted ${formatWaitMinutes(item.predicted_wait_minutes)} · off by ${formatWaitMinutes(item.abs_error_minutes)}`
                                    : ''}.
                                </>
                              )}
                          </p>
                        </div>
                        {canOpen && (
                          <button
                            type="button"
                            onClick={() => openLiftFromOutlier(item.lift_id)}
                            data-testid={`admin-outlier-open-${item.lift_id}`}
                            className="inline-flex items-center gap-1 rounded-full border border-line bg-white px-3 py-2 text-xs font-semibold text-ink transition hover:bg-canvas"
                          >
                            View lift
                            <ChevronDown className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
              {outlierCount > outlierItems.length && (
                <p className="mt-2 text-[11px] text-muted">
                  Showing the newest {outlierItems.length} of {outlierCount} flagged items.
                </p>
              )}
            </section>
          )}

          {/* Snow summary */}
          <section className="card p-4 sm:p-5" data-testid="admin-snow-summary">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-ink text-white"><Snowflake className="h-4 w-4" /></span>
                <div>
                  <h2 className="font-display text-base font-bold text-ink">Snow at {insight.resort.name}</h2>
                  <p className="mt-0.5 text-xs text-muted">
                    {snow.source && snow.source !== 'seed' ? 'Live weather data' : 'Latest snow report'}
                    {snow.fetched_at ? ` · updated ${formatRelativeTime(snow.fetched_at)}` : ''}
                    {snow.temperature_f !== null && snow.temperature_f !== undefined ? ` · ${Math.round(Number(snow.temperature_f))}°F` : ''}
                  </p>
                </div>
              </div>
              <button
                type="button"
                data-testid="admin-refresh-snow"
                onClick={handleRefreshSnow}
                disabled={refreshing}
                className="btn-secondary !min-h-[40px] !px-3.5 !py-2"
              >
                <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
                {refreshing ? 'Refreshing…' : 'Refresh snow data'}
              </button>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div className="rounded-xl border border-line bg-canvas/60 px-3 py-2.5">
                <div className="text-[10px] font-bold uppercase tracking-wide text-muted">New snow (24h)</div>
                <div className="mt-0.5 text-lg font-bold tabular-nums text-ink">{Number(snow.new_snow_24h_inches || 0)} <span className="text-xs font-semibold text-muted">in</span></div>
              </div>
              <div className="rounded-xl border border-line bg-canvas/60 px-3 py-2.5">
                <div className="text-[10px] font-bold uppercase tracking-wide text-muted">Base depth</div>
                <div className="mt-0.5 text-lg font-bold tabular-nums text-ink">{Number(snow.base_depth_inches || 0)} <span className="text-xs font-semibold text-muted">in</span></div>
              </div>
              <div className="rounded-xl border border-line bg-canvas/60 px-3 py-2.5">
                <div className="text-[10px] font-bold uppercase tracking-wide text-muted">Surface</div>
                <div className="mt-0.5 text-sm font-bold text-ink">{snow.surface_condition || 'No report'}</div>
              </div>
              <div className="rounded-xl border border-line bg-canvas/60 px-3 py-2.5">
                <div className="text-[10px] font-bold uppercase tracking-wide text-muted">Wind</div>
                <div className="mt-0.5 text-lg font-bold tabular-nums text-ink">{Number(snow.wind_mph || 0)} <span className="text-xs font-semibold text-muted">mph</span></div>
              </div>
            </div>

            <div className="mt-3 rounded-2xl border border-sky-100 bg-skyfill/50 px-4 py-3 text-sm text-ink" data-testid="admin-today-outlook">
              {current.avg_wait_minutes !== null && current.avg_wait_minutes !== undefined && Number(current.samples) > 0 ? (
                <>
                  With <span className="font-bold">{String(snow.surface_condition || 'current snow').toLowerCase()}</span>, waits average{' '}
                  <span className="font-bold tabular-nums">{current.avg_wait_minutes} min</span> from{' '}
                  <span className="font-bold tabular-nums">{Number(current.samples).toLocaleString()}</span> rider wait report{Number(current.samples) === 1 ? '' : 's'} at {insight.resort.name}
                  {current.change_pct !== null && current.change_pct !== undefined ? (
                    <> (<span className="font-semibold">{current.change_pct >= 0 ? '+' : ''}{current.change_pct}%</span> vs dry days)</>
                  ) : null}.
                </>
              ) : (
                <>
                  No rider wait reports yet for <span className="font-bold">{String(snow.surface_condition || 'current snow').toLowerCase()}</span> at {insight.resort.name}. Snow changes the wait forecast only after real reports show the effect.
                </>
              )}
            </div>

            {forecast.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3" data-testid="admin-snow-forecast">
                {forecast.map((day) => (
                  <span key={day.date} className="inline-flex items-center gap-2 rounded-full border border-line bg-white px-3 py-1.5 text-xs font-semibold text-ink">
                    <ThermometerSnowflake className="h-3.5 w-3.5 text-skytext" />
                    <span className="text-muted">{forecastDayLabel(day.date)}</span>
                    {Number(day.snowfall_inches || 0)} in snow
                    {day.high_f !== null && day.high_f !== undefined && (
                      <span className="font-medium text-muted">{Math.round(Number(day.high_f))}° / {Math.round(Number(day.low_f ?? day.high_f))}°</span>
                    )}
                  </span>
                ))}
              </div>
            )}
          </section>

          {/* Snow vs crowd graph */}
          <section className="card p-4 sm:p-5" data-testid="admin-snow-insights">
            <div className="mb-3 flex items-start gap-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-ink text-white"><BarChart3 className="h-4 w-4" /></span>
              <div>
                <h2 className="font-display text-base font-bold text-ink">How snow changes waits by day</h2>
                <p className="mt-0.5 max-w-3xl text-xs leading-relaxed text-muted">
                  Average waits from real rider wait reports at this mountain, grouped by day of week and snow condition. No estimates are added.
                </p>
              </div>
            </div>
            <SnowInsightChart insight={insight} />
            <p className="mt-2 text-[11px] text-muted">
              {Number(insight.total_samples || 0) > 0
                ? `${Number(insight.total_samples).toLocaleString()} rider wait report${Number(insight.total_samples) === 1 ? '' : 's'} in the last ${Number(insight.window_days) || 90} days. Today is ${current.day || 'today'}.`
                : `Today is ${current.day || 'today'}.`}
            </p>
          </section>

          {/* Lift status */}
          <section className="card p-4 sm:p-5" data-testid="admin-lifts">
            <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
              <div className="flex items-start gap-2.5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-ink text-white"><CloudSnow className="h-4 w-4" /></span>
                <div>
                  <h2 className="font-display text-base font-bold text-ink">Lifts at {insight.resort.name}</h2>
                  <p className="mt-0.5 text-xs text-muted">
                    {openLiftsCount} of {lifts.length} lifts open. Your setting is the base status. Rider phone motion also sets the board status: moving is open, a stopped chair is on hold, and a long stop is closed.
                  </p>
                </div>
              </div>
              <button
                type="button"
                data-testid="admin-add-lift-toggle"
                aria-expanded={addLiftOpen}
                onClick={() => { setAddLiftOpen((open) => !open); setLiftFormError(null); }}
                className="btn-secondary !min-h-[40px] !px-3.5 !py-2"
              >
                <Plus className={`h-4 w-4 ${addLiftOpen ? 'rotate-45' : ''} transition`} />
                Add lift
              </button>
            </div>

            {addLiftOpen && (
              <form onSubmit={handleAddLift} data-testid="admin-add-lift-form" className="mb-3 rounded-2xl border border-line bg-canvas/60 p-3.5">
                <p className="text-xs leading-relaxed text-muted">
                  Type a lift name. We pick the lift type, capacity, ride time, and map zones, and build starter wait curves. You can change any setting later.
                </p>
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <label className="text-xs font-bold text-ink">
                    Lift name
                    <input
                      data-testid="admin-add-lift-name"
                      value={liftForm.name}
                      onChange={(event) => setLiftForm((form) => ({ ...form, name: event.target.value }))}
                      placeholder="e.g. Summit Express"
                      className="field mt-1"
                      required
                    />
                  </label>
                  <label className="text-xs font-bold text-ink">
                    Lift type
                    <select
                      data-testid="admin-add-lift-type"
                      value={liftForm.lift_type}
                      onChange={(event) => setLiftForm((form) => ({ ...form, lift_type: event.target.value }))}
                      className="field mt-1"
                    >
                      {LIFT_TYPE_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>{option.label}</option>
                      ))}
                    </select>
                  </label>
                  <label className="text-xs font-bold text-ink">
                    Status
                    <select
                      data-testid="admin-add-lift-status"
                      value={liftForm.status}
                      onChange={(event) => setLiftForm((form) => ({ ...form, status: event.target.value }))}
                      className="field mt-1"
                    >
                      {STATUS_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>{option.label}</option>
                      ))}
                    </select>
                  </label>
                </div>
                {liftFormError && (
                  <div role="alert" data-testid="admin-add-lift-error" className="mt-3 rounded-xl border border-red-200 bg-peakfill px-3 py-2 text-xs font-medium text-peaktext">
                    {liftFormError}
                  </div>
                )}
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button type="submit" data-testid="admin-add-lift-submit" disabled={savingLift} className="btn-primary !min-h-[40px] !px-4 !py-2">
                    {savingLift ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                    {savingLift ? 'Adding lift…' : 'Add lift'}
                  </button>
                  <button type="button" onClick={() => setAddLiftOpen(false)} className="btn-secondary !min-h-[40px] !px-3.5 !py-2">
                    Cancel
                  </button>
                </div>
              </form>
            )}

            <div className="space-y-2">
              {lifts.map((lift) => {
                const busy = updatingLiftId === lift.id;
                const open = lift.status === 'open';
                const declaredStatus = lift.declared_status || lift.status;
                const liveUsers = analyticsLiftById.get(lift.id)?.active_users?.total || 0;
                return (
                  <article key={lift.id} data-testid={`admin-lift-${lift.id}`} className="rounded-2xl border border-line bg-canvas/40 p-3.5">
                    {editingLiftId === lift.id ? (
                      <LiftEditorForm
                        lift={lift}
                        perimeter={detail?.resort?.perimeter_polygon}
                        saving={savingLiftEdit}
                        deleting={deletingLiftId === lift.id}
                        error={liftEditError}
                        onSave={(payload) => handleSaveLift(lift.id, payload)}
                        onCancel={() => { setEditingLiftId(null); setLiftEditError(null); }}
                        onDelete={() => handleDeleteLift(lift.id)}
                      />
                    ) : (
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-display text-sm font-bold text-ink sm:text-base">{lift.name}</h3>
                          <LiftStatusPill status={lift.status} liftId={`admin-${lift.id}`} />
                          <LiftMotionBadge motion={lift.motion} liftId={`admin-${lift.id}`} />
                          <span className="rounded-full bg-white px-2.5 py-1 text-xs font-bold tabular-nums text-ink ring-1 ring-line">
                            {open ? `${lift.state?.displayed_wait_minutes ?? 0} min wait` : STATUS_LABELS[lift.status] || 'Closed'}
                          </span>
                          {lift.auto_status && (
                            <span data-testid={`lift-auto-${lift.id}`} className="rounded-full bg-modfill px-2.5 py-1 text-[11px] font-bold text-modtext">
                              Status from phone motion
                            </span>
                          )}
                          {liveUsers > 0 && (
                            <span data-testid={`lift-users-now-${lift.id}`} className="inline-flex items-center gap-1 rounded-full bg-skyfill px-2.5 py-1 text-[11px] font-bold text-skytext">
                              <Users className="h-3 w-3" />
                              {liveUsers} app user{liveUsers === 1 ? '' : 's'} now
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-[11px] font-medium text-muted">
                          {liftSnowImpactText(lift)} · {snowBasisText(lift.state?.forecast)} · {lift.active_runs_count} of {lift.total_runs_count} runs open
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <div className="flex flex-wrap gap-1.5" role="group" aria-label={`Set status for ${lift.name}`}>
                          {STATUS_OPTIONS.map((option) => {
                            const active = declaredStatus === option.value;
                            return (
                              <button
                                key={option.value}
                                type="button"
                                data-testid={`lift-status-${lift.id}-${option.value}`}
                                aria-pressed={active}
                                disabled={busy}
                                onClick={() => handleSetStatus(lift, option.value)}
                                className={`rounded-full px-3 py-2 text-xs font-semibold transition disabled:opacity-50 ${
                                  active ? 'bg-ink text-white' : 'border border-line bg-white text-muted hover:text-ink'
                                }`}
                              >
                                {option.label}
                              </button>
                            );
                          })}
                        </div>
                        <button
                          type="button"
                          data-testid={`admin-edit-lift-${lift.id}`}
                          aria-label={`Edit ${lift.name}`}
                          onClick={() => { setEditingLiftId(lift.id); setLiftEditError(null); setEditingResort(false); setResortEditError(null); }}
                          className="inline-flex items-center gap-1.5 rounded-full border border-line bg-white px-3 py-2 text-xs font-semibold text-ink transition hover:bg-canvas"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          Edit
                        </button>
                      </div>
                    </div>
                    )}
                  </article>
                );
              })}
            </div>
          </section>
        </div>
      ) : !error ? (
        <div data-testid="admin-empty" className="card mt-5 p-8 text-center">
          <p className="font-display text-lg font-bold text-ink">No mountains yet</p>
          <p className="mx-auto mt-1 max-w-md text-sm leading-relaxed text-muted">
            {user.role === 'super_admin'
              ? 'Use Add mountain above to add your first mountain. We find the place and add a first lift for you.'
              : 'No mountain is assigned to this account yet. Ask a super admin to assign one.'}
          </p>
        </div>
      ) : null}
    </div>
  );
}

export default function Admin() {
  return (
    <AuthGate title="Admin sign in" subtitle="Sign in with your admin account to view app analytics, snow insights, and lift status.">
      <AdminHomeContent />
    </AuthGate>
  );
}
