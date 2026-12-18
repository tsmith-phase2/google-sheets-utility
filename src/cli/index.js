import { parseArgs } from 'node:util';
import { readFileSync } from 'node:fs';
import { createContext } from './context.js';
import { notify }        from '../macos/notify.js';
import { UsageError, ExitCode, formatError, exitCodeFor } from '../utils/errors.js';
import { importCommand, importLatestCommand } from './commands/import.js';
import { formatCommand, formatActiveCommand } from './commands/format.js';
import { authLoginCommand, authStatusCommand, authLogoutCommand } from './commands/auth.js';
import { configShowCommand, configPathCommand, configInitCommand, configSetCommand } from './commands/config.js';
import { driveCreateFolderCommand } from './commands/drive.js';
import { macosInstallCommand, macosUninstallCommand, macosStatusCommand } from './commands/macos.js';
import { doctorCommand } from './commands/doctor.js';

const COMMANDS = [
  authLoginCommand, authStatusCommand, authLogoutCommand,
  importCommand, importLatestCommand,
  formatCommand, formatActiveCommand,
  configShowCommand, configPathCommand, configInitCommand, configSetCommand,
  driveCreateFolderCommand,
  macosInstallCommand, macosUninstallCommand, macosStatusCommand,
  doctorCommand,
];

const GLOBAL_OPTIONS = {
  help:    { type: 'boolean', short: 'h', description: 'Show help.' },
  verbose: { type: 'boolean', short: 'v', description: 'Mirror the sanitized log to stderr.' },
  notify:  { type: 'boolean', description: 'Show a macOS notification with the outcome.' },
};

const version = () => JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version;

const optionLines = (options) => Object.entries(options)
  .map(([name, spec]) => `  ${spec.short ? `-${spec.short}, ` : '    '}--${name}${spec.type === 'string' ? ' <value>' : ''}`.padEnd(34) + (spec.description ?? ''));

/**
 * Top-level help text.
 * @returns {string}
 */
export function rootHelp() {
  const width = Math.max(...COMMANDS.map((c) => c.name.length));
  return [
    `sheet-tools ${version()} — import CSVs into Google Sheets and standardize their formatting`,
    '',
    'Usage: sheet-tools <command> [options]',
    '',
    'Commands:',
    ...COMMANDS.map((c) => `  ${c.name.padEnd(width + 2)}${c.summary}`),
    '',
    'Global options:',
    ...optionLines(GLOBAL_OPTIONS),
    '',
    'Run `sheet-tools <command> --help` for details.',
    'Exit codes: 0 ok, 1 error, 2 usage, 3 config, 4 auth, 5 invalid input, 6 Google API,',
    '7 confirmation needed, 8 environment.',
  ].join('\n');
}

/**
 * Help text for one command.
 * @param {typeof COMMANDS[number]} command
 * @returns {string}
 */
export function commandHelp(command) {
  return [command.summary, '', `Usage: ${command.usage}`, '', 'Options:', ...optionLines({ ...command.options, ...GLOBAL_OPTIONS })].join('\n');
}

/**
 * Resolve the command named by the leading arguments (one or two words).
 * @param {string[]} args
 * @returns {{command: typeof COMMANDS[number], rest: string[]} | null}
 */
export function resolveCommand(args) {
  const two = args.length >= 2 ? COMMANDS.find((c) => c.name === `${args[0]} ${args[1]}`) : undefined;
  if (two) return { command: two, rest: args.slice(2) };
  const one = COMMANDS.find((c) => c.name === args[0]);
  return one ? { command: one, rest: args.slice(1) } : null;
}

/**
 * CLI entry point. Never throws; returns the process exit code.
 * @param {string[]} argv Arguments after `node script`.
 * @param {object} [options]
 * @param {NodeJS.ProcessEnv} [options.env]
 * @param {string} [options.platform]
 * @param {object} [options.overrides] Dependency overrides for tests.
 * @returns {Promise<number>}
 */
export async function main(argv, { env = process.env, platform = process.platform, overrides = {} } = {}) {
  const out = overrides.stdout ?? ((text) => process.stdout.write(`${text}\n`));
  const err = overrides.stderr ?? ((text) => process.stderr.write(`${text}\n`));
  let wantsNotify = false;
  const doNotify = (message) => (wantsNotify ? notify('Sheet Tools', message, { platform, runner: overrides.runner }) : undefined);

  try {
    if (argv.length === 0 || argv[0] === 'help' || argv[0] === '--help' || argv[0] === '-h') { out(rootHelp()); return ExitCode.OK; }
    if (argv[0] === '--version') { out(version()); return ExitCode.OK; }

    const resolved = resolveCommand(argv);
    if (!resolved) throw new UsageError(`Unknown command "${argv[0]}".`);
    const { command, rest } = resolved;

    let parsed;
    try {
      parsed = parseArgs({ args: rest, options: { ...command.options, ...GLOBAL_OPTIONS }, allowPositionals: true, strict: true });
    } catch (parseError) {
      throw new UsageError(parseError.message, { hint: `Run \`sheet-tools ${command.name} --help\`.` });
    }
    if (parsed.values.help) { out(commandHelp(command)); return ExitCode.OK; }
    wantsNotify = Boolean(parsed.values.notify);

    const ctx = await createContext({
      env, platform, verbose: parsed.values.verbose, overrides: { stdout: out, stderr: err, ...overrides },
    });
    const result = await command.run(ctx, parsed);
    const exitCode = result?.exitCode ?? ExitCode.OK;
    await doNotify(exitCode === ExitCode.OK ? (result?.summary ?? 'Done.') : `Failed: ${result?.summary ?? 'see terminal output'}`);
    return exitCode;
  } catch (error) {
    err(formatError(error));
    await doNotify(`Failed: ${error instanceof Error ? error.message.split('\n')[0] : 'unexpected error'}`);
    return exitCodeFor(error);
  }
}
