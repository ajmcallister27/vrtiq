// Contact message validation, storage, rate limiting, and optional email forwarding.

import { run } from './db.js';
import { nowIso, uuid } from './util.js';

export const DEFAULT_CONTACT_EMAIL_TO = 'ajmcallister27@gmail.com';
export const DEFAULT_CONTACT_EMAIL_FROM = 'vrtIQ Contact <onboarding@resend.dev>';
export const RESEND_EMAILS_URL = 'https://api.resend.com/emails';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_NAME_LENGTH = 100;
const MAX_EMAIL_LENGTH = 254;
const MAX_MESSAGE_LENGTH = 4000;
const RATE_LIMIT_MAX = 5;
const RATE_LIMIT_WINDOW_MS = 10 * 60_000;

function contactError(statusCode, message) {
  return Object.assign(new Error(message), { statusCode });
}

function truncateError(value) {
  const text = String(value || 'Email delivery failed.').replace(/\s+/g, ' ').trim();
  return text.length > 300 ? `${text.slice(0, 297)}...` : text;
}

export function normalizeContactInput(body) {
  const input = body && typeof body === 'object' ? body : {};
  const name = String(input.name ?? '').replace(/\s+/g, ' ').trim();
  const email = String(input.email ?? '').trim();
  const message = String(input.message ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim();
  if (!name) throw contactError(400, 'Please enter your name.');
  if (name.length > MAX_NAME_LENGTH) throw contactError(400, `Name must be ${MAX_NAME_LENGTH} characters or fewer.`);
  if (!email) throw contactError(400, 'Please enter your email address.');
  if (email.length > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.test(email)) {
    throw contactError(400, 'Please enter a valid email address.');
  }
  if (!message) throw contactError(400, 'Please enter a message.');
  if (message.length > MAX_MESSAGE_LENGTH) {
    throw contactError(400, `Message must be ${MAX_MESSAGE_LENGTH.toLocaleString('en-US')} characters or fewer.`);
  }
  return { name, email, message };
}

export function createContactRateLimiter({ max = RATE_LIMIT_MAX, windowMs = RATE_LIMIT_WINDOW_MS, now = () => Date.now() } = {}) {
  const hits = new Map();
  return {
    check(key) {
      const current = now();
      const cutoff = current - windowMs;
      const recent = (hits.get(key) || []).filter((time) => time > cutoff);
      if (recent.length >= max) {
        hits.set(key, recent);
        return {
          allowed: false,
          retryAfterSeconds: Math.max(1, Math.ceil((recent[0] + windowMs - current) / 1000)),
        };
      }
      recent.push(current);
      hits.set(key, recent);
      if (hits.size > 2000) {
        for (const [entryKey, times] of hits) {
          if (!times.some((time) => time > cutoff)) hits.delete(entryKey);
        }
      }
      return { allowed: true, retryAfterSeconds: 0 };
    },
  };
}

export function buildContactEmail(message) {
  const subject = `New vrtIQ contact message from ${message.name}`;
  const text = [
    'New message from the vrtIQ contact form.',
    '',
    `Name: ${message.name}`,
    `Email: ${message.email}`,
    `Sent: ${message.created_at}`,
    '',
    'Message:',
    message.message,
    '',
    `Reply to this email to answer ${message.name}.`,
  ].join('\n');
  return { subject, text };
}

async function sendContactEmail({ message, apiKey, emailTo, emailFrom, fetchImpl }) {
  if (!apiKey) return { status: 'not_configured', error: null };
  const { subject, text } = buildContactEmail(message);
  const payload = {
    from: emailFrom,
    to: [emailTo],
    reply_to: message.email,
    subject,
    text,
  };
  const fetchFn = fetchImpl || fetch;
  let response;
  try {
    response = await fetchFn(RESEND_EMAILS_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
  } catch (error) {
    return { status: 'failed', error: truncateError(error?.message || 'Could not reach the email service.') };
  }
  if (!response || !response.ok) {
    let detail = '';
    try {
      const raw = response && typeof response.text === 'function' ? await response.text() : '';
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          detail = parsed?.message || parsed?.error || raw;
        } catch {
          detail = raw;
        }
      }
    } catch {
      detail = '';
    }
    const status = response?.status ? `Email service returned ${response.status}${detail ? `: ${detail}` : ''}.` : 'Email service failed.';
    return { status: 'failed', error: truncateError(status) };
  }
  return { status: 'sent', error: null };
}

export function createContactService({
  apiKey = '',
  emailTo = DEFAULT_CONTACT_EMAIL_TO,
  emailFrom = DEFAULT_CONTACT_EMAIL_FROM,
  fetchImpl = null,
  rateLimit = {},
} = {}) {
  const key = String(apiKey || '').trim();
  const toEmail = String(emailTo || DEFAULT_CONTACT_EMAIL_TO).trim() || DEFAULT_CONTACT_EMAIL_TO;
  const fromEmail = String(emailFrom || DEFAULT_CONTACT_EMAIL_FROM).trim() || DEFAULT_CONTACT_EMAIL_FROM;
  const limiter = createContactRateLimiter(rateLimit);

  return {
    emailTo: toEmail,
    isEmailConfigured: () => Boolean(key),
    async submit(db, rawBody, { clientIp = 'unknown', now = new Date() } = {}) {
      // A filled hidden field means a bot. Pretend success and store nothing.
      const input = rawBody && typeof rawBody === 'object' ? rawBody : {};
      const honeypot = String(input.website ?? input.company ?? '').trim();
      if (honeypot) return { id: null, skipped: true, email_status: 'skipped' };

      const message = normalizeContactInput(input);
      const check = limiter.check(String(clientIp || 'unknown'));
      if (!check.allowed) {
        const error = contactError(429, 'Too many messages. Please wait a few minutes and try again.');
        error.retryAfterSeconds = check.retryAfterSeconds;
        throw error;
      }

      const id = uuid();
      const createdAt = nowIso(now || new Date());
      await run(
        db,
        `INSERT INTO contact_messages (id, name, email, message, created_at, is_read, read_at, email_status, email_error, email_sent_at)
         VALUES (?, ?, ?, ?, ?, 0, NULL, 'pending', NULL, NULL)`,
        id,
        message.name,
        message.email,
        message.message,
        createdAt
      );

      const delivery = await sendContactEmail({
        message: { id, ...message, created_at: createdAt },
        apiKey: key,
        emailTo: toEmail,
        emailFrom: fromEmail,
        fetchImpl,
      });

      await run(
        db,
        'UPDATE contact_messages SET email_status = ?, email_error = ?, email_sent_at = ? WHERE id = ?',
        delivery.status,
        delivery.error,
        delivery.status === 'sent' ? nowIso() : null,
        id
      );

      return { id, skipped: false, email_status: delivery.status };
    },
  };
}

export function serializeContactMessage(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    message: row.message,
    created_at: row.created_at,
    is_read: Boolean(row.is_read),
    read_at: row.read_at || null,
    email_status: row.email_status || 'pending',
    email_error: row.email_error || null,
    email_sent_at: row.email_sent_at || null,
  };
}
