import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

// The redaction step lives as inline Python in agent-implement.yml. The test
// extracts that exact block and runs it, so the test covers the code the
// workflow runs instead of a copy of it. Point REDACT_WORKFLOW_PATH at
// another copy of the workflow to check that copy instead.
const workflowPath =
  process.env.REDACT_WORKFLOW_PATH ??
  join(dirname(fileURLToPath(import.meta.url)), '..', '.github', 'workflows', 'agent-implement.yml');

/** The redaction script, extracted and dedented from the workflow file. */
function redactionScript() {
  const yaml = readFileSync(workflowPath, 'utf-8');
  const match = yaml.match(/python3 - <<'PY'\n(.*?)\n\s+PY\n/s);
  assert.ok(match, `no redaction block in ${workflowPath}`);
  const lines = match[1].split('\n');
  const indent = Math.min(...lines.filter((l) => l.trim()).map((l) => l.length - l.trimStart().length));
  return lines.map((l) => l.slice(indent)).join('\n') + '\n';
}

/**
 * A fake agent workspace: `.sandcastle/logs/` with a regular log file, a
 * symlinked log file pointing outside the logs, and a symlinked directory
 * pointing outside the logs — plus an outside file each link targets.
 * Returns the paths and the original outside contents.
 */
function workspace() {
  const root = mkdtempSync(join(tmpdir(), 'redact-agent-logs-'));
  const logs = join(root, '.sandcastle', 'logs');
  const outside = join(root, 'outside');
  mkdirSync(logs, { recursive: true });
  mkdirSync(join(outside, 'sub'), { recursive: true });
  const fakeToken = 'ghp_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
  const fakeExact = 'fake-gh-token-12345678';
  writeFileSync(join(logs, 'regular.log'), `agent log\ntoken ${fakeToken} and ${fakeExact}\n`);
  writeFileSync(
    join(outside, 'secret.txt'),
    `OUTSIDE SECRET ${fakeToken} keep-me\n`,
  );
  writeFileSync(
    join(outside, 'sub', 'nested.log'),
    `DIR OUTSIDE ${fakeToken} keep-me\n`,
  );
  symlinkSync(join(outside, 'secret.txt'), join(logs, 'link.log'));
  symlinkSync(join(outside, 'sub'), join(logs, 'linkdir'));
  return { root, logs, outside, fakeToken, fakeExact };
}

/** Run the workflow's redaction script with `cwd` as the workspace root. */
function runRedaction(root, fakeExact) {
  const script = join(root, 'redact.py');
  writeFileSync(script, redactionScript());
  const result = spawnSync('python3', [script], {
    cwd: root,
    encoding: 'utf-8',
    env: {
      ...process.env,
      GH_TOKEN: fakeExact,
      SANDBOX_GH_TOKEN: 'fake-sandbox-12345678',
      CLAUDE_CODE_OAUTH_TOKEN: 'fake-claude-12345678',
      APP_PRIVATE_KEY: 'fake-app-key-12345678',
    },
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return result.stdout;
}

test('redaction redacts a regular log file but never rewrites through a symlink', () => {
  const { root, logs, outside, fakeToken, fakeExact } = workspace();
  const outsideBefore = readFileSync(join(outside, 'secret.txt'), 'utf-8');
  const nestedBefore = readFileSync(join(outside, 'sub', 'nested.log'), 'utf-8');

  const stdout = runRedaction(root, fakeExact);
  assert.match(stdout, /Files modified: 1/);

  const regular = readFileSync(join(logs, 'regular.log'), 'utf-8');
  assert.ok(!regular.includes(fakeToken), 'regular log still holds the token pattern');
  assert.ok(!regular.includes(fakeExact), 'regular log still holds the exact secret');
  assert.ok(regular.includes('***REDACTED***'), 'regular log was not redacted');

  assert.equal(
    readFileSync(join(outside, 'secret.txt'), 'utf-8'),
    outsideBefore,
    'file outside the log roots was rewritten through the symlinked log file',
  );
  assert.equal(
    readFileSync(join(outside, 'sub', 'nested.log'), 'utf-8'),
    nestedBefore,
    'file outside the log roots was rewritten through the symlinked log directory',
  );
  assert.ok(lstatSync(join(logs, 'link.log')).isSymbolicLink(), 'symlinked log file was replaced');
  assert.equal(readlinkSync(join(logs, 'link.log')), join(outside, 'secret.txt'));
});
