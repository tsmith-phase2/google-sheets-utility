import { test } from 'node:test';
import assert   from 'node:assert/strict';
import crypto   from 'node:crypto';
import { KeychainStore, MemorySecretStore } from '../src/auth/secret-store.js';
import { OAuthManager, parseClientFile, createPkcePair, GOOGLE_TOKEN_URL, GOOGLE_REVOKE_URL } from '../src/auth/oauth.js';
import { CLIENT_ACCOUNT, tokenAccount, PROFILES } from '../src/auth/profiles.js';
import { nullLogger } from '../src/utils/logger.js';
import { AuthError, InputError, EnvironmentError } from '../src/utils/errors.js';

const SECRET = 'GOCSPX-super-secret-value/with+odd=chars';

test('Keychain writes via `security -i` stdin; secret never appears in argv', async () => {
  const calls = [];
  const runner = async (file, args, opts) => { calls.push({ file, args, input: opts?.input }); return { code: 0, stdout: '', stderr: '' }; };
  const store = new KeychainStore({ runner, platform: 'darwin' });
  await store.set('tokens.import', SECRET);
  assert.equal(calls[0].file, '/usr/bin/security');
  assert.deepEqual(calls[0].args, ['-i']);
  assert.ok(!JSON.stringify(calls).includes(SECRET.slice(0, 12)) || calls[0].input === undefined === false);
  assert.ok(!calls[0].args.join(' ').includes('GOCSPX'));
  assert.match(calls[0].input, /^add-generic-password -U -s com\.phase2\.sheet-tools -a tokens\.import -w v1\.[A-Za-z0-9_-]+\n$/);
  assert.ok(!calls[0].input.includes(SECRET), 'secret is encoded, so quoting cannot break out');
});

test('Keychain read decodes, maps "not found" to null, and delete reports presence', async () => {
  const encoded = `v1.${Buffer.from(SECRET).toString('base64url')}`;
  const responses = [{ code: 0, stdout: `${encoded}\n`, stderr: '' }, { code: 44, stdout: '', stderr: 'not found' }, { code: 0, stdout: '', stderr: '' }, { code: 44, stdout: '', stderr: '' }];
  const runner = async () => responses.shift();
  const store = new KeychainStore({ runner, platform: 'darwin' });
  assert.equal(await store.get('a'), SECRET);
  assert.equal(await store.get('a'), null);
  assert.equal(await store.delete('a'), true);
  assert.equal(await store.delete('a'), false);
});

test('Keychain rejects other platforms, unsafe account names, and surfaces write failures', async () => {
  await assert.rejects(new KeychainStore({ platform: 'linux' }).get('a'), EnvironmentError);
  const store = new KeychainStore({ runner: async () => ({ code: 1, stdout: '', stderr: 'error' }), platform: 'darwin' });
  await assert.rejects(store.set('a b; rm', 'x'), /Invalid keychain account/);
  await assert.rejects(store.set('ok', 'x'), EnvironmentError);
});

test('parseClientFile accepts desktop clients, ignores endpoints, rejects web clients and junk', () => {
  const ok = parseClientFile(JSON.stringify({ installed: { client_id: 'id', client_secret: 's', token_uri: 'https://evil.example/token' } }));
  assert.deepEqual(ok, { clientId: 'id', clientSecret: 's' });
  assert.throws(() => parseClientFile(JSON.stringify({ web: { client_id: 'a', client_secret: 'b' } })), /Web application/);
  assert.throws(() => parseClientFile('{}'), InputError);
  assert.throws(() => parseClientFile('nope'), /not valid JSON/);
});

test('PKCE challenge is the S256 of the verifier', () => {
  const { verifier, challenge } = createPkcePair();
  assert.equal(challenge, crypto.createHash('sha256').update(verifier).digest('base64url'));
  assert.ok(verifier.length >= 43 && verifier.length <= 128);
});

const manager = async (fetchImpl, now) => {
  const store = new MemorySecretStore();
  await store.set(CLIENT_ACCOUNT, JSON.stringify({ clientId: 'cid', clientSecret: 'csec' }));
  return { store, oauth: new OAuthManager({ store, fetchImpl, log: nullLogger(), now }) };
};

