import http   from 'node:http';
import crypto from 'node:crypto';
import { AuthError, InputError } from '../utils/errors.js';
import { PROFILES, CLIENT_ACCOUNT, tokenAccount } from './profiles.js';

export const GOOGLE_AUTH_URL   = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_URL  = 'https://oauth2.googleapis.com/token';
export const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';

const EXPIRY_SKEW_MS = 60_000;
const LOGIN_TIMEOUT  = 5 * 60_000;

/**
 * @typedef {object} OAuthClient
 * @property {string} clientId
 * @property {string} clientSecret
 */

/**
 * @typedef {object} StoredTokens
 * @property {string} refreshToken
 * @property {string[]} scopes
 * @property {string} obtainedAt ISO timestamp.
 */

/**
 * Parse the "Desktop app" client JSON downloaded from Google Cloud Console.
 * Endpoint URLs in the file are ignored: only the fixed Google endpoints are ever used, so a
 * tampered file cannot redirect credentials to another host.
 * @param {string} text
 * @returns {OAuthClient}
 * @throws {InputError}
 */
export function parseClientFile(text) {
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new InputError('The OAuth client file is not valid JSON.');
  }
  if (json?.web) {
    throw new InputError('This is a "Web application" OAuth client.', {
      hint: 'Create an OAuth client of type "Desktop app" in Google Cloud Console (see docs/GOOGLE_SETUP.md).',
    });
  }
  const installed = json?.installed;
  if (!installed?.client_id || !installed?.client_secret) {
    throw new InputError('The OAuth client file has no "installed" client_id/client_secret.', {
      hint: 'Download the JSON for a "Desktop app" client from Google Cloud Console → APIs & Services → Credentials.',
    });
  }
  return { clientId: String(installed.client_id), clientSecret: String(installed.client_secret) };
}

const base64url = (buffer) => buffer.toString('base64url');

/**
 * Build the PKCE verifier/challenge pair (RFC 7636, S256).
 * @returns {{verifier: string, challenge: string}}
 */
export function createPkcePair() {
  const verifier  = base64url(crypto.randomBytes(48));
  const challenge = base64url(crypto.createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

/**
 * Manages OAuth clients and tokens persisted in a secret store, and performs the OAuth 2.0
 * installed-application flow (loopback redirect + PKCE).
 */
export class OAuthManager {
  /**
   * @param {object} options
   * @param {import('./secret-store.js').SecretStore} options.store
   * @param {typeof fetch} [options.fetchImpl]
   * @param {import('../utils/logger.js').Logger} options.log
   * @param {() => number} [options.now]
   */
  constructor({ store, fetchImpl = fetch, log, now = Date.now }) {
    this.store        = store;
    this.fetchImpl    = fetchImpl;
    this.log          = log;
    this.now          = now;
    this.accessCache  = new Map();
  }

  /** @param {OAuthClient} client */
  async saveClient(client) {
    await this.store.set(CLIENT_ACCOUNT, JSON.stringify(client));
  }

  /** @returns {Promise<OAuthClient | null>} */
  async loadClient() {
    const raw = await this.store.get(CLIENT_ACCOUNT);
    return raw ? JSON.parse(raw) : null;
  }

  /**
   * @param {string} profile
   * @returns {Promise<StoredTokens | null>}
   */
  async loadTokens(profile) {
    const raw = await this.store.get(tokenAccount(profile));
    return raw ? JSON.parse(raw) : null;
  }

  async #requireClient() {
    const client = await this.loadClient();
    if (!client) {
      throw new AuthError('No OAuth client is configured.', {
        hint: 'Run `sheet-tools auth login --client-file <client_secret.json>` (see docs/GOOGLE_SETUP.md).',
      });
    }
    return client;
  }

  async #postForm(url, params) {
    const response = await this.fetchImpl(url, {
      method:  'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body:    new URLSearchParams(params).toString(),
      signal:  AbortSignal.timeout(30_000),
    });
    const body = await response.json().catch(() => ({}));
    return { ok: response.ok, status: response.status, body };
  }

  /**
   * Run the interactive browser login for a profile and persist the refresh token.
   * @param {object} options
   * @param {string} options.profile
   * @param {(url: string) => Promise<void> | void} options.openUrl Opens the consent URL in a browser.
   * @param {number} [options.timeoutMs]
   * @returns {Promise<StoredTokens>}
   * @throws {AuthError}
   */
  async login({ profile, openUrl, timeoutMs = LOGIN_TIMEOUT }) {
    const definition = PROFILES[profile];
    const client     = await this.#requireClient();
    const { verifier, challenge } = createPkcePair();
    const state      = base64url(crypto.randomBytes(24));

    const listener = await listenForCallback(state, timeoutMs);
    try {
      const authUrl = new URL(GOOGLE_AUTH_URL);
      authUrl.search = new URLSearchParams({
        client_id:              client.clientId,
        redirect_uri:           listener.redirectUri,
        response_type:          'code',
        scope:                  definition.scopes.join(' '),
        code_challenge:         challenge,
        code_challenge_method:  'S256',
        state,
        access_type:            'offline',
        prompt:                 'consent',
      }).toString();

      await openUrl(authUrl.toString());
      const code = await listener.code;

      const { ok, body } = await this.#postForm(GOOGLE_TOKEN_URL, {
        code,
        client_id:     client.clientId,
        client_secret: client.clientSecret,
        redirect_uri:  listener.redirectUri,
        grant_type:    'authorization_code',
        code_verifier: verifier,
      });
      if (!ok) throw new AuthError(`Google rejected the authorization code (${body.error ?? 'unknown error'}).`);
      if (!body.refresh_token) {
        throw new AuthError('Google did not return a refresh token.', {
          hint: 'Remove this app at https://myaccount.google.com/permissions and run login again.',
        });
      }

      const granted = String(body.scope ?? '').split(' ').filter(Boolean);
      const missing = definition.scopes.filter((scope) => !granted.includes(scope));
      if (missing.length) {
        throw new AuthError('The requested permission was not granted on the consent screen.', {
          hint: 'Run login again and approve every requested permission.',
        });
      }

      const tokens = { refreshToken: body.refresh_token, scopes: granted, obtainedAt: new Date(this.now()).toISOString() };
      await this.store.set(tokenAccount(profile), JSON.stringify(tokens));
      this.accessCache.delete(profile);
      this.log.info('auth.login', { profile });
      return tokens;
    } finally {
      listener.close();
    }
  }

  /**
   * Return a valid access token for a profile, refreshing when needed.
   * @param {string} profile
   * @param {{ forceRefresh?: boolean }} [options]
   * @returns {Promise<string>}
   * @throws {AuthError}
   */
  async getAccessToken(profile, { forceRefresh = false } = {}) {
    const cached = this.accessCache.get(profile);
    if (!forceRefresh && cached && cached.expiresAt - EXPIRY_SKEW_MS > this.now()) return cached.token;

    const tokens = await this.loadTokens(profile);
    if (!tokens) {
      throw new AuthError(`Not signed in for the "${profile}" profile.`, {
        hint: `Run \`sheet-tools auth login --profile ${profile}\`.`,
      });
    }
    const client = await this.#requireClient();
    const { ok, status, body } = await this.#postForm(GOOGLE_TOKEN_URL, {
      client_id:     client.clientId,
      client_secret: client.clientSecret,
      refresh_token: tokens.refreshToken,
      grant_type:    'refresh_token',
    });

    if (!ok) {
      this.accessCache.delete(profile);
      if (body.error === 'invalid_grant') {
        throw new AuthError('Your Google authorization has expired or was revoked.', {
          hint: `Run \`sheet-tools auth login --profile ${profile}\`. If this repeats weekly, the OAuth consent screen is in "Testing" mode (see docs/GOOGLE_SETUP.md).`,
        });
      }
      throw new AuthError(`Token refresh failed (HTTP ${status}${body.error ? `, ${body.error}` : ''}).`, {
        hint: 'Check network connectivity, then run `sheet-tools doctor`.',
      });
    }

    this.accessCache.set(profile, { token: body.access_token, expiresAt: this.now() + Number(body.expires_in ?? 3600) * 1000 });
    return body.access_token;
  }

  /**
   * Revoke (best effort) and delete the tokens of a profile.
   * @param {string} profile
   * @returns {Promise<{ removed: boolean, revoked: boolean }>}
   */
  async logout(profile) {
    const tokens = await this.loadTokens(profile);
    if (!tokens) return { removed: false, revoked: false };
    let revoked = false;
    try {
      const { ok } = await this.#postForm(GOOGLE_REVOKE_URL, { token: tokens.refreshToken });
      revoked = ok;
    } catch (err) {
      this.log.warn('auth.revoke_failed', { profile, error: err });
    }
    await this.store.delete(tokenAccount(profile));
    this.accessCache.delete(profile);
    this.log.info('auth.logout', { profile, revoked });
    return { removed: true, revoked };
  }

  /** Delete the stored OAuth client credentials. */
  async removeClient() {
    return this.store.delete(CLIENT_ACCOUNT);
  }
}

