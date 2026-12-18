import path from 'node:path';
import { importCsv }     from '../services/importer.js';
import { expandHome }    from '../utils/paths.js';
import { openInBrowser } from '../macos/open.js';
import { SheetToolsError, ExitCode, formatError } from '../utils/errors.js';

/**
 * Import several CSV files sequentially (rate limits make parallelism counter-productive),
 * continuing past per-file failures, then summarize.
 * @param {import('./context.js').Context} ctx
 * @param {string[]} files
 * @param {{force?: boolean, open?: boolean}} options
 * @returns {Promise<{exitCode: number, summary: string}>}
 */
export async function runImports(ctx, files, { force = false, open = true } = {}) {
  const sheets   = await ctx.sheets('import');
  const drive    = await ctx.drive('import');
  const failures = [];
  let   imported = 0;

  for (const raw of files) {
    const file = path.resolve(expandHome(raw));
    const name = path.basename(file);
    ctx.stdout(`Importing ${name} …`);
    try {
      const result = await importCsv(file, {
        config: ctx.config, sheets, drive, ledger: ctx.ledger, log: ctx.log, force,
      });
      const shape = `${result.rowCount.toLocaleString('en-US')} rows × ${result.columnCount} columns`;
      ctx.stdout(result.status === 'duplicate'
        ? `  ↺ Already imported moments ago (${shape}); not creating a duplicate.\n  ${result.url}`
        : `  ✔ ${shape}\n  ${result.url}`);
      if (result.raggedRows) ctx.stderr(`  ! ${result.raggedRows} row(s) had fewer columns than the widest row and were padded.`);
      imported += 1;
      if (open && ctx.config.macos.openAfterImport) {
        await openInBrowser(result.url, { browser: ctx.config.macos.browser, platform: ctx.platform, runner: ctx.runner })
          .catch((err) => ctx.stderr(`  ! Could not open the browser: ${err.message}`));
      }
    } catch (err) {
      failures.push(err);
      ctx.log.error('import.file_failed', { error: err });
      ctx.stderr(`  ✖ ${name}\n${formatError(err).replace(/^/gm, '    ')}`);
    }
  }

  if (failures.length === 0) {
    return { exitCode: ExitCode.OK, summary: imported === 1 ? 'Spreadsheet created and opened.' : `${imported} spreadsheets created.` };
  }
  const codes    = new Set(failures.map((err) => (err instanceof SheetToolsError ? err.exitCode : ExitCode.GENERAL)));
  const exitCode = codes.size === 1 ? [...codes][0] : ExitCode.GENERAL;
  const first    = failures[0] instanceof Error ? failures[0].message : 'unknown error';
  return { exitCode, summary: `${failures.length} of ${files.length} import(s) failed: ${first}` };
}
