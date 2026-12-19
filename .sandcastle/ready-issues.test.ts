import assert from 'node:assert/strict';
import { test } from 'node:test';

// ready-issues resolves owner/repo at import; give it a valid value so the import itself
// never shells out to gh, then test the pure resolver it uses.
process.env.GITHUB_REPOSITORY = 'toon-protocol/toon-plugins';
const { repositoryName } = await import('./ready-issues.ts');

test('a blank or whitespace-only GITHUB_REPOSITORY falls back instead of naming a spaces owner', () => {
  assert.equal(repositoryName('   ', () => 'toon-protocol/toon-plugins'), 'toon-protocol/toon-plugins');
  assert.equal(repositoryName('', () => 'toon-protocol/toon-plugins'), 'toon-protocol/toon-plugins');
  assert.equal(repositoryName(undefined, () => 'toon-protocol/toon-plugins'), 'toon-protocol/toon-plugins');
});

test('a padded GITHUB_REPOSITORY is trimmed, and a set one never calls the fallback', () => {
  assert.equal(
    repositoryName('  toon-protocol/toon-plugins  ', () => {
      throw new Error('fallback must not run');
    }),
    'toon-protocol/toon-plugins'
  );
});
