import { runImports } from '../import-runner.js';
import { UsageError } from '../../utils/errors.js';

export const importCommand = {
  name:    'import',
  summary: 'Import one or more CSV files into new, formatted Google spreadsheets.',
  usage:   'sheet-tools import [options] [--] <file.csv> [<file.csv> ...]',
  options: {
    force:     { type: 'boolean', description: 'Import even if this exact file was imported in the last few minutes.' },
    'no-open': { type: 'boolean', description: 'Do not open the spreadsheet in the browser.' },
  },
  async run(ctx, { values, positionals }) {
    if (positionals.length === 0) throw new UsageError('Specify at least one CSV file to import.');
    return runImports(ctx, positionals, { force: values.force, open: !values['no-open'] });
  },
};
