import { ApiError, AuthError } from '../utils/errors.js';
import { scrubText }           from '../utils/redact.js';

export const DEFAULT_BASE_URLS = Object.freeze({
  sheets: 'https://sheets.googleapis.com',
  drive:  'https://www.googleapis.com',
});

const RATE_LIMIT_REASONS = new Set(['rateLimitExceeded', 'userRateLimitExceeded', 'RATE_LIMIT_EXCEEDED', 'RESOURCE_EXHAUSTED']);
const MAX_RETRY_AFTER_MS = 120_000;
const MAX_BACKOFF_MS     = 64_000;

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Minimal authenticated JSON client for Google REST APIs with retry handling.
 *
 * Retry policy:
 *  - 429 / rate-limit 403: always retried (the request was rejected before processing).
 *  - 5xx and network errors: retried only for idempotent requests, so a spreadsheet creation can
 *    never be silently duplicated by a retry.
 *  - 401: the token is refreshed once and the request replayed.
 */
export class GoogleApiClient {
  /**
   * @param {object} options
   * @param {(opts?: {forceRefresh?: boolean}) => Promise<string>} options.getToken Access token supplier.
   * @param {import('../utils/logger.js').Logger} options.log
   * @param {typeof fetch} [options.fetchImpl]
   * @param {(ms: number) => Promise<void>} [options.sleep]
   * @param {() => number} [options.random]
   * @param {number} [options.maxRetries]
   * @param {number} [options.timeoutMs]
   * @param {Record<string, string>} [options.baseUrls] Overridable by constructor only (never by environment).
   */
  constructor({ getToken, log, fetchImpl = fetch, sleep = defaultSleep, random = Math.random,
    maxRetries = 6, timeoutMs = 60_000, baseUrls = DEFAULT_BASE_URLS }) {
    this.getToken   = getToken;
    this.log        = log;
    this.fetchImpl  = fetchImpl;
    this.sleep      = sleep;
    this.random     = random;
    this.maxRetries = maxRetries;
    this.timeoutMs  = timeoutMs;
    this.baseUrls   = baseUrls;
  }

  /**
   * @param {object} request
   * @param {string} request.op            Operation label used for logging (never the payload).
   * @param {'sheets'|'drive'} request.service
   * @param {string} request.path          Path beginning with `/`.
   * @param {string} [request.method]
   * @param {Record<string, string | number | boolean | undefined>} [request.query]
   * @param {object} [request.body]
   * @param {boolean} [request.idempotent] False for creates; disables retry on ambiguous failures.
   * @returns {Promise<any>} Parsed JSON response (null when empty).
   * @throws {ApiError | AuthError}
   */
  async request({ op, service, path, method = 'GET', query, body, idempotent = true }) {
    const url = new URL(path, this.baseUrls[service]);
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }

    let token     = await this.getToken();
    let attempt   = 0;
    let refreshed = false;

    for (;;) {
      attempt += 1;
      const started = Date.now();
      let response;
      try {
        response = await this.fetchImpl(url, {
          method,
          headers: {
            authorization:  `Bearer ${token}`,
            accept:         'application/json',
            ...(body ? { 'content-type': 'application/json' } : {}),
          },
          body:   body ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (err) {
        this.log.warn('api.network_error', { op, attempt, error: err });
        if (idempotent && attempt <= this.maxRetries) { await this.#wait(attempt); continue; }
        throw new ApiError('Could not reach Google APIs.', {
          status: 0, retryable: true, cause: err,
          hint: 'Check your network connection and proxy settings, then run `sheet-tools doctor`.',
        });
      }

      const durationMs = Date.now() - started;
      if (response.ok) {
        this.log.debug('api.ok', { op, status: response.status, attempt, durationMs });
        const text = await response.text();
        try {
          return text ? JSON.parse(text) : null;
        } catch (err) {
          throw new ApiError('Google returned a response that is not valid JSON.', { status: response.status, cause: err });
        }
      }

      const parsed = await readErrorBody(response);
      this.log.warn('api.error', { op, status: response.status, reason: parsed.reason, attempt, durationMs });

      if (response.status === 401 && !refreshed) {
        refreshed = true;
        token     = await this.getToken({ forceRefresh: true });
        continue;
      }

      const rateLimited = response.status === 429 || (response.status === 403 && RATE_LIMIT_REASONS.has(parsed.reason));
      const transient   = [500, 502, 503, 504].includes(response.status);
      if ((rateLimited || (transient && idempotent)) && attempt <= this.maxRetries) {
        await this.#wait(attempt, retryAfterMs(response));
        continue;
      }
      throw toApiError(response.status, parsed, { rateLimited, transient });
    }
  }

  async #wait(attempt, retryAfter) {
    const backoff = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** (attempt - 1));
    await this.sleep((retryAfter ?? backoff) + Math.floor(this.random() * 500));
  }
}

function retryAfterMs(response) {
  const header = response.headers?.get?.('retry-after');
  if (header === null || header === undefined || header.trim() === '') return undefined;
  const seconds = Number(header);
  return Number.isFinite(seconds) && seconds >= 0 ? Math.min(seconds * 1000, MAX_RETRY_AFTER_MS) : undefined;
}

async function readErrorBody(response) {
  const json  = await response.json().catch(() => ({}));
  const error = json?.error ?? {};
  return {
    message: scrubText(typeof error === 'string' ? error : (error.message ?? '')).slice(0, 300),
    reason:  error.errors?.[0]?.reason ?? error.status ?? (typeof error === 'string' ? error : undefined),
  };
}

/**
 * Translate an HTTP failure into an actionable error.
 * @param {number} status
 * @param {{message: string, reason?: string}} parsed
 * @param {{rateLimited: boolean, transient: boolean}} flags
 * @returns {ApiError | AuthError}
 */
export function toApiError(status, parsed, { rateLimited, transient }) {
  const { message, reason } = parsed;
  if (status === 401) {
    return new AuthError('Google rejected the access token.', { hint: 'Run `sheet-tools auth login` again.' });
  }
  if (rateLimited) {
    return new ApiError('Google API rate limit still exceeded after retries.', {
      status, reason, retryable: true, hint: 'Wait a minute and re-run. Very large imports consume many write requests.',
    });
  }
  if (status === 403 && /scope|insufficient/i.test(`${reason} ${message}`)) {
    return new ApiError('The current authorization does not allow this operation.', {
      status, reason, hint: 'Run `sheet-tools auth login --profile format` to grant spreadsheet access.',
    });
  }
  if (status === 403 && /accessNotConfigured|SERVICE_DISABLED|has not been used|is disabled/i.test(`${reason} ${message}`)) {
    return new ApiError('A required Google API is not enabled for this Cloud project.', {
      status, reason, hint: 'Enable the Google Sheets API and Google Drive API (see docs/GOOGLE_SETUP.md).',
    });
  }
  if (status === 403) {
    return new ApiError(`Permission denied by Google${message ? `: ${message}` : '.'}`, {
      status, reason, hint: 'Confirm you can edit the file, and that your Workspace admin allows this OAuth client.',
    });
  }
  if (status === 404) {
    return new ApiError('Google could not find that file, or this authorization cannot access it.', {
      status, reason,
      hint: 'With the narrow import authorization only files created by this tool are visible. For other spreadsheets run `sheet-tools auth login --profile format`.',
    });
  }
  return new ApiError(`Google API error (HTTP ${status})${message ? `: ${message}` : ''}`, {
    status, reason, retryable: transient,
  });
}
