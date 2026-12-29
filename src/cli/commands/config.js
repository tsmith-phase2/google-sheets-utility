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
  summary: 'Print the location of the user config file (create it to override defaults).',
  usage:   'sheet-tools config path',
  options: {},
  async run(ctx) {
    ctx.stdout(ctx.configFile);
    return { exitCode: 0, summary: ctx.configFile };
  },
};
