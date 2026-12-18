import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { installMacos, uninstallMacos, macosStatus, resolveNodePath, LAUNCHERS } from '../../macos/installer.js';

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
  summary: 'Create launcher scripts for Shortcuts and the Finder Quick Action.',
  usage:   'sheet-tools macos install [--no-quick-action]',
  options: {
    ...sharedOptions,
    'no-quick-action': { type: 'boolean', description: 'Only write the launcher scripts.' },
    node:              { type: 'string',  description: 'Node binary to embed (default: auto-detected stable path).' },
  },
  async run(ctx, { values }) {
    const result = await installMacos({
      ...dirs(ctx, values), node: await resolveNodePath({ override: values.node }), entry: ENTRY,
      quickAction: !values['no-quick-action'], refreshServices: ctx.platform === 'darwin', runner: ctx.runner,
    });
    ctx.stdout('Launchers (use these in the Shortcuts "Run Shell Script" action):');
    LAUNCHERS.forEach((launcher, index) => ctx.stdout(`  ${launcher.shortcut.padEnd(30)} ${result.launchers[index]}`));
    if (result.quickAction) ctx.stdout(`Finder Quick Action: ${result.quickAction}`);
    ctx.stdout('Next: follow docs/MACOS_SETUP.md to create the three Shortcuts and assign keyboard shortcuts.');
    return { exitCode: 0, summary: 'macOS integration installed.' };
  },
};

export const macosUninstallCommand = {
  name:    'macos uninstall',
  summary: 'Remove launcher scripts and the Finder Quick Action.',
  usage:   'sheet-tools macos uninstall',
  options: sharedOptions,
  async run(ctx, { values }) {
    const removed = await uninstallMacos({ ...dirs(ctx, values), refreshServices: ctx.platform === 'darwin', runner: ctx.runner });
    ctx.stdout(removed.length ? `Removed:\n  ${removed.join('\n  ')}` : 'Nothing to remove.');
    ctx.stdout('Shortcuts you created in the Shortcuts app must be deleted there manually.');
    return { exitCode: 0, summary: 'macOS integration removed.' };
  },
};

export const macosStatusCommand = {
  name:    'macos status',
  summary: 'Show which launchers and Quick Action are installed.',
  usage:   'sheet-tools macos status',
  options: sharedOptions,
  async run(ctx, { values }) {
    const status = await macosStatus(dirs(ctx, values));
    for (const [name, present] of Object.entries(status.launchers)) ctx.stdout(`${present ? '✔' : '✖'} launcher ${name}`);
    ctx.stdout(`${status.quickAction ? '✔' : '✖'} Finder Quick Action`);
    return { exitCode: 0, summary: 'Status shown.' };
  },
};
