import { formatExistingSheet } from '../../services/formatter.js';
import { getActiveSheetUrl }   from '../../macos/chrome.js';
import { parseSheetUrl }       from '../../utils/sheet-url.js';
import { ApiError, AuthError, UsageError, ConfirmationRequiredError } from '../../utils/errors.js';
import { PROFILE_NAMES, tokenAccount } from '../../auth/profiles.js';

const formatOptions = {
  crop: { type: 'string',  description: 'Cropping mode: auto (default; only when provably safe), skip, or force.' },
  yes:  { type: 'boolean', short: 'y', description: 'Confirm cropping even when dependencies were detected (same as --crop force).' },
};

/** Profiles ordered from least to most privileged, limited to those the user has signed in to. */
async function availableProfiles(ctx) {
  const present = [];
  for (const profile of PROFILE_NAMES) {
    if (await ctx.store.get(tokenAccount(profile))) present.push(profile);
  }
  return present;
}

/**
 * Format a tab, preferring the narrow import authorization and falling back to the broader format
 * authorization only when Google reports the file is not accessible with it.
 * @param {import('../context.js').Context} ctx
 * @param {string} url
 * @param {{crop?: string, yes?: boolean}} flags
 */
async function formatWithBestProfile(ctx, url, flags) {
  parseSheetUrl(url);
  const mode = flags.yes ? 'force' : (flags.crop ?? 'auto');
  if (!['auto', 'skip', 'force'].includes(mode)) throw new UsageError('--crop must be auto, skip or force.');

  const profiles = await availableProfiles(ctx);
  if (profiles.length === 0) {
    throw new AuthError('Not signed in.', { hint: 'Run `sheet-tools auth login --profile format` to format existing spreadsheets.' });
  }

  const confirm = ctx.interactive
    ? async (reasons) => {
      ctx.stderr(`Cropping unused rows/columns may affect:\n  - ${reasons.join('\n  - ')}`);
      return ctx.confirm('Crop anyway?');
    }
    : null;

  let lastError;
  for (const profile of profiles) {
    try {
      return await formatExistingSheet(url, {
        config: ctx.config, sheets: await ctx.sheets(profile), log: ctx.log, cropMode: mode, confirm,
      });
    } catch (err) {
      lastError = err;
      const inaccessible = err instanceof ApiError && (err.status === 403 || err.status === 404);
      if (!inaccessible) throw err;
      ctx.log.info('format.profile_fallback', { from: profile });
    }
  }
  throw lastError;
}

function report(ctx, result) {
  ctx.stdout(`✔ Formatted tab "${result.sheetTitle}"${result.empty ? ' (empty tab: freeze and font only)' : ''}.`);
  if (result.cropped) ctx.stdout('  Unused rows and columns were removed.');
  if (result.cropSkippedReasons.length) {
    ctx.stderr(`  ! Cropping skipped because it could affect:\n    - ${result.cropSkippedReasons.join('\n    - ')}\n    Re-run with --yes to crop anyway.`);
  }
}

export const formatCommand = {
  name:    'format',
  summary: 'Apply the standard formatting to one tab of an existing Google Sheet (values are never changed).',
  usage:   'sheet-tools format [options] <google-sheets-url>',
  options: formatOptions,
  async run(ctx, { values, positionals }) {
    if (positionals.length !== 1) throw new UsageError('Specify exactly one Google Sheets URL.');
    const result = await formatWithBestProfile(ctx, positionals[0], values);
    report(ctx, result);
    return { exitCode: 0, summary: `Formatted "${result.sheetTitle}".` };
  },
};

export const formatActiveCommand = {
  name:    'format-active',
  summary: 'Format the Google Sheets tab that is currently active in the browser.',
  usage:   'sheet-tools format-active [options]',
  options: formatOptions,
  async run(ctx, { values }) {
    const url = await getActiveSheetUrl({ browser: ctx.config.macos.browser, platform: ctx.platform, runner: ctx.runner });
    const result = await formatWithBestProfile(ctx, url, values);
    report(ctx, result);
    if (result.cropSkippedReasons.length) {
      throw new ConfirmationRequiredError(`Formatted, but cropping was skipped (${result.cropSkippedReasons.length} dependency warning(s)).`, {
        hint: 'Run `sheet-tools format <url> --yes` from a terminal to crop anyway.',
      });
    }
    return { exitCode: 0, summary: `Formatted "${result.sheetTitle}".` };
  },
};
