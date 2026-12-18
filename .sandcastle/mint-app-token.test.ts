import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mintAppToken } from './mint-app-token.ts';

const KEYS = ['APP_ID', 'APP_PRIVATE_KEY', 'GH_TOKEN', 'GITHUB_REPOSITORY'] as const;

async function withEnv(env: Record<string, string>, run: () => Promise<void>): Promise<void> {
  const saved = KEYS.map((key) => [key, process.env[key]] as const);
  for (const key of KEYS) delete process.env[key];
  Object.assign(process.env, env);
  try {
    await run();
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test('a whitespace-only APP_PRIVATE_KEY is absent, so the ambient token is used', async () => {
  await withEnv({ APP_ID: '123', APP_PRIVATE_KEY: '  \n ', GH_TOKEN: 'ambient' }, async () => {
    assert.deepEqual(await mintAppToken(), { token: 'ambient', source: 'ambient' });
  });
});

test('a GITHUB_REPOSITORY that is not owner/repo is refused before signing', async () => {
  await withEnv(
    { APP_ID: '123', APP_PRIVATE_KEY: 'not-a-pem', GITHUB_REPOSITORY: 'just-a-name' },
    async () => {
      await assert.rejects(mintAppToken(), /owner\/repo/);
    }
  );
});
