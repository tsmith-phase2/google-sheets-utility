import { test } from 'node:test';
import assert   from 'node:assert/strict';
import fs       from 'node:fs/promises';
import os       from 'node:os';
import path     from 'node:path';
import { loadConfig } from '../src/config/index.js';
import { DEFAULT_CONFIG } from '../src/config/defaults.js';
import { ConfigError }    from '../src/utils/errors.js';

const withEnv = async (fn) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cfg-'));
  try { return await fn({ SHEET_TOOLS_CONFIG_DIR: dir }, dir); } finally { await fs.rm(dir, { recursive: true, force: true }); }
};

test('defaults match the specification', async () => {
  await withEnv(async (env) => {
    const { config, exists } = await loadConfig(env);
    assert.equal(exists, false);
    assert.deepEqual(config, DEFAULT_CONFIG);
    assert.equal(config.spreadsheet.fontFamily, 'Roboto Mono');
    assert.equal(config.import.valueInputOption, 'RAW');
  });
});

test('user overrides deep-merge over defaults', async () => {
  await withEnv(async (env, dir) => {
    await fs.writeFile(path.join(dir, 'config.json'), JSON.stringify({ spreadsheet: { fontSize: 12, alternatingColors: { headerColor: '#CCCCCC' } } }));
    const { config } = await loadConfig(env);
    assert.equal(config.spreadsheet.fontSize, 12);
    assert.equal(config.spreadsheet.alternatingColors.headerColor, '#CCCCCC');
    assert.equal(config.spreadsheet.alternatingColors.firstBandColor, '#FFFFFF');
    assert.equal(config.spreadsheet.fontFamily, 'Roboto Mono');
  });
});

test('invalid values, unknown keys and credential-like keys are rejected', async () => {
  await withEnv(async (env, dir) => {
    const write = (obj) => fs.writeFile(path.join(dir, 'config.json'), JSON.stringify(obj));
    for (const bad of [
      { spreadsheet: { fontSize: 'big' } },
      { spreadsheet: { fontSize: 0 } },
      { spreadsheet: { alternatingColors: { headerColor: 'red' } } },
      { import: { valueInputOption: 'USER_ENTERED' } },
      { drive: { destinationFolderId: 'abcdefghijk' } },
      { macos: { browser: 'Chrome; rm -rf /' } },
      { nonsense: true },
      { spreadsheet: { unknown: 1 } },
      { auth: { refresh_token: 'abc' } },
      { oauth: { client_secret: 'abc' } },
    ]) {
      await write(bad);
      await assert.rejects(loadConfig(env), ConfigError, JSON.stringify(bad));
    }
  });
});

test('malformed JSON gives an actionable error naming the file', async () => {
  await withEnv(async (env, dir) => {
    await fs.writeFile(path.join(dir, 'config.json'), '{ nope');
    await assert.rejects(loadConfig(env), /invalid JSON/);
  });
});
