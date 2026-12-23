import { describe, expect, mock, test } from 'bun:test';

type MockCookie = {
  name: string;
  value: string;
  domain: string;
  path: string;
  secure?: boolean;
};

let mockCookies: MockCookie[] = [];

mock.module('./runtime', () => ({
  assertRuntimeCapability() {},
  native: {
    getCookies: async () => mockCookies,
    setCookie() {},
    removeCookie() {},
    clearStorageData() {},
    getUserAgent: async () => 'bunlet-test',
  },
}));

const {
  Session,
  attachSessionToWindow,
  detachSessionFromWindow,
  resolveSessionForWebPreferences,
  session,
} = await import('./session');

describe('session model', () => {
  test('resolves default session when no web preferences are provided', () => {
    expect(resolveSessionForWebPreferences()).toBe(session.defaultSession);
  });

  test('resolves partitioned sessions consistently', () => {
    // Without 'persist:' prefix, partition is ephemeral (in-memory only)
    const ephemeral = Session.fromPartition('notes');
    expect(ephemeral.partition).toBe('ephemeral:notes');

    // With 'persist:' prefix, partition is persistent (stored on disk)
    const persistent = Session.fromPartition('persist:notes');
    expect(persistent.partition).toBe('persist:notes');

    // Different types are different sessions
    expect(ephemeral).not.toBe(persistent);
  });

  test('prefers explicit session over implicit defaults', () => {
    const customSession = Session.fromPartition('persist:workspace');

    expect(
      resolveSessionForWebPreferences({
        session: customSession,
        partition: 'persist:workspace',
      })
    ).toBe(customSession);
  });

  test('rejects mismatched session and partition input', () => {
    const customSession = Session.fromPartition('workspace-a');

    expect(() =>
      resolveSessionForWebPreferences({
        session: customSession,
        partition: 'workspace-b',
      })
    ).toThrow('Session partition mismatch');
  });

  test('attach and detach helpers support partition-backed sessions', () => {
    const customSession = Session.fromPartition('persist:ephemeral');

    attachSessionToWindow(1001, customSession);
    detachSessionFromWindow(1001);

    expect(customSession.partition).toBe('persist:ephemeral');
  });

  test('spell-check flag round-trips and defaults on', () => {
    const s = Session.fromPartition('spell-test');
    expect(s.isSpellCheckerEnabled()).toBe(true);

    s.setSpellCheckerEnabled(false);
    expect(s.isSpellCheckerEnabled()).toBe(false);

    s.setSpellCheckerEnabled(true);
    expect(s.isSpellCheckerEnabled()).toBe(true);
  });

  test('cookies.get filters by url domain, path and scheme', async () => {
    mockCookies = [
      { name: 'root', value: '1', domain: '.example.com', path: '/', secure: false },
      { name: 'api', value: '2', domain: 'example.com', path: '/api', secure: false },
      { name: 'apiv2', value: '3', domain: 'example.com', path: '/apiv2', secure: true },
      { name: 'other', value: '4', domain: 'other.com', path: '/', secure: false },
    ];
    const s = Session.fromPartition('persist:cookie-url-filter');
    attachSessionToWindow(2001, s);
    try {
      const httpsCookies = await s.cookies.get({ url: 'https://example.com/api/x' });
      expect(httpsCookies.map((c) => c.name)).toEqual(['root', 'api']);

      // /apiv2 path-matches nothing in /api, and the secure cookie is not sent over http.
      const httpCookies = await s.cookies.get({ url: 'http://example.com/apiv2' });
      expect(httpCookies.map((c) => c.name)).toEqual(['root']);

      const subdomainCookies = await s.cookies.get({ url: 'https://sub.example.com/api/x' });
      expect(subdomainCookies.map((c) => c.name)).toEqual(['root', 'api']);

      const lookalikeCookies = await s.cookies.get({ url: 'https://notexample.com/api/x' });
      expect(lookalikeCookies.map((c) => c.name)).toEqual([]);
    } finally {
      detachSessionFromWindow(2001);
      mockCookies = [];
    }
  });

  test('cookies.get path filter stops at a path segment boundary', async () => {
    mockCookies = [
      { name: 'root', value: '1', domain: 'example.com', path: '/' },
      { name: 'api', value: '2', domain: 'example.com', path: '/api' },
      { name: 'apiv2', value: '3', domain: 'example.com', path: '/apiv2' },
    ];
    const s = Session.fromPartition('persist:cookie-path-filter');
    attachSessionToWindow(2002, s);
    try {
      const api = await s.cookies.get({ path: '/api' });
      expect(api.map((c) => c.name)).toEqual(['api']);

      const apiWithSlash = await s.cookies.get({ path: '/api/' });
      expect(apiWithSlash.map((c) => c.name)).toEqual([]);

      const root = await s.cookies.get({ path: '/' });
      expect(root.map((c) => c.name)).toEqual(['root', 'api', 'apiv2']);
    } finally {
      detachSessionFromWindow(2002);
      mockCookies = [];
    }
  });
});
