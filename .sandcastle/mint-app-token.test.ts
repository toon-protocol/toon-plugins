import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { test } from 'node:test';
import { mintAppToken } from './mint-app-token.ts';

/** A throwaway App keypair: `appJwt` needs a real RSA key to sign with. */
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const APP_PRIVATE_KEY = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

const ENV_KEYS = ['APP_ID', 'APP_PRIVATE_KEY', 'GH_TOKEN', 'GITHUB_REPOSITORY'] as const;

/** Run `fn` with the App credentials set and `fetch` stubbed, restoring both after. */
async function withMintEnv<T>(
  fetchImpl: typeof fetch,
  fn: () => Promise<T>,
): Promise<T> {
  const savedEnv = new Map(ENV_KEYS.map((k) => [k, process.env[k]]));
  const savedFetch = globalThis.fetch;
  process.env.APP_ID = '12345';
  process.env.APP_PRIVATE_KEY = APP_PRIVATE_KEY;
  process.env.GITHUB_REPOSITORY = 'toon-protocol/toon-plugins';
  delete process.env.GH_TOKEN;
  globalThis.fetch = fetchImpl;
  try {
    return await fn();
  } finally {
    for (const key of ENV_KEYS) {
      const value = savedEnv.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    globalThis.fetch = savedFetch;
  }
}

/** A fetch that never answers, but rejects when its signal aborts, like the real one. */
const hangingFetch = (async (_url: string, init?: { signal?: AbortSignal }) => {
  await new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(init.signal!.reason), { once: true });
  });
  throw new Error('unreachable');
}) as typeof fetch;

test('a stalled GitHub API call fails promptly, naming the method and path', async () => {
  const started = Date.now();
  await assert.rejects(
    () => withMintEnv(hangingFetch, () => mintAppToken({ timeoutMs: 50 })),
    (error: Error) => {
      assert.match(error.message, /GitHub API GET \/repos\/toon-protocol\/toon-plugins\/installation/);
      assert.match(error.message, /timed out after 50ms/);
      return true;
    },
  );
  assert.ok(Date.now() - started < 5000, 'minting hung instead of timing out');
});

test('a healthy mint still returns the scoped installation token', async () => {
  const calls: string[] = [];
  const okFetch = (async (url: string) => {
    calls.push(url);
    const installation = url.endsWith('/installation');
    return {
      ok: true,
      json: async () =>
        installation
          ? { id: 7 }
          : { token: 'ghs_test', repositories: [{ full_name: 'toon-protocol/toon-plugins' }] },
    };
  }) as typeof fetch;
  const minted = await withMintEnv(okFetch, () => mintAppToken({ timeoutMs: 5000 }));
  assert.deepEqual(minted, { token: 'ghs_test', source: 'app' });
  assert.deepEqual(calls, [
    'https://api.github.com/repos/toon-protocol/toon-plugins/installation',
    'https://api.github.com/app/installations/7/access_tokens',
  ]);
});

test('without App credentials it still falls back to the ambient token, with no fetch', async () => {
  const saved = { appId: process.env.APP_ID, key: process.env.APP_PRIVATE_KEY };
  delete process.env.APP_ID;
  delete process.env.APP_PRIVATE_KEY;
  process.env.GH_TOKEN = 'ambient-token';
  const fetchThatMustNotRun = (() => {
    throw new Error('fetch must not run on the ambient path');
  }) as typeof fetch;
  const savedFetch = globalThis.fetch;
  globalThis.fetch = fetchThatMustNotRun;
  try {
    assert.deepEqual(await mintAppToken(), { token: 'ambient-token', source: 'ambient' });
  } finally {
    if (saved.appId === undefined) delete process.env.APP_ID;
    else process.env.APP_ID = saved.appId;
    if (saved.key === undefined) delete process.env.APP_PRIVATE_KEY;
    else process.env.APP_PRIVATE_KEY = saved.key;
    delete process.env.GH_TOKEN;
    globalThis.fetch = savedFetch;
  }
});
