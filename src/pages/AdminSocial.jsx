// Admin social page: upcoming post schedule, caption and time edits, and the
// reel studio that turns an uploaded script-following video into a vertical
// reel for Facebook and Instagram.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, Check, Clock, ExternalLink, Film, Image as ImageIcon, Loader2,
  Pencil, Play, Plus, RotateCcw, Save, Send, Trash2, Upload, Video, X,
} from 'lucide-react';
import { api } from '@/api/client';

const TZ = 'America/Los_Angeles';

function zoneParts(date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(date));
  const pick = (type) => parts.find((part) => part.type === type)?.value || '00';
  return { year: pick('year'), month: pick('month'), day: pick('day'), hour: pick('hour'), minute: pick('minute') };
}

/** ISO UTC -> value for <input type="datetime-local"> in Pacific time. */
function toPacificInput(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const p = zoneParts(date);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/** Pacific wall time from datetime-local -> ISO UTC. */
function pacificInputToIso(value) {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value);
  if (!match) return null;
  const [year, month, day, hour, minute] = match.slice(1).map(Number);
  const target = Date.UTC(year, month - 1, day, hour, minute);
  let utc = target;
  for (let index = 0; index < 3; index += 1) {
    const p = zoneParts(new Date(utc));
    const asUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute));
    utc += target - asUtc;
  }
  return new Date(utc).toISOString();
}

function formatPacific(iso, { withZone = true } = {}) {
  if (!iso) return 'No date set';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'No date set';
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: TZ,
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      ...(withZone ? { timeZoneName: 'short' } : {}),
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  }
}

/** Tomorrow at 7:10 a.m. Pacific, the usual morning post slot. */
function nextMorningSlot() {
  const p = zoneParts(new Date());
  const next = new Date(Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day) + 1));
  return `${next.toISOString().slice(0, 10)}T07:10`;
}

const RESORT_LABELS = {
  alpental: 'Alpental',
  'snoqualmie-west': 'Snoqualmie West',
  both: 'Alpental + West',
};

const STATUS_META = {
  scheduled: { label: 'Scheduled', className: 'bg-skyfill text-skytext' },
  processing: { label: 'Editing reel', className: 'bg-modfill text-modtext' },
  draft: { label: 'Draft', className: 'bg-canvas text-muted ring-1 ring-line' },
  published: { label: 'Published', className: 'bg-walkon text-walkontext' },
  failed: { label: 'Needs attention', className: 'bg-peakfill text-peaktext' },
  partial: { label: 'Partly published', className: 'bg-peakfill text-peaktext' },
};

function StatusPill({ status }) {
  const meta = STATUS_META[status] || STATUS_META.draft;
  return <span className={`rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide ${meta.className}`}>{meta.label}</span>;
}

function hasPublishedResult(post) {
  return Boolean(post?.results?.facebook?.status === 'published' || post?.results?.instagram?.status === 'published');
}

function formatBytes(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return '';
  if (value >= 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  if (value >= 1024) return `${Math.round(value / 1024)} KB`;
  return `${value} B`;
}

function PlatformResultLine({ platform, result }) {
  if (!result) return null;
  const label = platform === 'facebook' ? 'Facebook' : 'Instagram';
  if (result.status === 'published') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-walkontext">
        <Check className="h-3.5 w-3.5" /> {label} published
        {result.permalink && (
          <a href={result.permalink} target="_blank" rel="noopener noreferrer" className="underline decoration-dotted underline-offset-2">
            open <ExternalLink className="inline h-3 w-3" />
          </a>
        )}
      </span>
    );
  }
  if (result.status === 'failed') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-peaktext">
        <AlertTriangle className="h-3.5 w-3.5" /> {label}: {result.error || 'failed'}
      </span>
    );
  }
  return <span className="text-[11px] font-medium text-muted">{label}: {result.status}</span>;
}

function PostThumb({ post }) {
  const src = post.kind === 'reel' ? post.reel?.cover_url : post.image_url;
  return (
    <div className="h-[92px] w-[72px] shrink-0 overflow-hidden rounded-xl border border-line bg-canvas">
      {src ? (
        <img src={src} alt="" className="h-full w-full object-cover" loading="lazy" />
      ) : (
        <div className="flex h-full w-full items-center justify-center text-muted">
          {post.kind === 'reel' ? <Film className="h-5 w-5" /> : <ImageIcon className="h-5 w-5" />}
        </div>
      )}
    </div>
  );
}

