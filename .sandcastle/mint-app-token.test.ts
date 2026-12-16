import assert from 'node:assert/strict';
import test from 'node:test';
import { mintAppToken } from './mint-app-token.ts';

async function withEnv(env: Record<string, string | undefined>, run: () => Promise<void>) {
  const saved = { ...process.env };
  for (const key of ['APP_ID', 'APP_PRIVATE_KEY', 'GH_TOKEN']) delete process.env[key];
  Object.assign(process.env, env);
  try {
    await run();
  } finally {
    process.env = saved;
  }
}

test('half-configured App credentials are an error, not a fallback to GH_TOKEN', async () => {
  await withEnv({ APP_ID: '123', GH_TOKEN: 'ambient' }, async () => {
    await assert.rejects(mintAppToken(), /APP_ID and APP_PRIVATE_KEY must be set together/);
  });
  await withEnv({ APP_PRIVATE_KEY: 'pem', GH_TOKEN: 'ambient' }, async () => {
    await assert.rejects(mintAppToken(), /APP_ID and APP_PRIVATE_KEY must be set together/);
  });
  await withEnv({ APP_ID: '123', APP_PRIVATE_KEY: '   ', GH_TOKEN: 'ambient' }, async () => {
    await assert.rejects(mintAppToken(), /APP_ID and APP_PRIVATE_KEY must be set together/);
  });
});

test('neither App credential set still falls back to the ambient token', async () => {
  await withEnv({ GH_TOKEN: 'ambient' }, async () => {
    assert.deepEqual(await mintAppToken(), { token: 'ambient', source: 'ambient' });
  });
});
