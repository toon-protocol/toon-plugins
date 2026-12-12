import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { test } from 'node:test';
import { mintAppToken } from './mint-app-token.ts';

test('mintAppToken rejects promptly when the GitHub API connection hangs', async () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const savedEnv = { ...process.env };
  process.env.APP_ID = '12345';
  process.env.APP_PRIVATE_KEY = privateKey
    .export({ type: 'pkcs8', format: 'pem' })
    .toString();
  process.env.GITHUB_REPOSITORY = 'toon-protocol/toon-plugins';
  delete process.env.GH_TOKEN;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = ((_input: unknown, init?: RequestInit) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () =>
        reject(init.signal?.reason),
      );
    })) as typeof fetch;
  try {
    await assert.rejects(mintAppToken(50));
  } finally {
    globalThis.fetch = originalFetch;
    process.env = savedEnv;
  }
});
