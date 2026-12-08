import assert from 'node:assert/strict';
import { test } from 'node:test';

import { mintAppToken } from './mint-app-token.ts';

/** Run `fn` with `env` overlaid on process.env, restored afterwards. */
async function withEnv(env: Record<string, string | undefined>, fn: () => Promise<void>) {
  const saved: Record<string, string | undefined> = {};
  for (const key of Object.keys(env)) {
    saved[key] = process.env[key];
    if (env[key] === undefined) delete process.env[key];
    else process.env[key] = env[key];
  }
  try {
    await fn();
  } finally {
    for (const key of Object.keys(env)) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
}

test('a whitespace-only private key falls back to the ambient token (#140)', async () => {
  await withEnv({ APP_ID: '123', APP_PRIVATE_KEY: '   ', GH_TOKEN: 'ambient-token' }, async () => {
    assert.deepEqual(await mintAppToken(), { token: 'ambient-token', source: 'ambient' });
  });
});

test('no App credentials and no ambient token is a clear error, not a signing error', async () => {
  await withEnv({ APP_ID: undefined, APP_PRIVATE_KEY: undefined, GH_TOKEN: undefined }, async () => {
    await assert.rejects(mintAppToken(), /Cannot obtain a GitHub credential/);
  });
});
