import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));

// A stub `gh` that answers the way the real one does, without the network:
// a ready issue (123), a closed issue (124), an open issue without the label
// (125), a second ready issue that arrives on the second search page (126),
// and two numbers that are not issues at all — 152 is a pull request,
// 99999 was never opened — for which the real `gh api graphql` exits 1 with
// "Could not resolve to an Issue with the number of N."
// The `issue list` branch answers as the capped call does: only the first
// page (123), so a sweep that goes back to `gh issue list --limit` fails the
// pagination test instead of silently missing 126.
const STUB = `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args[0] === 'api' && args[1] === 'graphql') {
  if (args.some((a) => a.startsWith('search='))) {
    const after = args.find((a) => a.startsWith('after='))?.slice(6);
    if (after === undefined) {
      console.log(JSON.stringify({ numbers: [123], hasNextPage: true, endCursor: 'cursor-1' }));
    } else if (after === 'cursor-1') {
      console.log(JSON.stringify({ numbers: [126], hasNextPage: false, endCursor: null }));
    } else {
      process.stderr.write('stub gh: unexpected cursor ' + after + '\\\\n');
      process.exit(2);
    }
    process.exit(0);
  }
  const num = args.find((a) => a.startsWith('num='))?.slice(4);
  if (num === '152' || num === '99999') {
    process.stderr.write('gh: Could not resolve to an Issue with the number of ' + num + '.\\n');
    process.exit(1);
  }
  const issue = {
    123: { number: 123, state: 'OPEN', body: '', labels: { nodes: [{ name: 'ready-for-agent' }] }, subIssues: { totalCount: 0 }, blockedBy: { nodes: [] } },
    124: { number: 124, state: 'CLOSED', body: '', labels: { nodes: [{ name: 'ready-for-agent' }] }, subIssues: { totalCount: 0 }, blockedBy: { nodes: [] } },
    125: { number: 125, state: 'OPEN', body: '', labels: { nodes: [] }, subIssues: { totalCount: 0 }, blockedBy: { nodes: [] } },
    126: { number: 126, state: 'OPEN', body: '', labels: { nodes: [{ name: 'ready-for-agent' }] }, subIssues: { totalCount: 0 }, blockedBy: { nodes: [] } },
  }[num];
  if (!issue) {
    process.stderr.write('stub gh: unexpected issue number ' + num + '\\n');
    process.exit(2);
  }
  console.log(JSON.stringify(issue));
  process.exit(0);
}
if (args[0] === 'api' && args[1].startsWith('repos/')) {
  console.log('open');
  process.exit(0);
}
if (args[0] === 'pr' && args[1] === 'list') {
  console.log('[]');
  process.exit(0);
}
if (args[0] === 'issue' && args[1] === 'list') {
  console.log('[123]');
  process.exit(0);
}
process.stderr.write('stub gh: unexpected args ' + JSON.stringify(args) + '\\n');
process.exit(2);
`;

function stubGhDir(): string {
  const stubDir = mkdtempSync(join(tmpdir(), 'ready-issues-stub-gh-'));
  const gh = join(stubDir, 'gh');
  writeFileSync(gh, STUB);
  chmodSync(gh, 0o755);
  return stubDir;
}

function runReady(...args: string[]) {
  const stubDir = stubGhDir();
  const { GITHUB_OUTPUT: _ignored, ...env } = process.env;
  return spawnSync(
    process.execPath,
    ['--import', 'tsx', 'ready-issues.ts', ...args],
    {
      cwd: dir,
      encoding: 'utf8',
      env: {
        ...env,
        PATH: `${stubDir}${delimiter}${process.env.PATH ?? ''}`,
        GITHUB_REPOSITORY: 'toon-protocol/toon-plugins',
      },
    },
  );
}

test('a pull-request number as the direct argument is skipped, not a crash', () => {
  const run = runReady('152');
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout.trim(), '[]');
  assert.match(run.stderr, /#152: skip \(not an issue\)/);
});

test('a number that was never opened is skipped, not a crash', () => {
  const run = runReady('99999');
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout.trim(), '[]');
  assert.match(run.stderr, /#99999: skip \(not an issue\)/);
});

test('a ready issue passed directly is still selected', () => {
  const run = runReady('123');
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout.trim(), '[123]');
  assert.match(run.stderr, /#123: ready/);
});

test('a closed issue passed directly is skipped as not open', () => {
  const run = runReady('124');
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout.trim(), '[]');
  assert.match(run.stderr, /#124: skip \(not open\)/);
});

test('the sweep lists ready issues from every search page (#139)', () => {
  // 126 arrives on the second page; a sweep capped at the first page would miss it.
  const run = runReady();
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout.trim(), '[123,126]');
});
