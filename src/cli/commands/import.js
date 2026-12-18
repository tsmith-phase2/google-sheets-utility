import { runImports }   from '../import-runner.js';
import { UsageError }   from '../../utils/errors.js';
import { findLatestCsv } from '../../macos/downloads.js';
import { expandHome }   from '../../utils/paths.js';

const importOptions = {
  force:     { type: 'boolean', description: 'Import even if this exact file was imported in the last few minutes.' },
  'no-open': { type: 'boolean', description: 'Do not open the spreadsheet in the browser.' },
};

export const importCommand = {
  name:    'import',
  summary: 'Import one or more CSV files into new, formatted Google spreadsheets.',
  usage:   'sheet-tools import [options] [--] <file.csv> [<file.csv> ...]',
  options: importOptions,
  async run(ctx, { values, positionals }) {
    if (positionals.length === 0) throw new UsageError('Specify at least one CSV file to import.');
    return runImports(ctx, positionals, { force: values.force, open: !values['no-open'] });
  },
};

export const importLatestCommand = {
  name:    'import-latest',
  summary: 'Import the most recently downloaded, completed CSV from the Downloads folder.',
  usage:   'sheet-tools import-latest [options]',
  options: importOptions,
  async run(ctx, { values }) {
    const latest = await findLatestCsv(expandHome(ctx.config.macos.downloadsDirectory));
    ctx.stdout(`Latest download: ${latest.file}`);
    return runImports(ctx, [latest.file], { force: values.force, open: !values['no-open'] });
  },
};
