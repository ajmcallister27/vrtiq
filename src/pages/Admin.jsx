// Staff admin area: sign-in, mountain and lift tools, analytics, messages, and accounts.

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, Navigate, NavLink, useLocation } from 'react-router-dom';
import {
  Activity, AlertTriangle, ArrowLeft, BarChart3, BookOpen, Check, ChevronDown, CloudSnow, Copy, KeyRound, Loader2, LogOut, Mail, MailOpen, Mountain, Pencil, Plus, RefreshCw,
  Save, ShieldCheck, Snowflake, ThermometerSnowflake, Trash2, UserPlus, Users,
} from 'lucide-react';
import { api } from '@/api/client';
import { useAuth } from '@/lib/AuthContext';
import { AuthGate } from '@/components/AuthGate';
import SnowInsightChart from '@/components/SnowInsightChart';
import UsageTrendChart from '@/components/UsageTrendChart';
import LiftActivityPanel from '@/components/LiftActivityPanel';
import LiftWaitHistoryPanel from '@/components/LiftWaitHistoryPanel';
import ResortEditorForm from '@/components/ResortEditorForm';
import LiftEditorForm from '@/components/LiftEditorForm';
import AdminRunsSection from '@/components/AdminRunsSection';
import CrossResortConnectionPicker, { AccessibleLiftsChecklist } from '@/components/LiftConnectionPicker';
import { LiftMotionBadge, LiftStatusPill } from '@/components/Badges';
import { STATUS_LABELS, forecastDayLabel, formatRelativeTime, formatWaitMinutes, snowBasisText, snowEffectText } from '@/lib/format';
import { sortLifts } from '@/lib/sortLists';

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
  { value: 'magic_carpet', label: 'Magic Carpet' },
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
      className={`rounded-xl border px-3 py-2.5 ${alert ? 'border-line bg-modfill' : 'border-line bg-canvas/60'}`}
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
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-ink text-onink"><Mail className="h-4 w-4" /></span>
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
        <div role="alert" data-testid="admin-contact-error" className="mb-3 rounded-xl border border-line bg-peakfill px-3 py-2 text-xs font-medium text-peaktext">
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
                className={`rounded-2xl border px-3.5 py-3 ${message.is_read ? 'border-line bg-canvas/40' : 'border-skyborder bg-skyfill/40'}`}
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
                        <span className="rounded-full bg-skytext px-2 py-0.5 text-[10px] font-bold text-onink">New</span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onToggleRead(message)}
                    disabled={busy}
                    data-testid={`contact-message-read-${message.id}`}
                    className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-2 text-xs font-semibold text-ink transition hover:bg-canvas disabled:opacity-50"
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

const FALLBACK_ACCESS_LEVELS = [
  { value: 'super_admin', label: 'Super admin', description: 'All mountains, admin accounts, contact messages, and routing connections.' },
  { value: 'manager', label: 'Resort manager', description: 'Edit the assigned mountain, lifts, status, snow refresh, and routing connections.' },
  { value: 'operator', label: 'Lift operator', description: 'Change lift status for the assigned mountain and view its admin data.' },
  { value: 'viewer', label: 'Viewer', description: 'View admin data for the assigned mountain only.' },
];

