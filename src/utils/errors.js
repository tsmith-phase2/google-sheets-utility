/**
 * Process exit codes. Stable contract for scripts, Shortcuts and notifications.
 * @readonly
 * @enum {number}
 */
export const ExitCode = Object.freeze({
  OK:                  0,
  GENERAL:             1,
  USAGE:               2,
  CONFIG:              3,
  AUTH:                4,
  INPUT:               5,
  API:                 6,
  NEEDS_CONFIRMATION:  7,
  ENVIRONMENT:         8,
});

/**
 * Base class for all expected, user-actionable failures.
 */
export class SheetToolsError extends Error {
  /**
   * @param {string} message Human-readable description. Must never contain cell values or tokens.
   * @param {object} [options]
   * @param {string} [options.code]     Stable machine-readable identifier.
   * @param {number} [options.exitCode] Process exit code.
   * @param {string} [options.hint]     Actionable next step shown to the user.
   * @param {Error}  [options.cause]    Underlying error.
   * @param {object} [options.details]  Extra structured, non-sensitive context.
   */
  constructor(message, { code = 'E_GENERAL', exitCode = ExitCode.GENERAL, hint, cause, details } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name     = new.target.name;
    this.code     = code;
    this.exitCode = exitCode;
    this.hint     = hint;
    this.details  = details;
  }
}

export class UsageError extends SheetToolsError {
  constructor(message, options = {}) {
    super(message, { code: 'E_USAGE', exitCode: ExitCode.USAGE, hint: 'Run `sheet-tools --help` for usage.', ...options });
  }
}

export class ConfigError extends SheetToolsError {
  constructor(message, options = {}) {
    super(message, { code: 'E_CONFIG', exitCode: ExitCode.CONFIG, ...options });
  }
}

export class AuthError extends SheetToolsError {
  constructor(message, options = {}) {
    super(message, { code: 'E_AUTH', exitCode: ExitCode.AUTH, ...options });
  }
}

export class InputError extends SheetToolsError {
  constructor(message, options = {}) {
    super(message, { code: 'E_INPUT', exitCode: ExitCode.INPUT, ...options });
  }
}

export class EnvironmentError extends SheetToolsError {
  constructor(message, options = {}) {
    super(message, { code: 'E_ENVIRONMENT', exitCode: ExitCode.ENVIRONMENT, ...options });
  }
}

export class ConfirmationRequiredError extends SheetToolsError {
  constructor(message, options = {}) {
    super(message, { code: 'E_CONFIRMATION', exitCode: ExitCode.NEEDS_CONFIRMATION, ...options });
  }
}

/**
 * Failure reported by a Google API.
 */
export class ApiError extends SheetToolsError {
  /**
   * @param {string} message
   * @param {object} options
   * @param {number} [options.status]       HTTP status (0 for network failures).
   * @param {string} [options.reason]       Google error reason or status string.
   * @param {boolean} [options.retryable]   Whether a retry could succeed.
   */
  constructor(message, { status, reason, retryable = false, ...rest } = {}) {
    super(message, { code: 'E_API', exitCode: ExitCode.API, ...rest });
    this.status    = status;
    this.reason    = reason;
    this.retryable = retryable;
  }
}

/**
 * A spreadsheet was created but a later stage failed. Carries the recovery information.
 */
export class PartialImportError extends SheetToolsError {
  /**
   * @param {string} message
   * @param {object} options
   * @param {string} options.spreadsheetId
   * @param {string} options.url
   * @param {string} options.stage Stage that failed (write, format, move).
   */
  constructor(message, { spreadsheetId, url, stage, cause }) {
    super(message, {
      code:     'E_PARTIAL_IMPORT',
      exitCode: cause?.exitCode ?? ExitCode.API,
      cause,
      details:  { spreadsheetId, url, stage },
      hint:     `Incomplete spreadsheet: ${url}\nMove it to the Drive trash, then re-run the import (use --force to bypass the duplicate guard).`,
    });
    this.spreadsheetId = spreadsheetId;
    this.url           = url;
    this.stage         = stage;
  }
}

/**
 * Render an error for terminal output.
 * @param {unknown} err
 * @returns {string}
 */
export function formatError(err) {
  if (err instanceof SheetToolsError) {
    return err.hint ? `Error: ${err.message}\n${err.hint}` : `Error: ${err.message}`;
  }
  return `Unexpected error: ${err instanceof Error ? err.message : String(err)}`;
}

/**
 * Resolve the exit code for any thrown value.
 * @param {unknown} err
 * @returns {number}
 */
export function exitCodeFor(err) {
  return err instanceof SheetToolsError ? err.exitCode : ExitCode.GENERAL;
}
