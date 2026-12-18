import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { test } from 'node:test';
import { mintAppToken } from './mint-app-token.ts';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

async function withMint(responses: unknown[], run: () => Promise<void>): Promise<void> {
  const savedEnv = { ...process.env };
  const savedFetch = globalThis.fetch;
  process.env.APP_ID = '1';
  process.env.APP_PRIVATE_KEY = pem;
  process.env.GITHUB_REPOSITORY = 'toon-protocol/toon-plugins';
  let i = 0;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify(responses[i++]), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })) as typeof fetch;
  try {
    await run();
  } finally {
    process.env = savedEnv;
    globalThis.fetch = savedFetch;
  }
}

test('a non-positive or fractional installation id is refused before minting', async () => {
  for (const id of [0, -1, 1.5]) {
    await withMint([{ id }], async () => {
      await assert.rejects(mintAppToken(), /no installation id/);
    });
  }
});

test('a whitespace-only minted token is refused, not staged as a credential', async () => {
  await withMint(
    [{ id: 42 }, { token: '   ', repositories: [{ full_name: 'toon-protocol/toon-plugins' }] }],
    async () => {
      await assert.rejects(mintAppToken(), /no `token` field/);
    }
  );
});
