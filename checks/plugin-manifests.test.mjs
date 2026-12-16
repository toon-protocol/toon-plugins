import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { pluginManifestProblems } from './plugin-manifests.mjs';

/** A repository holding `files` (path → text), as a directory. */
function repo(files) {
  const root = mkdtempSync(join(tmpdir(), 'plugin-manifests-'));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

const marketplace = (plugins) => JSON.stringify({ name: 'toon', plugins });
const manifest = (name) => JSON.stringify({ name });

test('an entry whose name matches its plugin.json, and a pinned github source, pass', () => {
  const root = repo({
    '.claude-plugin/marketplace.json': marketplace([
      { name: 'toon-cli', source: './plugins/toon-cli' },
      {
        name: 'toon-spinner',
        source: {
          source: 'github',
          repo: 'toon-protocol/toon-spinner',
          sha: 'aed3845eb47f93e89862708ee9e9ec7c65175f11',
        },
      },
    ]),
    'plugins/toon-cli/.claude-plugin/plugin.json': manifest('toon-cli'),
  });

  assert.deepEqual(pluginManifestProblems(root), []);
});

test('an entry renamed without renaming its plugin.json fails', () => {
  const root = repo({
    '.claude-plugin/marketplace.json': marketplace([
      { name: 'toon-cli-renamed', source: './plugins/toon-cli' },
    ]),
    'plugins/toon-cli/.claude-plugin/plugin.json': manifest('toon-cli'),
  });

  const problems = pluginManifestProblems(root);

  assert.equal(problems.length, 1);
  assert.match(problems[0], /names the plugin `toon-cli`/);
  assert.match(problems[0], /lists it as `toon-cli-renamed`/);
});

test('an entry whose source directory does not exist fails', () => {
  const root = repo({
    '.claude-plugin/marketplace.json': marketplace([
      { name: 'toon-gone', source: './plugins/toon-gone' },
    ]),
  });

  const problems = pluginManifestProblems(root);

  assert.equal(problems.length, 1);
  assert.match(problems[0], /`toon-gone` has source `\.\/plugins\/toon-gone`/);
  assert.match(problems[0], /not a directory/);
});

test('a plugin directory no entry lists, and a name listed twice, fail', () => {
  const root = repo({
    '.claude-plugin/marketplace.json': marketplace([
      { name: 'toon-cli', source: './plugins/toon-cli' },
      { name: 'toon-cli', source: './plugins/toon-cli' },
    ]),
    'plugins/toon-cli/.claude-plugin/plugin.json': manifest('toon-cli'),
    'plugins/toon-new/.claude-plugin/plugin.json': manifest('toon-new'),
  });

  const problems = pluginManifestProblems(root);

  assert.equal(problems.length, 2);
  assert.match(problems.join('\n'), /`toon-cli` is listed more than once/);
  assert.match(problems.join('\n'), /plugins\/toon-new: carries a plugin\.json but no marketplace entry/);
});

test('a marketplace.json that is not valid JSON is a problem, not a crash', () => {
  const root = repo({ '.claude-plugin/marketplace.json': '{ not json' });

  const problems = pluginManifestProblems(root);

  assert.equal(problems.length, 1);
  assert.match(problems[0], /marketplace\.json: not valid JSON/);
});

test('this repository\'s marketplace entries all name plugins that exist', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');

  assert.deepEqual(pluginManifestProblems(root), []);
});
