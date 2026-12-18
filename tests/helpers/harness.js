import fs   from 'node:fs/promises';
import os   from 'node:os';
import path from 'node:path';
import { main } from '../../src/cli/index.js';
import { MockGoogle }       from './mock-google.js';
import { MemorySecretStore } from '../../src/auth/secret-store.js';
import { CLIENT_ACCOUNT, tokenAccount } from '../../src/auth/profiles.js';

/**
 * Test harness: temp dirs, fake Google backend, in-memory secret store, and a fetch router that
 * answers the OAuth token endpoint locally and sends everything else to the mock server.
 */
export async function createHarness({ profiles = ['import'], platform = 'linux', config } = {}) {
  const root  = await fs.mkdtemp(path.join(os.tmpdir(), 'sheet-tools-test-'));
  const mock  = await new MockGoogle().start();
  const store = new MemorySecretStore();
  const out   = [];
  const err   = [];
  const tokenCalls = [];

  await store.set(CLIENT_ACCOUNT, JSON.stringify({ clientId: 'test-client', clientSecret: 'test-secret' }));
  for (const profile of profiles) {
    await store.set(tokenAccount(profile), JSON.stringify({
      refreshToken: `refresh-${profile}`, scopes: ['x'], obtainedAt: '2026-01-01T00:00:00.000Z',
    }));
  }

  const env = {
    SHEET_TOOLS_CONFIG_DIR: path.join(root, 'config'),
    SHEET_TOOLS_STATE_DIR:  path.join(root, 'state'),
    SHEET_TOOLS_LOG_LEVEL:  'debug',
    HOME: root,
  };
  if (config) {
    await fs.mkdir(env.SHEET_TOOLS_CONFIG_DIR, { recursive: true });
    await fs.writeFile(path.join(env.SHEET_TOOLS_CONFIG_DIR, 'config.json'), JSON.stringify(config));
  }

  const fetchImpl = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === 'oauth2.googleapis.com' && url.pathname === '/token') {
      const params = new URLSearchParams(init.body);
      tokenCalls.push(Object.fromEntries(params));
      return Response.json({ access_token: `at-${params.get('refresh_token')}`, expires_in: 3600 });
    }
    return fetch(input, init);
  };

  const opened = [];
  const runner = async (file, args) => { opened.push([file, ...args]); return { code: 0, stdout: '', stderr: '' }; };

  const overrides = {
    store, fetchImpl, runner, baseUrls: mock.baseUrls, sleep: async () => {}, interactive: false,
    stdout: (text) => out.push(text), stderr: (text) => err.push(text),
  };

  return {
    root, mock, store, env, out, err, opened, tokenCalls,
    run:     (argv, extra = {}) => main(argv, { env, platform, overrides: { ...overrides, ...extra } }),
    file:    async (name, contents) => { const file = path.join(root, name); await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, contents); return file; },
    text:    () => `${out.join('\n')}\n${err.join('\n')}`,
    cleanup: async () => { await mock.stop(); await fs.rm(root, { recursive: true, force: true }); },
  };
}
