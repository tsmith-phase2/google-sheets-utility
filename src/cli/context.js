import os     from 'node:os';
import path   from 'node:path';
import { createInterface } from 'node:readline/promises';
import { loadConfig }        from '../config/index.js';
import { KeychainStore }     from '../auth/secret-store.js';
import { OAuthManager }      from '../auth/oauth.js';
import { createLogger }      from '../utils/logger.js';
import { stateDir as resolveStateDir, binDir as resolveBinDir } from '../utils/paths.js';
import { GoogleApiClient }   from '../google/http.js';
import { SheetsApi }         from '../google/sheets.js';
import { DriveApi }          from '../google/drive.js';
import { ImportLedger }      from '../services/ledger.js';
import { run }               from '../utils/process.js';

/**
 * @typedef {object} Context
 * @property {NodeJS.ProcessEnv} env
 * @property {string} platform
 * @property {object} config
 * @property {string} configFile
 * @property {boolean} configExists
 * @property {import('../utils/logger.js').Logger} log
 * @property {import('../auth/secret-store.js').SecretStore} store
 * @property {OAuthManager} oauth
 * @property {ImportLedger} ledger
 * @property {string} stateDir
 * @property {string} binDir
 * @property {string} servicesDir
 * @property {typeof run} runner
 * @property {typeof fetch} fetch
 * @property {boolean} interactive
 * @property {(text: string) => void} stdout
 * @property {(text: string) => void} stderr
 * @property {(profile: string) => Promise<SheetsApi>} sheets
 * @property {(profile: string) => Promise<DriveApi>} drive
 * @property {(question: string) => Promise<boolean>} confirm
 */

/**
 * Build the dependency container shared by all commands. Everything with side effects can be
 * replaced through `overrides`, which is how tests run the real command code against fakes.
 * @param {object} [options]
 * @param {NodeJS.ProcessEnv} [options.env]
 * @param {string} [options.platform]
 * @param {boolean} [options.verbose]
 * @param {Partial<Context> & {fetchImpl?: typeof fetch, sleep?: Function, baseUrls?: object}} [options.overrides]
 * @returns {Promise<Context>}
 */
export async function createContext({ env = process.env, platform = process.platform, verbose = false, overrides = {} } = {}) {
  const loaded   = await loadConfig(env);
  const stateDir = resolveStateDir(env);
  const log      = overrides.log ?? createLogger({
    level:  env.SHEET_TOOLS_LOG_LEVEL ?? (verbose ? 'debug' : 'info'),
    file:   path.join(stateDir, 'sheet-tools.log'),
    stream: verbose ? process.stderr : undefined,
  });
  const store  = overrides.store ?? new KeychainStore({ service: env.SHEET_TOOLS_KEYCHAIN_SERVICE || undefined, platform });
  const oauth  = new OAuthManager({ store, log, fetchImpl: overrides.fetchImpl ?? fetch });
  const stdout = overrides.stdout ?? ((text) => process.stdout.write(`${text}\n`));
  const stderr = overrides.stderr ?? ((text) => process.stderr.write(`${text}\n`));
  const interactive = overrides.interactive ?? Boolean(process.stdin.isTTY && process.stdout.isTTY);

  const client = (profile) => new GoogleApiClient({
    getToken:  (opts) => oauth.getAccessToken(profile, opts),
    log,
    fetchImpl: overrides.fetchImpl ?? fetch,
    ...(overrides.sleep    ? { sleep: overrides.sleep }       : {}),
    ...(overrides.baseUrls ? { baseUrls: overrides.baseUrls } : {}),
  });

  return {
    env, platform, log, store, oauth, stateDir, stdout, stderr, interactive,
    fetch:        overrides.fetchImpl ?? fetch,
    config:       loaded.config,
    configFile:   loaded.file,
    configExists: loaded.exists,
    ledger:       overrides.ledger ?? new ImportLedger({ dir: stateDir }),
    binDir:       overrides.binDir ?? resolveBinDir(env),
    servicesDir:  overrides.servicesDir ?? path.join(os.homedir(), 'Library', 'Services'),
    runner:       overrides.runner ?? run,
    sheets:       async (profile) => new SheetsApi(client(profile)),
    drive:        async (profile) => new DriveApi(client(profile)),
    confirm:      overrides.confirm ?? (async (question) => {
      const rl = createInterface({ input: process.stdin, output: process.stderr });
      try {
        return /^y(es)?$/i.test((await rl.question(`${question} [y/N] `)).trim());
      } finally {
        rl.close();
      }
    }),
  };
}