function AdminUserRow({ account, isSelf, resorts, levels, onUpdated, onDeleted, onNotice }) {
  const initialLevel = account.access_level || (account.role === 'super_admin' ? 'super_admin' : 'manager');
  const [level, setLevel] = useState(initialLevel);
  const [resortId, setResortId] = useState(account.assigned_resort_id || resorts[0]?.id || '');
  const [password, setPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState(null);
  const needsResort = level !== 'super_admin';

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      const payload = { access_level: level };
      if (needsResort) payload.assigned_resort_id = resortId;
      if (password.trim()) payload.password = password.trim();
      const data = await api.admin.updateUser(account.id, payload);
      setPassword('');
      onUpdated?.(data.user);
      onNotice?.(`Saved access for ${account.email}.`);
    } catch (saveError) {
      setError(saveError?.message || 'Could not update this admin account.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    setError(null);
    try {
      await api.admin.deleteUser(account.id);
      onDeleted?.(account.id);
      onNotice?.(`Removed ${account.email}.`);
    } catch (deleteError) {
      setError(deleteError?.message || 'Could not remove this admin account.');
      setDeleting(false);
    }
  };

  return (
    <li data-testid={`admin-user-row-${account.id}`} className="rounded-2xl border border-line bg-canvas/40 p-3.5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-display text-sm font-bold text-ink sm:text-base">{account.email}</span>
            {isSelf && <span className="rounded-full bg-skyfill px-2 py-0.5 text-[10px] font-bold text-skytext">You</span>}
            <span className="rounded-full bg-surface px-2.5 py-1 text-[10px] font-bold text-muted ring-1 ring-line">{account.access_label || level}</span>
            {account.assigned_resort_name && <span className="text-[11px] font-medium text-muted">{account.assigned_resort_name}</span>}
          </div>
        </div>
      </div>
      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
        <label className="text-[11px] font-bold text-muted">
          Access level
          <select
            data-testid={`admin-user-level-${account.id}`}
            value={level}
            disabled={isSelf}
            onChange={(event) => setLevel(event.target.value)}
            className="field mt-1 !h-10 !text-xs disabled:opacity-60"
          >
            {levels.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </label>
        <label className="text-[11px] font-bold text-muted">
          Mountain
          <select
            data-testid={`admin-user-resort-${account.id}`}
            value={resortId}
            disabled={!needsResort || resorts.length === 0}
            onChange={(event) => setResortId(event.target.value)}
            className="field mt-1 !h-10 !text-xs disabled:opacity-60"
          >
            {resorts.length === 0 && <option value="">No mountains yet</option>}
            {resorts.map((resort) => (
              <option key={resort.id} value={resort.id}>{resort.name}</option>
            ))}
          </select>
        </label>
        <label className="text-[11px] font-bold text-muted">
          New password <span className="font-medium">(optional)</span>
          <input
            type="password"
            data-testid={`admin-user-password-${account.id}`}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder="Leave blank to keep"
            autoComplete="new-password"
            className="field mt-1 !h-10 !text-xs"
          />
        </label>
      </div>
      {isSelf && (
        <p className="mt-2 text-[11px] font-medium text-muted">You cannot remove your own super admin access or delete your own account.</p>
      )}
      {error && <p role="alert" className="mt-2 text-xs font-semibold text-peaktext">{error}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-testid={`admin-user-save-${account.id}`}
          onClick={handleSave}
          disabled={saving || deleting}
          className="btn-primary !min-h-[36px] !px-3.5 !py-1.5 !text-xs"
        >
          {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
          Save changes
        </button>
        {!isSelf && (
          <button
            type="button"
            data-testid={`admin-user-delete-${account.id}`}
            onClick={handleDelete}
            disabled={saving || deleting}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-line bg-surface px-3.5 py-1.5 text-xs font-semibold text-peaktext transition hover:bg-peakfill disabled:opacity-50"
          >
            {deleting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
            Remove
          </button>
        )}
      </div>
    </li>
  );
}

function AdminUsersSection({ onNotice }) {
  const { user: currentUser } = useAuth();
  const [users, setUsers] = useState([]);
  const [resorts, setResorts] = useState([]);
  const [levels, setLevels] = useState(FALLBACK_ACCESS_LEVELS);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [form, setForm] = useState({ email: '', password: '', access_level: 'manager', assigned_resort_id: '' });
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.admin.users();
      const list = Array.isArray(data.users) ? data.users : [];
      const resortList = Array.isArray(data.resorts) ? data.resorts : [];
      const levelList = Array.isArray(data.access_levels) && data.access_levels.length > 0 ? data.access_levels : FALLBACK_ACCESS_LEVELS;
      setUsers(list);
      setResorts(resortList);
      setLevels(levelList);
      setForm((previous) => ({
        ...previous,
        assigned_resort_id: previous.assigned_resort_id || resortList[0]?.id || '',
      }));
    } catch (loadError) {
      setError(loadError?.message || 'Could not load admin accounts.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const handleCreate = async (event) => {
    event.preventDefault();
    setFormError(null);
    const email = form.email.trim();
    if (!email) return setFormError('Enter an email address.');
    if (form.password.length < 8) return setFormError('Password must be at least 8 characters.');
    if (form.access_level !== 'super_admin' && !form.assigned_resort_id) return setFormError('Choose a mountain for this account.');
    setCreating(true);
    try {
      const data = await api.admin.createUser({
        email,
        password: form.password,
        access_level: form.access_level,
        assigned_resort_id: form.access_level === 'super_admin' ? null : form.assigned_resort_id,
      });
      setUsers((previous) => [...previous, data.user].sort((a, b) => {
        const superDiff = Number(b.role === 'super_admin') - Number(a.role === 'super_admin');
        return superDiff !== 0 ? superDiff : String(a.email).localeCompare(String(b.email));
      }));
      setForm((previous) => ({ ...previous, email: '', password: '' }));
      onNotice?.(`Created admin account ${data.user.email}.`);
    } catch (createError) {
      setFormError(createError?.message || 'Could not create the admin account.');
    } finally {
      setCreating(false);
    }
  };

  const needsResort = form.access_level !== 'super_admin';

  return (
    <section className="card mt-4 p-4 sm:p-5" data-testid="admin-users-section">
      <div className="flex items-start gap-2.5">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-ink text-onink"><UserPlus className="h-4 w-4" /></span>
        <div>
          <h2 className="font-display text-base font-bold text-ink">Admin accounts and access levels</h2>
          <p className="mt-0.5 max-w-3xl text-xs leading-relaxed text-muted">
            Create other admins and choose what each one can do. Super admins manage all mountains, accounts, contact messages, and connections. Resort managers edit their assigned mountain, lifts, status, snow, and connections. Lift operators can change lift status only. Viewers can only look.
          </p>
        </div>
      </div>

      <form onSubmit={handleCreate} data-testid="admin-user-form" className="mt-4 rounded-2xl border border-line bg-canvas/60 p-3.5">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-xs font-bold text-ink">
            Email
            <input
              type="email"
              data-testid="admin-user-email"
              value={form.email}
              onChange={(event) => setForm((previous) => ({ ...previous, email: event.target.value }))}
              placeholder="name@mountain.com"
              autoComplete="off"
              className="field mt-1"
              required
            />
          </label>
          <label className="text-xs font-bold text-ink">
            Password
            <input
              type="password"
              data-testid="admin-user-password"
              value={form.password}
              onChange={(event) => setForm((previous) => ({ ...previous, password: event.target.value }))}
              placeholder="At least 8 characters"
              autoComplete="new-password"
              minLength={8}
              className="field mt-1"
              required
            />
          </label>
          <label className="text-xs font-bold text-ink">
            Access level
            <select
              data-testid="admin-user-level"
              value={form.access_level}
              onChange={(event) => setForm((previous) => ({ ...previous, access_level: event.target.value }))}
              className="field mt-1"
            >
              {levels.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </label>
          <label className="text-xs font-bold text-ink">
            Mountain
            <select
              data-testid="admin-user-resort"
              value={form.assigned_resort_id}
              disabled={!needsResort}
              onChange={(event) => setForm((previous) => ({ ...previous, assigned_resort_id: event.target.value }))}
              className="field mt-1 disabled:opacity-60"
            >
              {!needsResort && <option value="">All mountains</option>}
              {needsResort && resorts.length === 0 && <option value="">Add a mountain first</option>}
              {resorts.map((resort) => (
                <option key={resort.id} value={resort.id}>{resort.name}</option>
              ))}
            </select>
          </label>
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-muted">
          {levels.find((option) => option.value === form.access_level)?.description}
        </p>
        {formError && <p role="alert" data-testid="admin-user-form-error" className="mt-2 rounded-xl border border-line bg-peakfill px-3 py-2 text-xs font-semibold text-peaktext">{formError}</p>}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="submit" data-testid="admin-user-submit" disabled={creating} className="btn-primary !min-h-[40px] !px-4 !py-2">
            {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}
            {creating ? 'Creating…' : 'Create admin account'}
          </button>
        </div>
      </form>

      {error && <p role="alert" className="mt-3 rounded-xl border border-line bg-peakfill px-3 py-2 text-xs font-medium text-peaktext">{error}</p>}
      {loading && users.length === 0 ? (
        <div className="mt-3 flex items-center gap-2 rounded-xl border border-dashed border-line bg-canvas/50 px-3.5 py-4 text-xs font-medium text-muted">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading admin accounts…
        </div>
      ) : (
        <ul className="mt-3 space-y-2" data-testid="admin-user-list">
          {users.map((account) => (
            <AdminUserRow
              key={account.id}
              account={account}
              isSelf={account.id === currentUser?.id}
              resorts={resorts}
              levels={levels}
              onUpdated={(updated) => setUsers((previous) => previous.map((item) => (item.id === updated.id ? { ...item, ...updated } : item)))}
              onDeleted={(id) => setUsers((previous) => previous.filter((item) => item.id !== id))}
              onNotice={onNotice}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function AdminApiKeysSection({ onNotice }) {
  const [clients, setClients] = useState([]);
  const [plans, setPlans] = useState(['partner', 'internal', 'paid']);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [form, setForm] = useState({ name: '', plan: 'partner', scope: 'read', rate: '60', expires: '' });
  const [creating, setCreating] = useState(false);
  const [createdKey, setCreatedKey] = useState(null);
  const [copied, setCopied] = useState(false);
  const [revokingId, setRevokingId] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.admin.apiKeys();
      setClients(Array.isArray(data.clients) ? data.clients : []);
      if (Array.isArray(data.plans) && data.plans.length > 0) setPlans(data.plans);
    } catch (loadError) {
      setError(loadError?.message || 'Could not load API clients.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const handleCreate = async (event) => {
    event.preventDefault();
    setError(null);
    setCopied(false);
    if (form.name.trim().length < 2) return setError('Enter a client name with at least 2 characters.');
    setCreating(true);
    try {
      const payload = {
        name: form.name.trim(),
        plan: form.plan,
        scopes: [form.scope],
        rate_limit_per_minute: Number(form.rate) || 60,
      };
      if (form.expires.trim()) payload.expires_in_days = Number(form.expires);
      const data = await api.admin.createApiKey(payload);
      setCreatedKey(data.api_key);
      setClients((previous) => [data.client, ...previous]);
      setForm((previous) => ({ ...previous, name: '', expires: '' }));
      onNotice?.(`Created API key for ${data.client.name}. Copy it now; it will not be shown again.`);
    } catch (createError) {
      setError(createError?.message || 'Could not create the API key.');
    } finally {
      setCreating(false);
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(createdKey);
      setCopied(true);
    } catch {
      setError('Copy failed. Select the key and copy it by hand.');
    }
  };

  const handleRevoke = async (client) => {
    setRevokingId(client.id);
    setError(null);
    try {
      const data = await api.admin.revokeApiKey(client.id);
      setClients((previous) => previous.map((item) => (item.id === client.id ? data.client : item)));
      onNotice?.(`Revoked API key ${client.key_prefix}…`);
    } catch (revokeError) {
      setError(revokeError?.message || 'Could not revoke the API key.');
    } finally {
      setRevokingId(null);
    }
  };

  return (
    <section className="card mt-4 p-4 sm:p-5" data-testid="admin-api-keys-section">
      <div className="flex items-start gap-2.5">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-ink text-onink"><KeyRound className="h-4 w-4" /></span>
        <div>
          <h2 className="font-display text-base font-bold text-ink">API access for approved clients</h2>
          <p className="mt-0.5 max-w-3xl text-xs leading-relaxed text-muted">
            API data is closed to the public. Issue a key for a partner, resort, or future paid plan. Scopes control read and telemetry access. Keys are stored only as a hash and can be revoked at any time.
          </p>
        </div>
      </div>

      {createdKey && (
        <div data-testid="admin-api-key-created" className="mt-4 rounded-2xl border border-skyborder bg-skyfill/50 p-3.5">
          <div className="text-xs font-bold text-ink">New API key — copy it now</div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 break-all rounded-lg border border-line bg-surface px-2.5 py-2 text-[11px] text-ink">{createdKey}</code>
            <button type="button" onClick={handleCopy} className="btn-secondary !min-h-[36px] !px-3 !py-1.5 !text-xs">
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? 'Copied' : 'Copy key'}
            </button>
          </div>
          <p className="mt-2 text-[11px] font-medium text-muted">This key will not be shown again. Store it in your secret manager, not in code.</p>
        </div>
      )}

      <form onSubmit={handleCreate} data-testid="admin-api-key-form" className="mt-4 rounded-2xl border border-line bg-canvas/60 p-3.5">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <label className="text-xs font-bold text-ink lg:col-span-2">
            Client name
            <input data-testid="admin-api-key-name" value={form.name} onChange={(event) => setForm((p) => ({ ...p, name: event.target.value }))} placeholder="e.g. Resort partner" className="field mt-1" required />
          </label>
          <label className="text-xs font-bold text-ink">
            Plan
            <select data-testid="admin-api-key-plan" value={form.plan} onChange={(event) => setForm((p) => ({ ...p, plan: event.target.value }))} className="field mt-1">
              {plans.map((plan) => <option key={plan} value={plan}>{plan}</option>)}
            </select>
          </label>
          <label className="text-xs font-bold text-ink">
            Scope
            <select data-testid="admin-api-key-scope" value={form.scope} onChange={(event) => setForm((p) => ({ ...p, scope: event.target.value }))} className="field mt-1">
              <option value="read">read — board and routing</option>
              <option value="ingest">ingest — wait and presence reports</option>
            </select>
          </label>
          <label className="text-xs font-bold text-ink">
            Requests / min
            <input data-testid="admin-api-key-rate" type="number" min="1" max="600" value={form.rate} onChange={(event) => setForm((p) => ({ ...p, rate: event.target.value }))} className="field mt-1" />
          </label>
          <label className="text-xs font-bold text-ink">
            Expires in days <span className="font-medium text-muted">(optional)</span>
            <input data-testid="admin-api-key-expires" type="number" min="1" max="3650" value={form.expires} onChange={(event) => setForm((p) => ({ ...p, expires: event.target.value }))} placeholder="Never" className="field mt-1" />
          </label>
        </div>
        {error && <p role="alert" className="mt-2 rounded-xl border border-line bg-peakfill px-3 py-2 text-xs font-semibold text-peaktext">{error}</p>}
        <div className="mt-3">
          <button type="submit" data-testid="admin-api-key-submit" disabled={creating} className="btn-primary !min-h-[40px] !px-4 !py-2">
            {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
            {creating ? 'Creating…' : 'Create API key'}
          </button>
        </div>
      </form>

      {loading && clients.length === 0 ? (
        <div className="mt-3 flex items-center gap-2 rounded-xl border border-dashed border-line bg-canvas/50 px-3.5 py-4 text-xs font-medium text-muted"><Loader2 className="h-4 w-4 animate-spin" /> Loading API clients…</div>
      ) : clients.length === 0 ? (
        <p className="mt-3 rounded-xl border border-dashed border-line bg-canvas/50 px-3.5 py-4 text-xs font-medium text-muted">No API clients yet. Public API access is blocked by default.</p>
      ) : (
        <ul className="mt-3 space-y-2" data-testid="admin-api-key-list">
          {clients.map((client) => (
            <li key={client.id} data-testid={`admin-api-key-row-${client.id}`} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-canvas/40 px-3.5 py-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-display text-sm font-bold text-ink">{client.name}</span>
                  <span className="rounded-full bg-surface px-2 py-0.5 text-[10px] font-bold text-muted ring-1 ring-line">{client.plan}</span>
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${client.is_active ? 'bg-walkon text-walkontext' : 'bg-peakfill text-peaktext'}`}>{client.is_active ? 'Active' : 'Revoked'}</span>
                </div>
                <p className="mt-1 text-[11px] font-medium text-muted">
                  {client.key_prefix}… · scopes: {client.scopes.join(', ')} · {client.rate_limit_per_minute}/min
                  {client.expires_at ? ` · expires ${client.expires_at.slice(0, 10)}` : ' · no expiry'}
                  {client.last_used_at ? ` · last used ${client.last_used_at.slice(0, 16).replace('T', ' ')} UTC` : ' · not used yet'}
                </p>
              </div>
              {client.is_active && (
                <button type="button" data-testid={`admin-api-key-revoke-${client.id}`} onClick={() => handleRevoke(client)} disabled={revokingId === client.id} className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-line bg-surface px-3.5 py-1.5 text-xs font-semibold text-peaktext transition hover:bg-peakfill disabled:opacity-50">
                  {revokingId === client.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                  Revoke
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function AdminDocsSection() {
  const [docs, setDocs] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const data = await api.admin.docs();
        if (active) setDocs(data);
      } catch (loadError) {
        if (active) setError(loadError?.message || 'Could not load internal docs.');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, []);

  return (
    <section className="card mt-5 p-4 sm:p-5" data-testid="admin-docs-section">
      {loading ? (
        <div className="flex items-center gap-2 text-xs font-medium text-muted"><Loader2 className="h-4 w-4 animate-spin" /> Loading internal docs…</div>
      ) : error ? (
        <p role="alert" className="rounded-xl border border-line bg-peakfill px-3 py-2 text-xs font-semibold text-peaktext">{error}</p>
      ) : docs ? (
        <>
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-skyfill px-2.5 py-1 text-[10px] font-bold text-skytext"><ShieldCheck className="h-3.5 w-3.5" /> Super-admin only · not public</span>
              <p className="mt-2 text-xs font-medium text-muted">Updated {docs.updated} · {docs.markdown.split(/\s+/).length.toLocaleString()} words</p>
            </div>
          </div>
          <article data-testid="admin-docs-content" className="admin-docs mt-4" dangerouslySetInnerHTML={{ __html: docs.html }} />
          <details data-testid="admin-openapi" className="mt-5 rounded-2xl border border-line bg-canvas/50 p-3.5">
            <summary className="cursor-pointer text-sm font-bold text-ink">OpenAPI 3.1 spec (private)</summary>
            <p className="mt-2 text-xs text-muted">Use this for approved API clients. Do not publish it or commit issued keys.</p>
            <pre className="mt-3 max-h-[420px] overflow-auto rounded-xl border border-line bg-surface p-3 text-[11px] leading-relaxed text-ink">{JSON.stringify(docs.openapi, null, 2)}</pre>
          </details>
        </>
      ) : null}
    </section>
  );
}

const ADMIN_PAGE_META = {
  mountains: {
    title: 'Mountains & lifts',
    subtitle: 'Manage mountains, snow, lift status, and which lifts are accessible after each lift.',
  },
  analytics: {
    title: 'Analytics',
    subtitle: 'See app use, historical wait times by lift, prediction accuracy, live riders, and flagged outliers.',
  },
  contact: {
    title: 'Contact messages',
    subtitle: 'Read messages sent from the contact form.',
  },
  accounts: {
    title: 'Admin accounts',
    subtitle: 'Create admin accounts, choose what each one can do, and issue API keys.',
  },
  docs: {
    title: 'Docs & API',
    subtitle: 'Internal guide for super admins and approved API clients. This page is not public.',
  },
};

function AdminHomeContent() {
  const { user, logout } = useAuth();
  const location = useLocation();
  const cleanPath = location.pathname.replace(/\/+$/, '') || '/admin';
  const activePage = cleanPath.endsWith('/analytics')
    ? 'analytics'
    : cleanPath.endsWith('/contact')
      ? 'contact'
      : cleanPath.endsWith('/accounts')
        ? 'accounts'
        : cleanPath.endsWith('/docs')
          ? 'docs'
          : cleanPath === '/admin'
            ? 'mountains'
            : 'notFound';
  const [resorts, setResorts] = useState([]);
  const [selectedResortId, setSelectedResortId] = useState('');
  const [insight, setInsight] = useState(null);
  const [analytics, setAnalytics] = useState(null);
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [syncingRuns, setSyncingRuns] = useState(false);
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
  const [addAccessibleIds, setAddAccessibleIds] = useState([]);
  const [addExternalConnections, setAddExternalConnections] = useState([]);
  const [allLifts, setAllLifts] = useState([]);
  const [allResortOptions, setAllResortOptions] = useState([]);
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
  const caps = user?.capabilities || {};
  const isSuperAdmin = Boolean(caps.manage_admins) || user?.role === 'super_admin';
  const canAddResorts = Boolean(caps.add_resorts) || isSuperAdmin;
  const canDeleteResorts = Boolean(caps.delete_resorts) || isSuperAdmin;
  const canEditResort = Boolean(caps.edit_resort) || isSuperAdmin;
  const canEditLifts = Boolean(caps.edit_lifts) || isSuperAdmin;
  const canRefreshSnow = Boolean(caps.refresh_snow) || isSuperAdmin;
  const canSetStatus = Boolean(caps.set_lift_status) || isSuperAdmin;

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
      const [insightResult, analyticsResult, detailResult, connectionsResult] = await Promise.allSettled([
        api.admin.snowInsight(targetId),
        api.admin.analytics(targetId),
        api.admin.resort(targetId),
        api.admin.connections(),
      ]);
      if (insightResult.status === 'rejected') throw insightResult.reason;
      if (detailResult.status === 'rejected') throw detailResult.reason;
      if (connectionsResult.status === 'fulfilled') {
        const connectionData = connectionsResult.value || {};
        setAllLifts(Array.isArray(connectionData.lifts) ? connectionData.lifts : []);
        setAllResortOptions(Array.isArray(connectionData.resorts) ? connectionData.resorts : []);
      }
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
    if (!isSuperAdmin || activePage !== 'contact') return undefined;
    loadContacts();
    const timer = setInterval(() => { loadContacts({ silent: true }); }, 30_000);
    return () => clearInterval(timer);
  }, [isSuperAdmin, activePage, loadContacts]);

  useEffect(() => {
    setNotice(null);
    setError(null);
    setEditingLiftId(null);
    setLiftEditError(null);
    setEditingResort(false);
    setResortEditError(null);
  }, [activePage]);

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
    if (activePage !== 'mountains' && activePage !== 'analytics') return undefined;
    const timer = setInterval(() => {
      load(selectedResortId, { silent: true });
      if (expandedLiftId) loadLiftActivity(expandedLiftId);
    }, 20_000);
    return () => clearInterval(timer);
  }, [activePage, insight, selectedResortId, expandedLiftId, editingResort, editingLiftId, load, loadLiftActivity]);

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
    setAddLiftOpen(false);
    setAddAccessibleIds([]);
    setAddExternalConnections([]);
    setLiftFormError(null);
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

  const handleSyncRuns = async () => {
    if (!selectedResortId) return;
    setSyncingRuns(true);
    setNotice(null);
    setError(null);
    try {
      const result = await api.admin.syncRuns(selectedResortId);
      await load(selectedResortId, { silent: true });
      const summary = result.runs?.summary;
      const liftCount = result.report_lifts?.summary?.total;
      const liftNote = liftCount !== undefined ? ` Lifts: ${liftCount}.` : '';
      setNotice(summary ? `Runs updated: ${summary.open} of ${summary.total} open.${liftNote}` : `Runs and lifts updated from the resort website.${liftNote}`);
    } catch (syncError) {
      setError(syncError?.message || 'Could not sync runs from the resort website.');
    } finally {
      setSyncingRuns(false);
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
      payload.accessible_lift_ids = [
        ...addAccessibleIds.filter((id) => lifts.some((item) => item.id === id)),
        ...addExternalConnections.map((item) => item.lift_id),
      ];
      const lift = await api.admin.quickAddLift(selectedResortId, payload);
      setLiftForm({ name: '', lift_type: '', status: 'closed' });
      setAddAccessibleIds([]);
      setAddExternalConnections([]);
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
      let syncNote = '';
      if (payload.runs_feed_type && payload.runs_feed_type !== 'manual' && payload.runs_feed_url) {
        try {
          const sync = await api.admin.syncRuns(selectedResortId);
          syncNote = sync.runs?.summary ? ` Runs updated: ${sync.runs.summary.open} of ${sync.runs.summary.total} open.` : ' Runs updated.';
        } catch (syncError) {
          syncNote = ` Runs sync failed: ${syncError?.message || 'use Sync runs now to try again.'}`;
        }
      }
      setEditingResort(false);
      setNotice(`Mountain details saved.${syncNote}`);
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

  const handleRunsChanged = async (message) => {
    if (message) setNotice(message);
    await load(selectedResortId, { silent: true });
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

  const liftStats = useMemo(() => sortLifts(Array.isArray(analytics?.lifts) ? analytics.lifts : []), [analytics]);
  const analyticsLiftById = useMemo(() => new Map(liftStats.map((item) => [item.id, item])), [liftStats]);
  const snow = insight?.snow || {};
  const current = insight?.current || {};
  const forecast = Array.isArray(insight?.forecast) ? insight.forecast : [];
  const lifts = useMemo(() => sortLifts(detail?.lifts || []), [detail]);
  const openLiftsCount = lifts.filter((lift) => lift.status === 'open').length;

  const usage = analytics?.usage || {};
  const predictionStats = analytics?.predictions || {};
  const reportStats = analytics?.reports || {};
  const outlierInfo = analytics?.outliers || { count: 0, items: [] };
  const outlierItems = Array.isArray(outlierInfo.items) ? outlierInfo.items : [];
  const outlierCount = Number(outlierInfo.count) || 0;

  if (activePage === 'notFound' || ((activePage === 'contact' || activePage === 'accounts' || activePage === 'docs') && !isSuperAdmin)) {
    return <Navigate to="/admin" replace />;
  }

  const pageMeta = ADMIN_PAGE_META[activePage];
  const navItems = [
    { key: 'mountains', to: '/admin', end: true, label: 'Mountains & lifts', icon: Mountain, testId: 'admin-nav-lifts' },
    { key: 'analytics', to: '/admin/analytics', label: 'Analytics', icon: Activity, testId: 'admin-nav-analytics' },
    ...(isSuperAdmin ? [
      { key: 'contact', to: '/admin/contact', label: 'Contact messages', icon: Mail, testId: 'admin-nav-contact' },
      { key: 'accounts', to: '/admin/accounts', label: 'Admin accounts', icon: Users, testId: 'admin-nav-accounts' },
      { key: 'docs', to: '/admin/docs', label: 'Docs & API', icon: BookOpen, testId: 'admin-nav-docs' },
    ] : []),
  ];

  return (
    <div data-testid={`admin-page-${activePage}`} className="mx-auto max-w-6xl px-4 py-5 lg:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link to="/" className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-ink">
          <ArrowLeft className="h-4 w-4" />
          At a glance
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <span className="chip max-w-full truncate">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
            {user.access_label || (user.role === 'super_admin' ? 'Super admin' : 'Resort admin')} · {user.email}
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

      <nav data-testid="admin-nav" aria-label="Admin sections" className="mt-4 flex flex-wrap gap-2 border-b border-line pb-3">
        {navItems.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.key}
              to={item.to}
              end={item.end}
              data-testid={item.testId}
              className={({ isActive }) => `inline-flex min-h-[44px] items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold transition ${isActive ? 'bg-ink text-onink' : 'border border-line bg-surface text-muted hover:text-ink'}`}
            >
              <Icon className="h-4 w-4" />
              {item.label}
            </NavLink>
          );
        })}
      </nav>

      <div className="mt-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink sm:text-3xl">{pageMeta.title}</h1>
          <p className="mt-1 max-w-2xl text-sm text-muted">{pageMeta.subtitle}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(activePage === 'mountains' || activePage === 'analytics') && (
            <>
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
            </>
          )}
          {activePage === 'mountains' && canEditResort && insight && (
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
          {activePage === 'mountains' && canAddResorts && (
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

      {activePage === 'mountains' && addResortOpen && canAddResorts && (
        <form onSubmit={handleAddResort} data-testid="admin-add-resort-form" className="card mt-4 p-4 sm:p-5">
          <div className="flex items-start gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-ink text-onink"><Mountain className="h-4 w-4" /></span>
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
            <div role="alert" data-testid="admin-add-resort-error" className="mt-3 rounded-xl border border-line bg-peakfill px-3 py-2 text-xs font-medium text-peaktext">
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

      {activePage === 'mountains' && editingResort && insight && detail && (
        <ResortEditorForm
          key={detail.resort.id}
          resort={detail.resort}
          lifts={detail.lifts || []}
          canDelete={canDeleteResorts}
          saving={savingResortEdit}
          deleting={deletingResort}
          error={resortEditError}
          onSave={handleSaveResort}
          onCancel={() => { setEditingResort(false); setResortEditError(null); }}
          onDelete={handleDeleteResort}
        />
      )}

      {error && (
        <div role="alert" className="mt-4 rounded-2xl border border-line bg-peakfill px-4 py-3 text-sm font-medium text-peaktext">
          {error}
        </div>
      )}

      {notice && (
        <div data-testid="admin-notice" role="status" className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-skyfill/60 px-4 py-3 text-sm font-medium text-ink">
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="rounded-full px-2.5 py-1 text-xs font-bold text-skytext transition hover:bg-surface/70"
          >
            Dismiss
          </button>
        </div>
      )}

      {activePage === 'accounts' && isSuperAdmin && (
        <div data-testid="admin-accounts-page" className="mt-5">
          <AdminUsersSection onNotice={setNotice} />
          <AdminApiKeysSection onNotice={setNotice} />
        </div>
      )}

      {activePage === 'docs' && isSuperAdmin && (
        <div data-testid="admin-docs-page">
          <AdminDocsSection />
        </div>
      )}

      {activePage === 'contact' && isSuperAdmin && (
        <div data-testid="admin-contact-page" className="mt-5">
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
        </div>
      )}

      {(activePage === 'mountains' || activePage === 'analytics') && (
        loading && !insight ? (
        <div className="card mt-5 flex items-center justify-center gap-2 py-16 text-sm text-muted">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading admin data…
        </div>
      ) : insight ? (
        <div className="mt-5 space-y-4">
          {activePage === 'analytics' && (
            <>
          {/* App use and prediction accuracy */}
          {analytics && (
            <section className="card p-4 sm:p-5" data-testid="admin-analytics">
              <div className="mb-3 flex items-start gap-2.5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-ink text-onink"><Activity className="h-4 w-4" /></span>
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
                          className="flex w-full flex-wrap items-center justify-between gap-3 rounded-2xl px-3.5 py-3 text-left transition hover:bg-surface/70"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-display text-sm font-bold text-ink sm:text-base">{stat.name}</span>
                              <LiftStatusPill status={stat.status} liftId={`analytics-${stat.id}`} />
                              <LiftMotionBadge motion={stat.motion} liftId={`analytics-${stat.id}`} />
                              {stat.auto_status && (
                                <span data-testid={`analytics-lift-auto-${stat.id}`} className="rounded-full bg-modfill px-2 py-0.5 text-[10px] font-bold text-modtext">
                                  From rider reports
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

          {/* Historical wait times for one lift */}
          {analytics && (
            <LiftWaitHistoryPanel
              key={analytics.resort?.id || selectedResortId}
              resort={analytics.resort}
              lifts={liftStats}
            />
          )}

          {/* Flagged outliers */}
          {analytics && (
            <section className="card p-4 sm:p-5" data-testid="admin-outliers">
              <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                <div className="flex items-start gap-2.5">
                  <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-onink ${outlierCount > 0 ? 'bg-peaktext' : 'bg-ink'}`}>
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
                        className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-modfill/60 px-3.5 py-3"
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
                            className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-3 py-2 text-xs font-semibold text-ink transition hover:bg-canvas"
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

            </>
          )}

          {activePage === 'mountains' && (
            <>
          {/* Snow summary */}
          <section className="card p-4 sm:p-5" data-testid="admin-snow-summary">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-ink text-onink"><Snowflake className="h-4 w-4" /></span>
                <div>
                  <h2 className="font-display text-base font-bold text-ink">Snow at {insight.resort.name}</h2>
                  <p className="mt-0.5 text-xs text-muted">
                    {snow.source && snow.source !== 'seed' ? 'Live weather data' : 'Latest snow report'}
                    {snow.fetched_at ? ` · updated ${formatRelativeTime(snow.fetched_at)}` : ''}
                    {snow.temperature_f !== null && snow.temperature_f !== undefined ? ` · ${Math.round(Number(snow.temperature_f))}°F` : ''}
                  </p>
                </div>
              </div>
              {canRefreshSnow && (
                <div className="flex flex-wrap items-center gap-2">
                  {detail?.resort?.runs_feed_type && detail.resort.runs_feed_type !== 'manual' && detail.resort.runs_feed_url && (
                    <button
                      type="button"
                      data-testid="admin-sync-runs"
                      onClick={handleSyncRuns}
                      disabled={syncingRuns}
                      className="btn-secondary !min-h-[40px] !px-3.5 !py-2"
                    >
                      <RefreshCw className={`h-4 w-4 ${syncingRuns ? 'animate-spin' : ''}`} />
                      {syncingRuns ? 'Syncing runs & lifts…' : 'Sync runs & lifts now'}
                    </button>
                  )}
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
              )}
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

            {detail?.runs && detail.resort?.runs_feed_type && detail.resort.runs_feed_type !== 'manual' && (
              <div data-testid="admin-runs-summary" className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-canvas/60 px-4 py-2.5 text-xs text-muted">
                <span>
                  <span className="font-bold text-ink">Runs:</span>{' '}
                  {detail.runs.summary?.open ?? 0} of {detail.runs.summary?.total ?? 0} open
                  {detail.report_lifts?.summary?.total !== undefined ? ` · Lifts: ${detail.report_lifts.summary.total}` : ''}
                  {detail.runs.area ? ` · ${detail.runs.area}` : ''}
                  {detail.runs.synced_at ? ` · synced ${formatRelativeTime(detail.runs.synced_at)}` : ' · not synced yet'}
                  {detail.runs.error ? ` · ${detail.runs.error}` : ''}
                </span>
              </div>
            )}

            <div className="mt-3 rounded-2xl border border-line bg-skyfill/50 px-4 py-3 text-sm text-ink" data-testid="admin-today-outlook">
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
                  <span key={day.date} className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-ink">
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
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-ink text-onink"><BarChart3 className="h-4 w-4" /></span>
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
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-ink text-onink"><CloudSnow className="h-4 w-4" /></span>
                <div>
                  <h2 className="font-display text-base font-bold text-ink">Lifts at {insight.resort.name}</h2>
                  <p className="mt-0.5 text-xs text-muted">
                    {openLiftsCount} of {lifts.length} lifts open. Your setting is the base status. Rider phone motion also sets the board status: moving is open, a stopped chair is on hold, and a long stop is closed. Two recent rider trips also make a closed lift show open.
                  </p>
                </div>
              </div>
              {canEditLifts && (
                <button
                  type="button"
                  data-testid="admin-add-lift-toggle"
                  aria-expanded={addLiftOpen}
                  onClick={() => {
                    setAddLiftOpen((open) => {
                      const next = !open;
                      if (next) {
                        setLiftForm({ name: '', lift_type: '', status: 'closed' });
                        setAddAccessibleIds(lifts.map((item) => item.id));
                        setAddExternalConnections([]);
                        setLiftFormError(null);
                      }
                      return next;
                    });
                  }}
                  className="btn-secondary !min-h-[40px] !px-3.5 !py-2"
                >
                  <Plus className={`h-4 w-4 ${addLiftOpen ? 'rotate-45' : ''} transition`} />
                  Add lift
                </button>
              )}
            </div>

            {activePage === 'mountains' && addLiftOpen && canEditLifts && (
              <form onSubmit={handleAddLift} data-testid="admin-add-lift-form" className="mb-3 rounded-2xl border border-line bg-canvas/60 p-3.5">
                <p className="text-xs leading-relaxed text-muted">
                  Type a lift name. We pick the lift type, capacity, ride time, and map zones, and build starter wait curves. Check which lifts are accessible after riding this lift, and add any other-resort connections. You can change any setting later.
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
                <div className="mt-3 space-y-3">
                  <AccessibleLiftsChecklist
                    lifts={lifts}
                    selectedIds={addAccessibleIds}
                    onToggle={(id) => setAddAccessibleIds((previous) => (previous.includes(id) ? previous.filter((value) => value !== id) : [...previous, id]))}
                    onSelectAll={() => setAddAccessibleIds(lifts.map((item) => item.id))}
                    onClear={() => setAddAccessibleIds([])}
                    disabled={savingLift}
                    testIdPrefix="admin-add-lift-access"
                  />
                  <CrossResortConnectionPicker
                    resorts={allResortOptions.length > 0 ? allResortOptions : resorts}
                    allLifts={allLifts}
                    currentResortId={selectedResortId}
                    selected={addExternalConnections}
                    onChange={setAddExternalConnections}
                    disabled={savingLift}
                  />
                </div>
                {liftFormError && (
                  <div role="alert" data-testid="admin-add-lift-error" className="mt-3 rounded-xl border border-line bg-peakfill px-3 py-2 text-xs font-medium text-peaktext">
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
                        resortLifts={lifts}
                        allLifts={allLifts}
                        resorts={allResortOptions.length > 0 ? allResortOptions : resorts}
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
                          <span className="rounded-full bg-surface px-2.5 py-1 text-xs font-bold tabular-nums text-ink ring-1 ring-line">
                            {open ? `${lift.state?.displayed_wait_minutes ?? 0} min wait` : STATUS_LABELS[lift.status] || 'Closed'}
                          </span>
                          {lift.auto_status && (
                            <span data-testid={`lift-auto-${lift.id}`} className="rounded-full bg-modfill px-2.5 py-1 text-[11px] font-bold text-modtext">
                              Status set from rider reports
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
                        {canSetStatus && (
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
                                    active ? 'bg-ink text-onink' : 'border border-line bg-surface text-muted hover:text-ink'
                                  }`}
                                >
                                  {option.label}
                                </button>
                              );
                            })}
                          </div>
                        )}
                        {canEditLifts && (
                          <button
                            type="button"
                            data-testid={`admin-edit-lift-${lift.id}`}
                            aria-label={`Edit ${lift.name}`}
                            onClick={() => { setEditingLiftId(lift.id); setLiftEditError(null); setEditingResort(false); setResortEditError(null); }}
                            className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-2 text-xs font-semibold text-ink transition hover:bg-canvas"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                            Edit
                          </button>
                        )}
                      </div>
                    </div>
                    )}
                  </article>
                );
              })}
            </div>
          </section>

          {detail && (
            <AdminRunsSection
              key={selectedResortId}
              resortId={selectedResortId}
              resortName={detail.resort?.name || insight?.resort?.name || ''}
              runs={detail.runs}
              lifts={lifts}
              canEdit={canEditResort}
              onChanged={handleRunsChanged}
            />
          )}
            </>
          )}
        </div>
      ) : !error ? (
        <div data-testid="admin-empty" className="card mt-5 p-8 text-center">
          <p className="font-display text-lg font-bold text-ink">No mountains yet</p>
          <p className="mx-auto mt-1 max-w-md text-sm leading-relaxed text-muted">
            {canAddResorts
              ? 'Use Add mountain above to add your first mountain. We find the place and add a first lift for you.'
              : 'No mountain is assigned to this account yet. Ask a super admin to assign one.'}
          </p>
        </div>
      ) : null
      )}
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