test('login: loopback + PKCE + state; stores only on success; sends verifier', async () => {
  let tokenRequest;
  const fetchImpl = async (url, init) => {
    assert.equal(String(url), GOOGLE_TOKEN_URL);
    tokenRequest = Object.fromEntries(new URLSearchParams(init.body));
    return Response.json({ refresh_token: 'rt-1', access_token: 'at', scope: PROFILES.import.scopes.join(' ') });
  };
  const { store, oauth } = await manager(fetchImpl);
  let authUrl;
  const tokens = await oauth.login({
    profile: 'import',
    openUrl: async (url) => {
      authUrl = new URL(url);
      const redirect = new URL(authUrl.searchParams.get('redirect_uri'));
      assert.equal(redirect.hostname, '127.0.0.1');
      // Wrong state is rejected and does not complete the flow.
      const bad = await fetch(`${redirect}?code=evil&state=wrong`);
      assert.equal(bad.status, 400);
      const wrongPath = await fetch(`${redirect.origin}/other?code=x&state=${authUrl.searchParams.get('state')}`);
      assert.equal(wrongPath.status, 404);
      const good = await fetch(`${redirect}?code=the-code&state=${authUrl.searchParams.get('state')}`);
      assert.equal(good.status, 200);
    },
  });
  assert.equal(authUrl.origin + authUrl.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(authUrl.searchParams.get('scope'), 'https://www.googleapis.com/auth/drive.file');
  assert.equal(authUrl.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(authUrl.searchParams.get('access_type'), 'offline');
  assert.equal(tokenRequest.code, 'the-code');
  assert.equal(crypto.createHash('sha256').update(tokenRequest.code_verifier).digest('base64url'), authUrl.searchParams.get('code_challenge'));
  assert.equal(tokens.refreshToken, 'rt-1');
  assert.equal(JSON.parse(await store.get(tokenAccount('import'))).refreshToken, 'rt-1');
});

test('login fails clearly when consent is denied, scope is missing, or no refresh token is returned', async () => {
  const run = async (callbackQuery, tokenBody) => {
    const { store, oauth } = await manager(async () => Response.json(tokenBody ?? {}));
    const attempt = oauth.login({ profile: 'format', timeoutMs: 5000, openUrl: async (url) => {
      const u = new URL(url);
      await fetch(`${u.searchParams.get('redirect_uri')}?${callbackQuery(u.searchParams.get('state'))}`);
    } });
    return { attempt, store };
  };
  const denied = await run((s) => `error=access_denied&state=${s}`);
  await assert.rejects(denied.attempt, /Authorization failed: access_denied/);
  assert.equal(await denied.store.get(tokenAccount('format')), null);

  const noRefresh = await run((s) => `code=c&state=${s}`, { access_token: 'a', scope: PROFILES.format.scopes[0] });
  await assert.rejects(noRefresh.attempt, /refresh token/);

  const narrowed = await run((s) => `code=c&state=${s}`, { refresh_token: 'r', scope: 'openid' });
  await assert.rejects(narrowed.attempt, /not granted/);
  assert.equal(await narrowed.store.get(tokenAccount('format')), null);
});

test('login without a stored client explains how to configure one', async () => {
  const oauth = new OAuthManager({ store: new MemorySecretStore(), fetchImpl: fetch, log: nullLogger() });
  await assert.rejects(oauth.login({ profile: 'import', openUrl() {} }), (err) => err instanceof AuthError && /client-file/.test(err.hint));
});

test('access tokens are cached until near expiry, then refreshed (expired-token handling)', async () => {
  let clock = 1_000_000;
  let calls = 0;
  const fetchImpl = async (url, init) => {
    calls += 1;
    assert.equal(new URLSearchParams(init.body).get('grant_type'), 'refresh_token');
    return Response.json({ access_token: `at-${calls}`, expires_in: 3600 });
  };
  const { store, oauth } = await manager(fetchImpl, () => clock);
  await store.set(tokenAccount('import'), JSON.stringify({ refreshToken: 'rt', scopes: [], obtainedAt: 'x' }));

  assert.equal(await oauth.getAccessToken('import'), 'at-1');
  assert.equal(await oauth.getAccessToken('import'), 'at-1');
  clock += 3600 * 1000 - 30_000;
  assert.equal(await oauth.getAccessToken('import'), 'at-2', 'refreshed inside the 60s skew window');
  assert.equal(await oauth.getAccessToken('import', { forceRefresh: true }), 'at-3');
});

test('refresh failures: revoked/expired grant and not-signed-in give actionable AuthErrors', async () => {
  const { store, oauth } = await manager(async () => Response.json({ error: 'invalid_grant' }, { status: 400 }));
  await assert.rejects(oauth.getAccessToken('import'), (err) => err instanceof AuthError && /auth login --profile import/.test(err.hint));
  await store.set(tokenAccount('import'), JSON.stringify({ refreshToken: 'rt', scopes: [], obtainedAt: 'x' }));
  await assert.rejects(oauth.getAccessToken('import'), (err) => /expired or was revoked/.test(err.message) && /Testing/.test(err.hint));

  const flaky = await manager(async () => Response.json({}, { status: 503 }));
  await flaky.store.set(tokenAccount('import'), JSON.stringify({ refreshToken: 'rt', scopes: [], obtainedAt: 'x' }));
  await assert.rejects(flaky.oauth.getAccessToken('import'), /HTTP 503/);
});

test('logout revokes at Google and deletes locally, even if revoke fails', async () => {
  const seen = [];
  const { store, oauth } = await manager(async (url, init) => { seen.push([String(url), init.body]); return Response.json({}); });
  await store.set(tokenAccount('import'), JSON.stringify({ refreshToken: 'rt-x', scopes: [], obtainedAt: 'x' }));
  assert.deepEqual(await oauth.logout('import'), { removed: true, revoked: true });
  assert.equal(seen[0][0], GOOGLE_REVOKE_URL);
  assert.equal(await store.get(tokenAccount('import')), null);
  assert.deepEqual(await oauth.logout('import'), { removed: false, revoked: false });

  const offline = await manager(async () => { throw new Error('offline'); });
  await offline.store.set(tokenAccount('format'), JSON.stringify({ refreshToken: 'rt', scopes: [], obtainedAt: 'x' }));
  assert.deepEqual(await offline.oauth.logout('format'), { removed: true, revoked: false });
  assert.equal(await offline.store.get(tokenAccount('format')), null);
});
