import { initConfig, setConfigValue } from '../../config/index.js';
import { UsageError } from '../../utils/errors.js';

const parseValue = (text) => {
  try { return JSON.parse(text); } catch { return text; }
};

export const configShowCommand = {
  name:    'config show',
  summary: 'Print the effective configuration (defaults merged with your config file).',
  usage:   'sheet-tools config show',
  options: {},
  async run(ctx) {
    ctx.stdout(`# ${ctx.configFile}${ctx.configExists ? '' : ' (not present; showing defaults)'}`);
    ctx.stdout(JSON.stringify(ctx.config, null, 2));
    return { exitCode: 0, summary: 'Configuration shown.' };
  },
};

export const configPathCommand = {
  name:    'config path',
  summary: 'Print the location of the user config file.',
  usage:   'sheet-tools config path',
  options: {},
  async run(ctx) {
    ctx.stdout(ctx.configFile);
    return { exitCode: 0, summary: ctx.configFile };
  },
};

export const configInitCommand = {
  name:    'config init',
  summary: 'Write the default configuration to the user config file.',
  usage:   'sheet-tools config init [--force]',
  options: { force: { type: 'boolean', description: 'Overwrite an existing file.' } },
  async run(ctx, { values }) {
    const file = await initConfig(ctx.env, { overwrite: values.force });
    ctx.stdout(`Wrote ${file}`);
    return { exitCode: 0, summary: 'Configuration written.' };
  },
};

export const configSetCommand = {
  name:    'config set',
  summary: 'Set one setting, e.g. `config set spreadsheet.fontSize 11`.',
  usage:   'sheet-tools config set <dotted.key> <value>',
  options: {},
  async run(ctx, { positionals }) {
    if (positionals.length !== 2) throw new UsageError('Usage: sheet-tools config set <dotted.key> <value>');
    const file = await setConfigValue(positionals[0], parseValue(positionals[1]), ctx.env);
    ctx.stdout(`Updated ${positionals[0]} in ${file}`);
    return { exitCode: 0, summary: 'Configuration updated.' };
  },
};