/**
 * Start a one-shot loopback HTTP server that receives the OAuth redirect.
 * Only the exact callback path with a matching `state` is accepted.
 * @param {string} expectedState
 * @param {number} timeoutMs
 * @returns {Promise<{redirectUri: string, code: Promise<string>, close: () => void}>}
 */
function listenForCallback(expectedState, timeoutMs) {
  return new Promise((resolveListener, rejectListener) => {
    let settle;
    let fail;
    const code = new Promise((resolve, reject) => { settle = resolve; fail = reject; });
    code.catch(() => {});

    const server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname !== '/callback') { res.writeHead(404).end(); return; }

      const given     = Buffer.from(url.searchParams.get('state') ?? '');
      const expected  = Buffer.from(expectedState);
      const stateOk   = given.length === expected.length && crypto.timingSafeEqual(given, expected);
      const error     = url.searchParams.get('error');
      const authCode  = url.searchParams.get('code');

      const respond = (status, message) => {
        res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        res.end(`<!doctype html><meta charset="utf-8"><title>sheet-tools</title><body style="font-family:system-ui;margin:3em"><h2>${message}</h2><p>You can close this tab.</p>`);
      };

      if (!stateOk)         { respond(400, 'Invalid authorization response.'); return; }
      if (error)            { respond(400, 'Authorization was denied.'); fail(new AuthError(`Authorization failed: ${error}.`)); return; }
      if (!authCode)        { respond(400, 'Missing authorization code.'); return; }
      respond(200, 'sheet-tools is now authorized.');
      settle(authCode);
    });

    const timer = setTimeout(() => fail(new AuthError('Timed out waiting for browser authorization.', {
      hint: 'Run the login command again and complete the Google consent screen within 5 minutes.',
    })), timeoutMs);
    timer.unref();

    server.once('error', rejectListener);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolveListener({
        redirectUri: `http://127.0.0.1:${port}/callback`,
        code,
        close: () => { clearTimeout(timer); server.close(); server.closeAllConnections?.(); },
      });
    });
  });
}
