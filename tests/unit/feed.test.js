import { describe, expect, it } from 'vitest';
import { assertFeedUrlAllowed, fetchAndParseStatusFeed, isPrivateAddress, validateFeedUrl } from '../../backend/server/lib/feed.js';

describe('status feed URL safety', () => {
  it('detects private, loopback, link-local, and mapped addresses', () => {
    for (const address of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.9', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', '::ffff:127.0.0.1', 'fd00::1', 'fe80::1']) {
      expect(isPrivateAddress(address)).toBe(true);
    }
    for (const address of ['8.8.8.8', '93.184.216.34', '1.1.1.1', '2001:4860:4860::8888']) {
      expect(isPrivateAddress(address)).toBe(false);
    }
  });

  it('blocks private hosts, credentials, and non-http protocols in production mode', () => {
    expect(() => validateFeedUrl('http://127.0.0.1/feed', { allowLocalhost: false })).toThrow(/private|loopback/);
    expect(() => validateFeedUrl('http://169.254.169.254/latest/meta-data', { allowLocalhost: false })).toThrow(/private|loopback/);
    expect(() => validateFeedUrl('http://[::ffff:127.0.0.1]/feed', { allowLocalhost: false })).toThrow(/private|loopback/);
    expect(() => validateFeedUrl('http://localhost/feed', { allowLocalhost: false })).toThrow(/private|loopback/);
    expect(() => validateFeedUrl('http://service.internal/feed', { allowLocalhost: false })).toThrow(/private|loopback/);
    expect(() => validateFeedUrl('https://user:pass@example.com/feed', { allowLocalhost: false })).toThrow(/credentials/);
    expect(() => validateFeedUrl('file:///etc/passwd', { allowLocalhost: false })).toThrow(/http or https/);
    expect(validateFeedUrl('https://example.com/feed', { allowLocalhost: false }).hostname).toBe('example.com');
  });

  it('rejects hostnames that resolve to private addresses', async () => {
    await expect(assertFeedUrlAllowed('https://localtest.me/feed', {
      allowLocalhost: false,
      lookup: async () => [{ address: '127.0.0.1', family: 4 }],
    })).rejects.toThrow(/private|loopback/);
    const ok = await assertFeedUrlAllowed('https://feeds.example/status', {
      allowLocalhost: false,
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
    });
    expect(ok.hostname).toBe('feeds.example');
  });

  it('blocks redirects to private hosts before making the redirected request', async () => {
    let calls = 0;
    const fetchImpl = async () => {
      calls += 1;
      return new Response(null, { status: 302, headers: { Location: 'http://127.0.0.1/secret' } });
    };
    const result = await fetchAndParseStatusFeed(
      { status_feed_url: 'https://feeds.example/status', status_feed_type: 'json_endpoint', status_feed_mapping: {} },
      [],
      { allowLocalhost: false, lookup: async () => [{ address: '93.184.216.34', family: 4 }], fetchImpl }
    );
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/redirect blocked|private|loopback/i);
    expect(calls).toBe(1);
  });
});
