// In-app contact form with validation, sending, and status messages.

import React, { useState } from 'react';
import { CheckCircle2, Loader2, Send } from 'lucide-react';
import { api } from '@/api/client';

const EMPTY = { name: '', email: '', message: '', website: '' };

export default function ContactForm() {
  const [form, setForm] = useState(EMPTY);
  const [status, setStatus] = useState({ kind: 'idle', message: '' });
  const [sending, setSending] = useState(false);

  const update = (field) => (event) => setForm((previous) => ({ ...previous, [field]: event.target.value }));

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (sending) return;
    setSending(true);
    setStatus({ kind: 'idle', message: '' });
    try {
      const result = await api.contact({
        name: form.name.trim(),
        email: form.email.trim(),
        message: form.message.trim(),
        website: form.website.trim(),
      });
      setForm(EMPTY);
      setStatus({ kind: 'success', message: result?.message || 'Thanks. Your message was sent to the vrtIQ team.' });
    } catch (error) {
      setStatus({ kind: 'error', message: error?.message || 'Could not send your message. Please try again.' });
    } finally {
      setSending(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} data-testid="app-contact-form" className="card p-5 sm:p-6" noValidate={false}>
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-skyfill text-skytext">
          <Send className="h-4 w-4" />
        </span>
        <div>
          <h1 className="font-display text-2xl font-bold text-ink">Contact us</h1>
          <p className="mt-1 text-sm text-muted">
            Have a question, a bug to report, or a mountain to suggest? Send the vrtIQ team a message.
          </p>
        </div>
      </div>
      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block text-xs font-bold text-ink">
          Name
          <input
            type="text"
            name="name"
            required
            maxLength={100}
            autoComplete="name"
            data-testid="contact-name"
            value={form.name}
            onChange={update('name')}
            placeholder="Your name"
            className="field mt-1.5"
          />
        </label>
        <label className="block text-xs font-bold text-ink">
          Email
          <input
            type="email"
            name="email"
            required
            maxLength={254}
            autoComplete="email"
            data-testid="contact-email"
            value={form.email}
            onChange={update('email')}
            placeholder="you@example.com"
            className="field mt-1.5"
          />
        </label>
      </div>
      <label className="mt-3 block text-xs font-bold text-ink">
        Message
        <textarea
          name="message"
          required
          rows={4}
          maxLength={4000}
          data-testid="contact-message"
          value={form.message}
          onChange={update('message')}
          placeholder="What would you like to tell us?"
          className="field mt-1.5 h-auto py-2.5"
        />
      </label>
      <div className="hidden" aria-hidden="true">
        <label>
          Website
          <input type="text" name="website" tabIndex={-1} autoComplete="off" value={form.website} onChange={update('website')} />
        </label>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button type="submit" data-testid="contact-submit" disabled={sending} className="btn-primary">
          {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          {sending ? 'Sending…' : 'Send message'}
        </button>
        <span className="text-xs text-muted">We use your name and email only to reply to this message.</span>
      </div>
      {status.kind !== 'idle' && (
        <p
          data-testid="contact-status"
          role="status"
          aria-live="polite"
          className={`mt-3 flex items-start gap-2 rounded-xl border px-3 py-2.5 text-sm font-semibold ${
            status.kind === 'success' ? 'border-line bg-walkon text-walkontext' : 'border-line bg-peakfill text-peaktext'
          }`}
        >
          {status.kind === 'success' && <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />}
          {status.message}
        </p>
      )}
    </form>
  );
}
