import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { test } from 'node:test';

import { mintAppToken } from './mint-app-token.ts';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const PEM = String(privateKey.export({ type: 'pkcs8', format: 'pem' }));

/** Mint against a stubbed GitHub that grants `permissions` for this repository. */
async function mintGranting(permissions: Record<string, string>) {
  const saved = { ...process.env };
  const realFetch = globalThis.fetch;
  process.env.APP_ID = '12345';
  process.env.APP_PRIVATE_KEY = PEM;
  process.env.GITHUB_REPOSITORY = 'toon-protocol/toon-plugins';
  let call = 0;
  globalThis.fetch = (async () => {
    call += 1;
    const body =
      call === 1
        ? { id: 42 }
        : {
            token: 'ghs_example',
            permissions,
            repositories: [{ full_name: 'toon-protocol/toon-plugins' }],
          };
    return {
      ok: true,
      status: 201,
      statusText: 'Created',
      json: async () => body,
      text: async () => JSON.stringify(body),
    } as unknown as Response;
  }) as typeof fetch;
  try {
    return await mintAppToken();
  } finally {
    globalThis.fetch = realFetch;
    process.env = saved;
  }
}

test('a token granted exactly the requested permissions, plus metadata read, is used', async () => {
  const minted = await mintGranting({
    contents: 'write',
    pull_requests: 'write',
    issues: 'write',
    metadata: 'read',
  });

  assert.equal(minted.source, 'app');
  assert.equal(minted.token, 'ghs_example');
});

test('a token granted a permission nobody requested is refused, not staged in the sandbox', async () => {
  await assert.rejects(
    mintGranting({
      contents: 'write',
      pull_requests: 'write',
      issues: 'write',
      metadata: 'read',
      administration: 'write',
    }),
    /wrong permissions: administration: write was not requested/
  );
});

test('a token granted less than the runner needs is refused at mint time, not at the push', async () => {
  await assert.rejects(
    mintGranting({ contents: 'read', pull_requests: 'write', metadata: 'read' }),
    /wrong permissions: contents is read, not write; issues is absent, not write/
  );
});
