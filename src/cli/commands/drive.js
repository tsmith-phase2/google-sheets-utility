import { setConfigValue } from '../../config/index.js';
import { UsageError }     from '../../utils/errors.js';

export const driveCreateFolderCommand = {
  name:    'drive create-folder',
  summary: 'Create a Drive folder owned by this tool, for use as the import destination.',
  usage:   'sheet-tools drive create-folder [--set] <name>',
  options: { set: { type: 'boolean', description: 'Also save it as drive.destinationFolderId.' } },
  async run(ctx, { values, positionals }) {
    if (positionals.length !== 1 || !positionals[0].trim()) throw new UsageError('Specify the folder name.');
    const drive  = await ctx.drive('import');
    const folder = await drive.createFolder(positionals[0].trim());
    ctx.stdout(`✔ Created folder: ${folder.url}\n  ID: ${folder.id}`);
    if (values.set) {
      await setConfigValue('drive.destinationFolderId', folder.id, ctx.env);
      ctx.stdout('  Saved as drive.destinationFolderId.');
    } else {
      ctx.stdout(`  Use it with: sheet-tools config set drive.destinationFolderId ${folder.id}`);
    }
    return { exitCode: 0, summary: 'Folder created.' };
  },
};
