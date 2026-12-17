import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { all, get } from '../../backend/server/lib/db.js';
import { SEED_ACCOUNTS } from '../../backend/server/seed.js';
import { auth, createFixture, loginAs } from './helpers.js';

function makeContactFetch({ status = 0, message = 'Email provider is down.' } = {}) {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({
      url: String(url),
      headers: options.headers || {},
      body: options.body ? JSON.parse(options.body) : null,
    });
    if (status) {
      return {
        ok: false,
        status,
        text: async () => JSON.stringify({ message }),
        json: async () => ({ message }),
      };
    }
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ id: 'email_test_123' }),
      json: async () => ({ id: 'email_test_123' }),
    };
  };
  fetchImpl.calls = calls;
  return fetchImpl;
}

describe('contact form messages', () => {
  it('saves a message for the super admin and forwards it to the personal email', async () => {
    const contactFetch = makeContactFetch();
    const fixture = await createFixture({ resendApiKey: 're_test_secret_key', contactFetch });
    try {
      const sent = await request(fixture.app)
        .post('/api/v1/contact')
        .send({
          name: 'Mia Rider',
          email: 'mia@example.com',
          message: 'Love the app.\nPlease add Crystal Mountain.',
        });
      expect(sent.status).toBe(201);
      expect(sent.body).toEqual({ ok: true, message: 'Thanks. Your message was sent to the vrtIQ team.' });
      expect(JSON.stringify(sent.body)).not.toContain('re_test_secret_key');

      // Email forwarding uses the server-only key and the personal inbox.
      expect(contactFetch.calls).toHaveLength(1);
      const emailCall = contactFetch.calls[0];
      expect(emailCall.url).toBe('https://api.resend.com/emails');
      expect(emailCall.headers.Authorization).toBe('Bearer re_test_secret_key');
      expect(emailCall.headers['Content-Type']).toBe('application/json');
      expect(emailCall.body.to).toEqual(['ajmcallister27@gmail.com']);
      expect(emailCall.body.reply_to).toBe('mia@example.com');
      expect(emailCall.body.from).toContain('vrtIQ');
      expect(emailCall.body.subject).toContain('Mia Rider');
      expect(emailCall.body.text).toContain('Please add Crystal Mountain.');
      expect(emailCall.body.text).toContain('mia@example.com');

      const row = await get(fixture.db, 'SELECT * FROM contact_messages');
      expect(row).toMatchObject({
        name: 'Mia Rider',
        email: 'mia@example.com',
        message: 'Love the app.\nPlease add Crystal Mountain.',
        is_read: 0,
        email_status: 'sent',
      });
      expect(row.email_sent_at).toBeTruthy();

      const superToken = await loginAs(fixture.app, SEED_ACCOUNTS.superAdmin);
      const operatorToken = await loginAs(fixture.app, SEED_ACCOUNTS.alpentalOperator);

      expect((await request(fixture.app).get('/api/v1/admin/contact-messages')).status).toBe(401);
      expect((await request(fixture.app).get('/api/v1/admin/contact-messages').set(auth(operatorToken))).status).toBe(403);
      expect((await request(fixture.app).post(`/api/v1/admin/contact-messages/${row.id}/read`).set(auth(operatorToken)).send({})).status).toBe(403);

      const listed = await request(fixture.app).get('/api/v1/admin/contact-messages').set(auth(superToken));
      expect(listed.status).toBe(200);
      expect(listed.body.unread_count).toBe(1);
      expect(listed.body.total).toBe(1);
      expect(listed.body.forwarding).toEqual({ configured: true, to: 'ajmcallister27@gmail.com' });
      expect(listed.body.messages).toHaveLength(1);
      expect(listed.body.messages[0]).toMatchObject({
        id: row.id,
        name: 'Mia Rider',
        email: 'mia@example.com',
        message: 'Love the app.\nPlease add Crystal Mountain.',
        is_read: false,
        email_status: 'sent',
      });
      expect(JSON.stringify(listed.body)).not.toContain('re_test_secret_key');

      const markedRead = await request(fixture.app)
        .post(`/api/v1/admin/contact-messages/${row.id}/read`)
        .set(auth(superToken))
        .send({ read: true });
      expect(markedRead.status).toBe(200);
      expect(markedRead.body.message.is_read).toBe(true);
      expect(markedRead.body.message.read_at).toBeTruthy();
      expect(markedRead.body.unread_count).toBe(0);

      const markedUnread = await request(fixture.app)
        .post(`/api/v1/admin/contact-messages/${row.id}/read`)
        .set(auth(superToken))
        .send({ read: false });
      expect(markedUnread.status).toBe(200);
      expect(markedUnread.body.message.is_read).toBe(false);
      expect(markedUnread.body.message.read_at).toBeNull();
      expect(markedUnread.body.unread_count).toBe(1);
      expect((await request(fixture.app).post('/api/v1/admin/contact-messages/missing/read').set(auth(superToken)).send({})).status).toBe(404);
    } finally {
      await fixture.close();
    }
  });

  it('keeps the message when email forwarding fails or is not set up', async () => {
    const failingFetch = makeContactFetch({ status: 500, message: 'Resend is busy.' });
    const failedFixture = await createFixture({ resendApiKey: 're_test_key', contactFetch: failingFetch });
    try {
      const sent = await request(failedFixture.app)
        .post('/api/v1/contact')
        .send({ name: 'Sam', email: 'sam@example.com', message: 'The board did not load.' });
      expect(sent.status).toBe(201);
      const row = await get(failedFixture.db, 'SELECT * FROM contact_messages');
      expect(row.email_status).toBe('failed');
      expect(row.email_error).toContain('500');
      expect(row.email_error).toContain('Resend is busy.');
      expect(row.email_sent_at).toBeNull();

      const token = await loginAs(failedFixture.app, SEED_ACCOUNTS.superAdmin);
      const listed = await request(failedFixture.app).get('/api/v1/admin/contact-messages').set(auth(token));
      expect(listed.status).toBe(200);
      expect(listed.body.messages[0].email_status).toBe('failed');
      expect(listed.body.messages[0].email_error).toContain('Resend is busy.');
    } finally {
      await failedFixture.close();
    }

    const noKeyFetch = makeContactFetch();
    const noKeyFixture = await createFixture({ resendApiKey: '', contactFetch: noKeyFetch });
    try {
      const sent = await request(noKeyFixture.app)
        .post('/api/v1/contact')
        .send({ name: 'Jo', email: 'jo@example.com', message: 'Question about the Glance view.' });
      expect(sent.status).toBe(201);
      expect(noKeyFetch.calls).toHaveLength(0);
      const row = await get(noKeyFixture.db, 'SELECT * FROM contact_messages');
      expect(row.email_status).toBe('not_configured');
      expect(row.email_error).toBeNull();
      expect(row.email_sent_at).toBeNull();

      const token = await loginAs(noKeyFixture.app, SEED_ACCOUNTS.superAdmin);
      const listed = await request(noKeyFixture.app).get('/api/v1/admin/contact-messages').set(auth(token));
      expect(listed.body.forwarding).toEqual({ configured: false, to: 'ajmcallister27@gmail.com' });
      expect(listed.body.messages).toHaveLength(1);
    } finally {
      await noKeyFixture.close();
    }
  });

  it('validates fields and hides honeypot submissions', async () => {
    const contactFetch = makeContactFetch();
    const fixture = await createFixture({ resendApiKey: 're_test_key', contactFetch });
    try {
      const missingName = await request(fixture.app).post('/api/v1/contact').send({ email: 'a@example.com', message: 'Hi' });
      expect(missingName.status).toBe(400);
      expect(missingName.body.error).toMatch(/name/i);

      const badEmail = await request(fixture.app).post('/api/v1/contact').send({ name: 'A', email: 'not-an-email', message: 'Hi' });
      expect(badEmail.status).toBe(400);
      expect(badEmail.body.error).toMatch(/email/i);

      const missingMessage = await request(fixture.app).post('/api/v1/contact').send({ name: 'A', email: 'a@example.com', message: '   ' });
      expect(missingMessage.status).toBe(400);
      expect(missingMessage.body.error).toMatch(/message/i);

      const tooLong = await request(fixture.app).post('/api/v1/contact').send({ name: 'A', email: 'a@example.com', message: 'x'.repeat(4001) });
      expect(tooLong.status).toBe(400);
      expect(tooLong.body.error).toMatch(/4,000/);

      const honeypot = await request(fixture.app)
        .post('/api/v1/contact')
        .send({ name: 'Bot', email: 'bot@example.com', message: 'Buy things', website: 'https://spam.example' });
      expect(honeypot.status).toBe(201);
      expect(await all(fixture.db, 'SELECT * FROM contact_messages')).toEqual([]);
      expect(contactFetch.calls).toHaveLength(0);
    } finally {
      await fixture.close();
    }
  });

  it('rate limits repeated contact form messages from the same address', async () => {
    const contactFetch = makeContactFetch();
    const fixture = await createFixture({ resendApiKey: 're_test_key', contactFetch });
    try {
      for (let index = 0; index < 5; index += 1) {
        const response = await request(fixture.app)
          .post('/api/v1/contact')
          .send({ name: 'Repeat Rider', email: 'rider@example.com', message: `Test message ${index + 1}` });
        expect(response.status).toBe(201);
      }
      const blocked = await request(fixture.app)
        .post('/api/v1/contact')
        .send({ name: 'Repeat Rider', email: 'rider@example.com', message: 'Test message 6' });
      expect(blocked.status).toBe(429);
      expect(blocked.body.error).toMatch(/Too many messages/i);
      expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
      expect(await all(fixture.db, 'SELECT * FROM contact_messages')).toHaveLength(5);
      expect(contactFetch.calls).toHaveLength(5);
    } finally {
      await fixture.close();
    }
  });
});
