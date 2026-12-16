import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mintAppToken } from './mint-app-token.ts';

// A repository name that is not exactly `owner/repo` is refused before any
// JWT is signed or any API call is made, so a dummy key is enough here: the
// old code interpolated the value into `/repos/<value>/installation` and
// scoped the minted token to whatever followed the first slash.
for (const bad of ['foo', 'a/b/c', '../..', 'owner/', '/repo', 'own er/repo']) {
  test(`mintAppToken refuses GITHUB_REPOSITORY=${JSON.stringify(bad)}`, async () => {
    const saved = { ...process.env };
    process.env.GITHUB_REPOSITORY = bad;
    process.env.APP_ID = '1';
    process.env.APP_PRIVATE_KEY = 'not-a-key';
    try {
      await assert.rejects(mintAppToken(), /Unexpected repository name/);
    } finally {
      process.env = saved;
    }
  });
}

test('the ambient fallback does not need a repository name', async () => {
  const saved = { ...process.env };
  delete process.env.APP_ID;
  delete process.env.APP_PRIVATE_KEY;
  process.env.GITHUB_REPOSITORY = 'foo';
  process.env.GH_TOKEN = 'ambient-token';
  try {
    assert.deepEqual(await mintAppToken(), { token: 'ambient-token', source: 'ambient' });
  } finally {
    process.env = saved;
  }
});