export default function AdminSocialSection({ onNotice }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [editForm, setEditForm] = useState({ caption: '', schedule: '', platforms: { facebook: true, instagram: true }, addLive: true });
  const [editError, setEditError] = useState(null);
  const [savingEdit, setSavingEdit] = useState(false);

  const [newPostOpen, setNewPostOpen] = useState(false);
  const [newPostForm, setNewPostForm] = useState({ templateId: '', caption: '', schedule: nextMorningSlot(), platforms: { facebook: true, instagram: true }, addLive: true });
  const [newPostError, setNewPostError] = useState(null);
  const [savingNewPost, setSavingNewPost] = useState(false);

  const [reelOpen, setReelOpen] = useState(false);
  const [reelForm, setReelForm] = useState({ scriptId: '', title: '', lines: '', cta: '', style: 'alpine', hookSeconds: 3, resortId: 'both', caption: '', schedule: nextMorningSlot(), platforms: { facebook: true, instagram: true }, addLive: true });
  const [reelFile, setReelFile] = useState(null);
  const [reelError, setReelError] = useState(null);
  const [reelJob, setReelJob] = useState(null);
  const [reelSubmitting, setReelSubmitting] = useState(false);
  const reelFormReady = useRef(false);
  const editorPanelRef = useRef(null);

  const defaults = data?.defaults || null;
  const scripts = defaults?.reelScripts || [];
  const styles = defaults?.styles || [];
  const templates = defaults?.templates || [];
  const maxUploadBytes = Number(defaults?.maxUploadBytes) || 250 * 1024 * 1024;
  const timezone = defaults?.timezone || TZ;

  const load = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    try {
      const result = await api.admin.social.posts();
      setData(result);
      setError(null);
      return result;
    } catch (loadError) {
      if (!silent) setError(loadError?.message || 'Could not load the social schedule.');
      return null;
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // Fill the reel form from the first script template once defaults arrive.
  useEffect(() => {
    if (reelFormReady.current || !scripts.length) return;
    reelFormReady.current = true;
    applyScript(scripts[0].id, scripts);
  }, [scripts]);

  const posts = Array.isArray(data?.posts) ? data.posts : [];
  const hasProcessing = posts.some((post) => post.status === 'processing' || post.reel?.status === 'processing');

  useEffect(() => {
    if (!hasProcessing) return undefined;
    const timer = setInterval(() => { load({ silent: true }); }, 3000);
    return () => clearInterval(timer);
  }, [hasProcessing, load]);

  // Poll the reel editor job until it is ready or fails.
  useEffect(() => {
    if (reelJob?.phase !== 'editing' || !reelJob?.reelId) return undefined;
    let cancelled = false;
    const check = async () => {
      try {
        const result = await api.admin.social.reel(reelJob.reelId);
        if (cancelled) return;
        const reel = result.reel;
        if (reel.status === 'ready') {
          setReelJob((job) => (job && job.reelId === reel.id ? { ...job, phase: 'ready', reel, error: null } : job));
          onNotice?.('Reel edited and saved to the schedule. Preview it below.');
          load({ silent: true });
        } else if (reel.status === 'failed') {
          setReelJob((job) => (job && job.reelId === reel.id ? { ...job, phase: 'error', reel, error: reel.error || 'The editor failed.' } : job));
          load({ silent: true });
        } else {
          setReelJob((job) => (job && job.reelId === reel.id ? { ...job, reel } : job));
        }
      } catch { /* keep polling; the list refresh below will report a hard failure */ }
    };
    check();
    const timer = setInterval(check, 2500);
    return () => { cancelled = true; clearInterval(timer); };
  }, [reelJob?.phase, reelJob?.reelId, load, onNotice]);

  const upcoming = useMemo(() => posts
    .filter((post) => post.status !== 'published')
    .sort((a, b) => {
      const aTime = a.scheduled_at ? new Date(a.scheduled_at).getTime() : Number.MAX_SAFE_INTEGER;
      const bTime = b.scheduled_at ? new Date(b.scheduled_at).getTime() : Number.MAX_SAFE_INTEGER;
      if (aTime !== bTime) return aTime - bTime;
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    }), [posts]);
  const published = useMemo(() => posts
    .filter((post) => post.status === 'published')
    .sort((a, b) => new Date(b.published_at || b.updated_at).getTime() - new Date(a.published_at || a.updated_at).getTime()), [posts]);

  function applyScript(scriptId, list = scripts) {
    const script = list.find((item) => item.id === scriptId) || list[0];
    if (!script) return;
    setReelForm((form) => ({
      ...form,
      scriptId: script.id,
      title: script.title || '',
      lines: Array.isArray(script.lines) ? script.lines.join('\n') : '',
      cta: script.cta || '',
      style: script.style || 'alpine',
      hookSeconds: Number(script.hookSeconds) || 3,
      resortId: script.resortId || 'both',
      caption: script.caption || '',
    }));
  }

  function startEdit(post) {
    setEditingId(post.id);
    setEditError(null);
    setEditForm({
      caption: post.caption || '',
      schedule: toPacificInput(post.scheduled_at),
      platforms: { facebook: post.platforms?.facebook !== false, instagram: post.platforms?.instagram !== false },
      addLive: Boolean(post.add_live_line),
    });
  }

  const handleSaveEdit = async (event, post) => {
    event.preventDefault();
    setEditError(null);
    if (!editForm.caption.trim()) return setEditError('Caption cannot be empty.');
    if (!editForm.platforms.facebook && !editForm.platforms.instagram) return setEditError('Pick Facebook, Instagram, or both.');
    setSavingEdit(true);
    try {
      await api.admin.social.updatePost(post.id, {
        caption: editForm.caption.trim(),
        scheduled_at: pacificInputToIso(editForm.schedule),
        platforms: editForm.platforms,
        add_live_line: post.kind === 'reel' ? Boolean(post.add_live_line) : editForm.addLive,
      });
      setEditingId(null);
      onNotice?.(`Saved “${post.title || 'post'}”${editForm.schedule ? ` for ${formatPacific(pacificInputToIso(editForm.schedule))}` : ' as a draft'}.`);
      await load({ silent: true });
    } catch (saveError) {
      setEditError(saveError?.message || 'Could not save the post.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handlePublishNow = async (post) => {
    setBusyId(post.id);
    setError(null);
    try {
      await api.admin.social.publishNow(post.id);
      onNotice?.(`“${post.title || 'Post'}” is queued. It goes out on the next run, usually within 15 minutes.`);
      await load({ silent: true });
    } catch (publishError) {
      setError(publishError?.message || 'Could not queue the post.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRetry = async (post) => {
    setBusyId(post.id);
    setError(null);
    try {
      await api.admin.social.retryPost(post.id);
      onNotice?.(`“${post.title || 'Post'}” is queued to try again on the next run.`);
      await load({ silent: true });
    } catch (retryError) {
      setError(retryError?.message || 'Could not retry the post.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (post) => {
    if (typeof window !== 'undefined' && !window.confirm(`Delete “${post.title || 'this post'}”? This cannot be undone.`)) return;
    setBusyId(post.id);
    setError(null);
    try {
      await api.admin.social.deletePost(post.id);
      if (editingId === post.id) setEditingId(null);
      onNotice?.('Post deleted.');
      await load({ silent: true });
    } catch (deleteError) {
      setError(deleteError?.message || 'Could not delete the post.');
    } finally {
      setBusyId(null);
    }
  };

  const selectTemplate = (templateId) => {
    const template = templates.find((item) => item.id === templateId);
    setNewPostForm((form) => ({
      ...form,
      templateId,
      caption: template?.caption || '',
      addLive: true,
    }));
  };

  const handleCreatePost = async (event) => {
    event.preventDefault();
    setNewPostError(null);
    if (!newPostForm.templateId) return setNewPostError('Pick a post template.');
    if (!newPostForm.caption.trim()) return setNewPostError('Caption cannot be empty.');
    if (!newPostForm.platforms.facebook && !newPostForm.platforms.instagram) return setNewPostError('Pick Facebook, Instagram, or both.');
    setSavingNewPost(true);
    try {
      await api.admin.social.createPost({
        template_id: newPostForm.templateId,
        caption: newPostForm.caption.trim(),
        scheduled_at: pacificInputToIso(newPostForm.schedule),
        platforms: newPostForm.platforms,
        add_live_line: newPostForm.addLive,
      });
      setNewPostOpen(false);
      setNewPostForm({ templateId: '', caption: '', schedule: nextMorningSlot(), platforms: { facebook: true, instagram: true }, addLive: true });
      onNotice?.('Image post added to the schedule.');
      await load({ silent: true });
    } catch (createError) {
      setNewPostError(createError?.message || 'Could not add the post.');
    } finally {
      setSavingNewPost(false);
    }
  };

  const handleReelSubmit = async (event) => {
    event.preventDefault();
    setReelError(null);
    if (!reelFile) return setReelError('Choose a video file first.');
    if (reelFile.size > maxUploadBytes) return setReelError(`Videos can be up to ${Math.round(maxUploadBytes / (1024 * 1024))} MB.`);
    if (!reelFile.type?.startsWith('video/') && !/\.(mp4|mov|m4v|webm|mkv)$/i.test(reelFile.name || '')) {
      return setReelError('Upload an MP4, MOV, M4V, WebM, or MKV video.');
    }
    const lines = reelForm.lines.split('\n').map((line) => line.trim()).filter(Boolean);
    if (reelForm.title.trim().length < 2) return setReelError('Add a short hook title.');
    if (lines.length === 0) return setReelError('Add at least one script line.');
    if (!reelForm.caption.trim()) return setReelError('Caption cannot be empty.');
    if (!reelForm.platforms.facebook && !reelForm.platforms.instagram) return setReelError('Pick Facebook, Instagram, or both.');

    setReelSubmitting(true);
    try {
      const created = await api.admin.social.createReel({
        script: {
          title: reelForm.title.trim(),
          lines,
          cta: reelForm.cta.trim(),
          style: reelForm.style,
          hookSeconds: Number(reelForm.hookSeconds) || 3,
        },
        resort_id: reelForm.resortId,
        caption: reelForm.caption.trim(),
        scheduled_at: pacificInputToIso(reelForm.schedule),
        platforms: reelForm.platforms,
        add_live_line: reelForm.addLive,
      });
      const reelId = created.reel.id;
      setReelJob({ reelId, postId: created.post.id, filename: reelFile.name, fileSize: reelFile.size, progress: 0, phase: 'uploading', reel: created.reel, error: null });
      load({ silent: true });
      try {
        await api.admin.social.uploadReelVideo(reelId, reelFile, (percent) => {
          setReelJob((job) => (job && job.reelId === reelId ? { ...job, progress: percent } : job));
        });
        setReelJob((job) => (job && job.reelId === reelId ? { ...job, phase: 'editing', progress: 100 } : job));
      } catch (uploadError) {
        setReelJob((job) => (job && job.reelId === reelId ? { ...job, phase: 'error', error: uploadError?.message || 'Upload failed.' } : job));
      }
    } catch (createError) {
      setReelError(createError?.message || 'Could not start the reel.');
    } finally {
      setReelSubmitting(false);
    }
  };

  const startAnotherReel = () => {
    setReelJob(null);
    setReelFile(null);
    setReelError(null);
    if (scripts.length) applyScript(scripts[0].id, scripts);
    setReelForm((form) => ({ ...form, schedule: nextMorningSlot() }));
  };

  const openReelStudio = () => {
    setReelOpen(true);
    setTimeout(() => editorPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  };

  return (
    <div className="mt-5 space-y-4" data-testid="admin-social-page">
      <section className="rounded-2xl border border-skyborder bg-skyfill/40 px-4 py-3.5 text-xs leading-relaxed text-ink" data-testid="social-how-it-works">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="max-w-3xl">
            <p className="font-display text-sm font-bold">Schedule once. The runner posts for you.</p>
            <p className="mt-1 text-muted">
              Times are Pacific ({timezone}). GitHub Actions checks every 15 minutes and posts anything that is due to the Facebook Page and linked Instagram account.
              Missing Meta secrets leave posts scheduled. Hashtags and the app link are added at post time.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" data-testid="social-new-post-toggle" onClick={() => { setNewPostOpen((open) => !open); setNewPostError(null); }} className="btn-secondary !min-h-[40px] !px-3.5 !py-2">
              <Plus className={`h-4 w-4 ${newPostOpen ? 'rotate-45' : ''} transition`} /> Image post
            </button>
            <button type="button" data-testid="social-reel-toggle" onClick={() => (reelOpen ? setReelOpen(false) : openReelStudio())} className="btn-primary !min-h-[40px] !px-3.5 !py-2">
              <Video className="h-4 w-4" /> {reelOpen ? 'Hide reel studio' : 'New reel from video'}
            </button>
          </div>
        </div>
      </section>

      {error && (
        <div role="alert" className="rounded-2xl border border-line bg-peakfill px-4 py-3 text-sm font-medium text-peaktext">{error}</div>
      )}

      {newPostOpen && (
        <form onSubmit={handleCreatePost} data-testid="social-new-post-form" className="card p-4 sm:p-5">
          <div className="flex items-start gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-ink text-onink"><ImageIcon className="h-4 w-4" /></span>
            <div>
              <h2 className="font-display text-base font-bold text-ink">Add an image post</h2>
              <p className="mt-0.5 text-xs text-muted">Pick one of the Alpental and West graphic templates, edit the caption, and choose when it goes out.</p>
            </div>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="text-xs font-bold text-ink">
              Template
              <select data-testid="social-new-post-template" value={newPostForm.templateId} onChange={(event) => selectTemplate(event.target.value)} className="field mt-1" required>
                <option value="">Choose a template…</option>
                {templates.map((template) => <option key={template.id} value={template.id}>{template.headline || template.id}</option>)}
              </select>
            </label>
            <label className="text-xs font-bold text-ink">
              Schedule (Pacific)
              <input data-testid="social-new-post-schedule" type="datetime-local" value={newPostForm.schedule} onChange={(event) => setNewPostForm((form) => ({ ...form, schedule: event.target.value }))} className="field mt-1" />
              <span className="mt-1 block text-[10px] font-medium text-muted">Leave empty to save as a draft.</span>
            </label>
          </div>
          <label className="mt-3 block text-xs font-bold text-ink">
            Caption
            <textarea data-testid="social-new-post-caption" rows={4} value={newPostForm.caption} onChange={(event) => setNewPostForm((form) => ({ ...form, caption: event.target.value }))} className="field mt-1" maxLength={2000} />
            <span className="mt-1 block text-[10px] font-medium text-muted">{newPostForm.caption.length}/2000 characters</span>
          </label>
          <div className="mt-3 flex flex-wrap items-center gap-4">
            <span className="text-xs font-bold text-ink">Platforms</span>
            <label className="inline-flex items-center gap-1.5 text-xs font-medium text-ink">
              <input type="checkbox" checked={newPostForm.platforms.facebook} onChange={(event) => setNewPostForm((form) => ({ ...form, platforms: { ...form.platforms, facebook: event.target.checked } }))} /> Facebook
            </label>
            <label className="inline-flex items-center gap-1.5 text-xs font-medium text-ink">
              <input type="checkbox" checked={newPostForm.platforms.instagram} onChange={(event) => setNewPostForm((form) => ({ ...form, platforms: { ...form.platforms, instagram: event.target.checked } }))} /> Instagram
            </label>
            <label className="inline-flex items-center gap-1.5 text-xs font-medium text-ink">
              <input type="checkbox" checked={newPostForm.addLive} onChange={(event) => setNewPostForm((form) => ({ ...form, addLive: event.target.checked }))} /> Add live conditions line
            </label>
          </div>
          {newPostError && <p role="alert" className="mt-3 rounded-xl border border-line bg-peakfill px-3 py-2 text-xs font-semibold text-peaktext">{newPostError}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="submit" data-testid="social-new-post-submit" disabled={savingNewPost} className="btn-primary !min-h-[40px] !px-4 !py-2">
              {savingNewPost ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
              {savingNewPost ? 'Adding…' : 'Add to schedule'}
            </button>
            <button type="button" onClick={() => setNewPostOpen(false)} className="btn-secondary !min-h-[40px] !px-3.5 !py-2">Cancel</button>
          </div>
        </form>
      )}

      {reelOpen && (
        <div ref={editorPanelRef} className="card p-4 sm:p-5" data-testid="social-reel-studio">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-ink text-onink"><Film className="h-4 w-4" /></span>
              <div>
                <h2 className="font-display text-base font-bold text-ink">Reel studio</h2>
                <p className="mt-0.5 max-w-3xl text-xs leading-relaxed text-muted">
                  Follow a script on camera, upload the clip, and the editor does the rest: cuts long pauses, frames it 9:16, adds the hook, captions each line, and schedules it. Clips must be 3 to 90 seconds after pause cuts.
                </p>
              </div>
            </div>
            <button type="button" onClick={() => setReelOpen(false)} className="rounded-full border border-line bg-surface p-2 text-muted hover:text-ink" aria-label="Close reel studio"><X className="h-4 w-4" /></button>
          </div>

          {reelJob ? (
            <div className="mt-4 rounded-2xl border border-line bg-canvas/50 p-4" data-testid="social-reel-job">
              {reelJob.phase === 'uploading' && (
                <div className="flex items-center gap-3">
                  <Loader2 className="h-5 w-5 animate-spin text-ink" />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-bold text-ink">Uploading {reelJob.filename}</div>
                    <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-line">
                      <div className="h-full rounded-full bg-ink transition-all" style={{ width: `${Math.max(4, reelJob.progress)}%` }} />
                    </div>
                    <div className="mt-1 text-[11px] font-medium text-muted">{reelJob.progress}% · {formatBytes(reelJob.fileSize)}</div>
                  </div>
                </div>
              )}
              {reelJob.phase === 'editing' && (
                <div className="flex items-center gap-3">
                  <Loader2 className="h-5 w-5 animate-spin text-ink" />
                  <div>
                    <div className="text-sm font-bold text-ink">Editing your reel…</div>
                    <div className="mt-0.5 text-xs text-muted">{reelJob.reel?.progress || 'Starting the editor'} · This usually takes one to three minutes. You can leave this page; the post will stay on schedule.</div>
                  </div>
                </div>
              )}
              {reelJob.phase === 'error' && (
                <div role="alert" className="text-sm text-peaktext">
                  <div className="flex items-center gap-2 font-bold"><AlertTriangle className="h-4 w-4" /> The reel could not be finished</div>
                  <p className="mt-1 text-xs font-medium">{reelJob.error}</p>
                  <p className="mt-2 text-xs text-muted">Fix the clip or script and start a new reel. Delete the failed post in the list below when you are done.</p>
                  <button type="button" onClick={startAnotherReel} className="btn-secondary mt-3 !min-h-[36px] !px-3 !py-1.5 !text-xs">Start another reel</button>
                </div>
              )}
              {reelJob.phase === 'ready' && reelJob.reel?.video_url && (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-[160px_1fr]">
                  <video data-testid="social-reel-preview" src={reelJob.reel.video_url} poster={reelJob.reel.cover_url || undefined} controls playsInline className="aspect-[9/16] w-full max-w-[160px] rounded-xl border border-line bg-black" />
                  <div className="min-w-0">
                    <div className="inline-flex items-center gap-1.5 rounded-full bg-walkon px-2.5 py-1 text-[11px] font-bold text-walkontext"><Check className="h-3.5 w-3.5" /> Reel ready</div>
                    <p className="mt-2 text-sm font-bold text-ink">{reelJob.reel.script?.title || 'Reel'}</p>
                    <p className="mt-1 text-xs text-muted">
                      {Number(reelJob.reel.output_seconds || 0).toFixed(1)}s · 1080×1920 · {formatBytes(reelJob.reel.video_bytes)}
                      {reelJob.reel.source_seconds ? ` · cut from ${Number(reelJob.reel.source_seconds).toFixed(1)}s` : ''}
                    </p>
                    <p className="mt-2 text-xs text-muted">It is in the schedule below. You can still edit the caption, time, or platforms there.</p>
                    <button type="button" onClick={startAnotherReel} className="btn-secondary mt-3 !min-h-[36px] !px-3 !py-1.5 !text-xs">Start another reel</button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <form onSubmit={handleReelSubmit} data-testid="social-reel-form" className="mt-4 space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="text-xs font-bold text-ink">
                  Script template
                  <select data-testid="social-reel-script" value={reelForm.scriptId} onChange={(event) => applyScript(event.target.value)} className="field mt-1">
                    {scripts.map((script) => <option key={script.id} value={script.id}>{script.name || script.id}</option>)}
                  </select>
                </label>
                <label className="text-xs font-bold text-ink">
                  Mountain tag
                  <select data-testid="social-reel-resort" value={reelForm.resortId} onChange={(event) => setReelForm((form) => ({ ...form, resortId: event.target.value }))} className="field mt-1">
                    <option value="both">Alpental + West</option>
                    <option value="alpental">Alpental</option>
                    <option value="snoqualmie-west">Snoqualmie West</option>
                  </select>
                </label>
              </div>

              <div className="rounded-2xl border border-line bg-canvas/60 p-3.5" data-testid="social-reel-teleprompter">
                <div className="text-[10px] font-bold uppercase tracking-wide text-muted">Read this on camera</div>
                <div className="mt-2 space-y-1.5 text-sm font-semibold leading-relaxed text-ink">
                  {reelForm.lines.split('\n').map((line) => line.trim()).filter(Boolean).map((line, index) => (
                    <p key={`${index}-${line}`}>{line}</p>
                  ))}
                  {reelForm.cta.trim() && <p className="text-skytext">{reelForm.cta}</p>}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="text-xs font-bold text-ink">
                  Hook title (on screen for the first seconds)
                  <input data-testid="social-reel-title" value={reelForm.title} onChange={(event) => setReelForm((form) => ({ ...form, title: event.target.value }))} className="field mt-1" maxLength={90} required />
                </label>
                <label className="text-xs font-bold text-ink">
                  Script lines <span className="font-medium text-muted">(one spoken line per row)</span>
                  <textarea data-testid="social-reel-lines" rows={5} value={reelForm.lines} onChange={(event) => setReelForm((form) => ({ ...form, lines: event.target.value }))} className="field mt-1" />
                </label>
                <label className="text-xs font-bold text-ink sm:col-span-2">
                  Closing line (CTA)
                  <input data-testid="social-reel-cta" value={reelForm.cta} onChange={(event) => setReelForm((form) => ({ ...form, cta: event.target.value }))} className="field mt-1" maxLength={220} />
                </label>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="text-xs font-bold text-ink">
                  Caption for the post
                  <textarea data-testid="social-reel-caption" rows={4} value={reelForm.caption} onChange={(event) => setReelForm((form) => ({ ...form, caption: event.target.value }))} className="field mt-1" maxLength={2000} required />
                  <span className="mt-1 block text-[10px] font-medium text-muted">{reelForm.caption.length}/2000 characters</span>
                </label>
                <div className="space-y-3">
                  <label className="block text-xs font-bold text-ink">
                    On-screen style
                    <select data-testid="social-reel-style" value={reelForm.style} onChange={(event) => setReelForm((form) => ({ ...form, style: event.target.value }))} className="field mt-1">
                      {styles.map((style) => <option key={style.id} value={style.id}>{style.label}</option>)}
                    </select>
                  </label>
                  <label className="block text-xs font-bold text-ink">
                    Schedule (Pacific)
                    <input data-testid="social-reel-schedule" type="datetime-local" value={reelForm.schedule} onChange={(event) => setReelForm((form) => ({ ...form, schedule: event.target.value }))} className="field mt-1" />
                    <span className="mt-1 block text-[10px] font-medium text-muted">Leave empty to keep it as a draft after editing.</span>
                  </label>
                </div>
                <div className="space-y-3">
                  <div>
                    <div className="text-xs font-bold text-ink">Video file</div>
                    <label className="mt-1 flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border border-dashed border-line bg-surface px-3 py-2 text-xs font-semibold text-ink hover:bg-canvas">
                      <Upload className="h-4 w-4 shrink-0" />
                      <span className="truncate">{reelFile ? reelFile.name : 'Choose video (MP4, MOV, WebM)'}</span>
                      <input data-testid="social-reel-file" type="file" accept="video/mp4,video/quicktime,video/webm,video/x-m4v,video/x-matroska,.mp4,.mov,.m4v,.webm,.mkv" className="sr-only" onChange={(event) => setReelFile(event.target.files?.[0] || null)} />
                    </label>
                    <span className="mt-1 block text-[10px] font-medium text-muted">{reelFile ? formatBytes(reelFile.size) : `Up to ${Math.round(maxUploadBytes / (1024 * 1024))} MB. Record vertical when you can.`}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="inline-flex items-center gap-1.5 text-xs font-medium text-ink">
                      <input type="checkbox" checked={reelForm.platforms.facebook} onChange={(event) => setReelForm((form) => ({ ...form, platforms: { ...form.platforms, facebook: event.target.checked } }))} /> Facebook
                    </label>
                    <label className="inline-flex items-center gap-1.5 text-xs font-medium text-ink">
                      <input type="checkbox" checked={reelForm.platforms.instagram} onChange={(event) => setReelForm((form) => ({ ...form, platforms: { ...form.platforms, instagram: event.target.checked } }))} /> Instagram
                    </label>
                  </div>
                  <label className="inline-flex items-center gap-1.5 text-xs font-medium text-ink">
                    <input type="checkbox" checked={reelForm.addLive} onChange={(event) => setReelForm((form) => ({ ...form, addLive: event.target.checked }))} /> Add live conditions line
                  </label>
                </div>
              </div>

              {reelError && <p role="alert" className="rounded-xl border border-line bg-peakfill px-3 py-2 text-xs font-semibold text-peaktext">{reelError}</p>}
              <div className="flex flex-wrap items-center gap-2">
                <button type="submit" data-testid="social-reel-submit" disabled={reelSubmitting} className="btn-primary !min-h-[42px] !px-4 !py-2">
                  {reelSubmitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                  {reelSubmitting ? 'Uploading…' : 'Upload and edit reel'}
                </button>
                <span className="text-[11px] font-medium text-muted">The editor cuts pauses, adds captions, hook, watermark, and a 9:16 frame, then schedules the reel.</span>
              </div>
            </form>
          )}
        </div>
      )}

      <section className="card p-4 sm:p-5" data-testid="social-upcoming">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-bold text-ink">Upcoming &amp; drafts</h2>
            <p className="mt-0.5 text-xs text-muted">{upcoming.length} post{upcoming.length === 1 ? '' : 's'} not published yet.</p>
          </div>
          <button type="button" onClick={() => load()} className="btn-secondary !min-h-[36px] !px-3 !py-1.5 !text-xs" disabled={loading}>
            {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />} Refresh
          </button>
        </div>

        {loading && !data ? (
          <div className="mt-4 flex items-center gap-2 rounded-xl border border-dashed border-line px-3.5 py-6 text-xs font-medium text-muted"><Loader2 className="h-4 w-4 animate-spin" /> Loading the social schedule…</div>
        ) : upcoming.length === 0 ? (
          <p className="mt-4 rounded-xl border border-dashed border-line bg-canvas/50 px-3.5 py-5 text-xs font-medium text-muted">Nothing is scheduled. Add an image post or start a reel.</p>
        ) : (
          <ul className="mt-4 space-y-3" data-testid="social-post-list">
            {upcoming.map((post) => {
              const isEditing = editingId === post.id;
              const busy = busyId === post.id;
              const publishedSome = hasPublishedResult(post);
              const canEdit = post.status !== 'processing' && post.status !== 'published' && !publishedSome && post.reel?.status !== 'processing';
              const canPublish = post.status !== 'published' && post.reel?.status !== 'processing' && (post.kind !== 'reel' || post.reel?.status === 'ready');
              const canRetry = (post.status === 'failed' || post.status === 'partial') && post.reel?.status !== 'failed' && post.reel?.status !== 'processing';
              return (
                <li key={post.id} data-testid={`social-post-${post.id}`} className="rounded-2xl border border-line bg-canvas/40 p-3.5">
                  <div className="flex flex-wrap items-start gap-3">
                    <PostThumb post={post} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusPill status={post.status} />
                        <span className="rounded-full bg-surface px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-muted ring-1 ring-line">{post.kind === 'reel' ? 'Reel' : 'Image'}</span>
                        <span className="text-[11px] font-bold text-muted">{RESORT_LABELS[post.resort_id] || post.resort_id}</span>
                      </div>
                      <h3 className="mt-1.5 font-display text-sm font-bold text-ink sm:text-base">{post.title || (post.kind === 'reel' ? 'Reel' : 'Image post')}</h3>
                      <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-semibold text-ink">
                        <Clock className="h-3.5 w-3.5 text-muted" />
                        {post.scheduled_at ? formatPacific(post.scheduled_at) : 'Draft — no time set'}
                        <span className="text-muted">·</span>
                        <span>{[post.platforms?.facebook ? 'Facebook' : null, post.platforms?.instagram ? 'Instagram' : null].filter(Boolean).join(' + ')}</span>
                        {post.kind === 'reel' && post.reel?.status === 'ready' && (
                          <>
                            <span className="text-muted">·</span>
                            <span>{Number(post.reel.output_seconds || 0).toFixed(1)}s reel</span>
                          </>
                        )}
                      </p>
                      <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted">{post.caption}</p>
                      {post.status === 'processing' && (
                        <p className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] font-semibold text-modtext"><Loader2 className="h-3.5 w-3.5 animate-spin" /> {post.reel?.progress || 'Waiting for the editor'}</p>
                      )}
                      {post.last_error && post.status !== 'published' && (
                        <p role="alert" className="mt-2 rounded-xl border border-line bg-peakfill px-2.5 py-2 text-[11px] font-semibold text-peaktext">{post.last_error}</p>
                      )}
                      {(post.results?.facebook || post.results?.instagram) && (
                        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
                          <PlatformResultLine platform="facebook" result={post.results.facebook} />
                          <PlatformResultLine platform="instagram" result={post.results.instagram} />
                        </div>
                      )}
                      <div className="mt-3 flex flex-wrap items-center gap-1.5">
                        {canEdit && !isEditing && (
                          <button type="button" data-testid={`social-edit-${post.id}`} onClick={() => startEdit(post)} className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-ink transition hover:bg-canvas">
                            <Pencil className="h-3.5 w-3.5" /> Edit
                          </button>
                        )}
                        {canPublish && !isEditing && (
                          <button type="button" data-testid={`social-publish-now-${post.id}`} onClick={() => handlePublishNow(post)} disabled={busy} className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-ink transition hover:bg-canvas disabled:opacity-50">
                            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />} Publish now
                          </button>
                        )}
                        {canRetry && (
                          <button type="button" data-testid={`social-retry-${post.id}`} onClick={() => handleRetry(post)} disabled={busy} className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-ink transition hover:bg-canvas disabled:opacity-50">
                            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />} Retry
                          </button>
                        )}
                        {post.kind === 'reel' && post.reel?.video_url && (
                          <a href={post.reel.video_url} target="_blank" rel="noopener noreferrer" data-testid={`social-preview-${post.id}`} className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-ink transition hover:bg-canvas">
                            <Play className="h-3.5 w-3.5" /> Preview
                          </a>
                        )}
                        {post.reel?.status === 'failed' && (
                          <button type="button" onClick={openReelStudio} className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-ink transition hover:bg-canvas">
                            <Video className="h-3.5 w-3.5" /> New reel
                          </button>
                        )}
                        {!publishedSome && (
                          <button type="button" data-testid={`social-delete-${post.id}`} onClick={() => handleDelete(post)} disabled={busy} className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-peaktext transition hover:bg-peakfill disabled:opacity-50">
                            <Trash2 className="h-3.5 w-3.5" /> Delete
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {isEditing && (
                    <form onSubmit={(event) => handleSaveEdit(event, post)} data-testid={`social-edit-form-${post.id}`} className="mt-3 rounded-2xl border border-line bg-surface p-3.5">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_240px]">
                        <label className="text-xs font-bold text-ink">
                          Caption
                          <textarea data-testid="social-edit-caption" rows={4} value={editForm.caption} onChange={(event) => setEditForm((form) => ({ ...form, caption: event.target.value }))} className="field mt-1" maxLength={2000} />
                          <span className="mt-1 block text-[10px] font-medium text-muted">{editForm.caption.length}/2000 characters</span>
                        </label>
                        <div className="space-y-3">
                          <label className="block text-xs font-bold text-ink">
                            Schedule (Pacific)
                            <input data-testid="social-edit-schedule" type="datetime-local" value={editForm.schedule} onChange={(event) => setEditForm((form) => ({ ...form, schedule: event.target.value }))} className="field mt-1" />
                            <span className="mt-1 block text-[10px] font-medium text-muted">Clear the time to save as a draft.</span>
                          </label>
                          <div className="flex flex-wrap items-center gap-3">
                            <span className="text-xs font-bold text-ink">Platforms</span>
                            <label className="inline-flex items-center gap-1.5 text-xs font-medium text-ink">
                              <input type="checkbox" checked={editForm.platforms.facebook} onChange={(event) => setEditForm((form) => ({ ...form, platforms: { ...form.platforms, facebook: event.target.checked } }))} /> Facebook
                            </label>
                            <label className="inline-flex items-center gap-1.5 text-xs font-medium text-ink">
                              <input type="checkbox" checked={editForm.platforms.instagram} onChange={(event) => setEditForm((form) => ({ ...form, platforms: { ...form.platforms, instagram: event.target.checked } }))} /> Instagram
                            </label>
                          </div>
                          {post.kind !== 'reel' && (
                            <label className="inline-flex items-center gap-1.5 text-xs font-medium text-ink">
                              <input type="checkbox" checked={editForm.addLive} onChange={(event) => setEditForm((form) => ({ ...form, addLive: event.target.checked }))} /> Add live conditions line
                            </label>
                          )}
                        </div>
                      </div>
                      {editError && <p role="alert" className="mt-2 rounded-xl border border-line bg-peakfill px-3 py-2 text-xs font-semibold text-peaktext">{editError}</p>}
                      <div className="mt-3 flex flex-wrap gap-2">
                        <button type="submit" data-testid="social-edit-save" disabled={savingEdit} className="btn-primary !min-h-[36px] !px-3.5 !py-1.5 !text-xs">
                          {savingEdit ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} Save changes
                        </button>
                        <button type="button" onClick={() => { setEditingId(null); setEditError(null); }} className="btn-secondary !min-h-[36px] !px-3.5 !py-1.5 !text-xs">Cancel</button>
                      </div>
                    </form>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="card p-4 sm:p-5" data-testid="social-published">
        <div>
          <h2 className="font-display text-base font-bold text-ink">Published</h2>
          <p className="mt-0.5 text-xs text-muted">{published.length} post{published.length === 1 ? '' : 's'} published from this schedule.</p>
        </div>
        {published.length === 0 ? (
          <p className="mt-4 rounded-xl border border-dashed border-line bg-canvas/50 px-3.5 py-5 text-xs font-medium text-muted">Nothing published yet. Finished posts show their Facebook and Instagram links here.</p>
        ) : (
          <ul className="mt-4 space-y-3">
            {published.map((post) => (
              <li key={post.id} data-testid={`social-published-${post.id}`} className="flex flex-wrap items-start gap-3 rounded-2xl border border-line bg-canvas/40 p-3.5">
                <PostThumb post={post} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusPill status="published" />
                    <span className="text-[11px] font-bold text-muted">{post.kind === 'reel' ? 'Reel' : 'Image'}</span>
                    <span className="text-[11px] font-semibold text-muted">{formatPacific(post.published_at || post.updated_at)}</span>
                  </div>
                  <h3 className="mt-1 font-display text-sm font-bold text-ink">{post.title || 'Post'}</h3>
                  <p className="mt-1 line-clamp-2 text-xs text-muted">{post.caption}</p>
                  <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
                    <PlatformResultLine platform="facebook" result={post.results?.facebook} />
                    <PlatformResultLine platform="instagram" result={post.results?.instagram} />
                  </div>
                  {post.last_error && <p className="mt-1 text-[11px] font-medium text-peaktext">{post.last_error}</p>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
