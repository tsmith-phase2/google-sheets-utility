import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installMacos, uninstallMacos, macosStatus, resolveNodePath } from '../../macos/installer.js';

const ENTRY = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'bin', 'sheet-tools.js');

const sharedOptions = {
  'bin-dir':      { type: 'string', description: 'Launcher directory (default: ~/.local/share/sheet-tools/bin).' },
  'services-dir': { type: 'string', description: 'Quick Actions directory (default: ~/Library/Services).' },
};

const dirs = (ctx, values) => ({
  binDir:      values['bin-dir'] ? path.resolve(values['bin-dir']) : ctx.binDir,
  servicesDir: values['services-dir'] ? path.resolve(values['services-dir']) : ctx.servicesDir,
});

export const macosInstallCommand = {
  name:    'macos install',
  summary: 'Create the launcher script and the Finder Quick Action.',
  usage:   'sheet-tools macos install',
  options: {
    ...sharedOptions,
    node:              { type: 'string',  description: 'Node binary to embed (default: auto-detected stable path).' },
  },
  async run(ctx, { values }) {
    const result = await installMacos({
      ...dirs(ctx, values), node: await resolveNodePath({ override: values.node }), entry: ENTRY,
      refreshServices: ctx.platform === 'darwin', runner: ctx.runner,
    });
    ctx.stdout(`Launcher:            ${result.launcher}`);
    ctx.stdout(`Finder Quick Action: ${result.quickAction}`);
    ctx.stdout('Next: see docs/MACOS_SETUP.md to enable it in Finder and assign a keyboard shortcut.');
    return { exitCode: 0, summary: 'macOS integration installed.' };
  },
};

export const macosUninstallCommand = {
  name:    'macos uninstall',
  summary: 'Remove the launcher script and the Finder Quick Action.',
  usage:   'sheet-tools macos uninstall',
  options: sharedOptions,
  async run(ctx, { values }) {
    const removed = await uninstallMacos({ ...dirs(ctx, values), refreshServices: ctx.platform === 'darwin', runner: ctx.runner });
    ctx.stdout(removed.length ? `Removed:\n  ${removed.join('\n  ')}` : 'Nothing to remove.');
    return { exitCode: 0, summary: 'macOS integration removed.' };
  },
};

export const macosStatusCommand = {
  name:    'macos status',
  summary: 'Show whether the launcher and Quick Action are installed.',
  usage:   'sheet-tools macos status',
  options: sharedOptions,
  async run(ctx, { values }) {
    const status = await macosStatus(dirs(ctx, values));
    ctx.stdout(`${status.launcher ? '✔' : '✖'} launcher`);
    ctx.stdout(`${status.quickAction ? '✔' : '✖'} Finder Quick Action`);
    return { exitCode: 0, summary: 'Status shown.' };
  },
};
