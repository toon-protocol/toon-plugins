import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mintAppToken } from './mint-app-token.ts';

test('a whitespace-only APP_PRIVATE_KEY is absent, so the ambient token is used', async () => {
  const saved = { ...process.env };
  process.env.APP_ID = '123';
  process.env.APP_PRIVATE_KEY = '   \n  ';
  process.env.GH_TOKEN = 'ambient-token';
  try {
    assert.deepEqual(await mintAppToken(), { token: 'ambient-token', source: 'ambient' });
  } finally {
    process.env = saved;
  }
});

test('a whitespace-only APP_PRIVATE_KEY with no ambient token fails with the clear error', async () => {
  const saved = { ...process.env };
  process.env.APP_ID = '123';
  process.env.APP_PRIVATE_KEY = '  ';
  delete process.env.GH_TOKEN;
  try {
    await assert.rejects(mintAppToken(), /APP_ID\/APP_PRIVATE_KEY are unset/);
  } finally {
    process.env = saved;
  }
});
