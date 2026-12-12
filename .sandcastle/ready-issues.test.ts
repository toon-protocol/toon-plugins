import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const TSX = join(HERE, 'node_modules', '.bin', 'tsx');
const SCRIPT = join(HERE, 'ready-issues.ts');

// A stub `gh` answering from a scenario JSON file, with real `gh` semantics
// for a missing issue: exit 1 with `gh: Not Found (HTTP 404)` on stderr.
const STUB_GH = `#!/usr/bin/env node
import { readFileSync } from 'node:fs';
const scenario = JSON.parse(readFileSync(process.env.STUB_SCENARIO, 'utf8'));
const args = process.argv.slice(2);
const fail = (status, stderr) => { process.stderr.write(stderr); process.exit(status); };
if (args[0] === 'api' && args[1] === 'graphql') {
  const num = args.find((a) => a.startsWith('num='))?.slice(4);
  const issue = scenario.issues[num];
  if (!issue) fail(1, 'gh: Not Found (HTTP 404)\\n');
  process.stdout.write(JSON.stringify(issue));
  process.exit(0);
}
if (args[0] === 'api' && args[1]?.startsWith('repos/')) {
  const n = args[1].split('/').pop();
  if (scenario.blockerError) fail(scenario.blockerError.status, scenario.blockerError.stderr);
  const state = scenario.blockerStates?.[n];
  if (state === 'missing' || state === undefined) fail(1, 'gh: Not Found (HTTP 404)\\n');
  process.stdout.write(state === 'open' ? 'open\\n' : 'closed\\n');
  process.exit(0);
}
if (args[0] === 'pr' && args[1] === 'list') { process.stdout.write('[]'); process.exit(0); }
if (args[0] === 'issue' && args[1] === 'list') {
  process.stdout.write(JSON.stringify(scenario.list));
  process.exit(0);
}
fail(1, 'stub gh: unhandled args ' + JSON.stringify(args) + '\\n');
`;

const issue = (number: number, body: string) => ({
  number,
  state: 'OPEN',
  body,
  labels: { nodes: [{ name: 'ready-for-agent' }] },
  subIssues: { totalCount: 0 },
  blockedBy: { nodes: [] },
});

function runReady(scenario: unknown): { status: number | null; stdout: string; stderr: string } {
  const dir = mkdtempSync(join(tmpdir(), 'ready-issues-'));
  writeFileSync(join(dir, 'gh'), STUB_GH, { mode: 0o755 });
  const scenarioFile = join(dir, 'scenario.json');
  writeFileSync(scenarioFile, JSON.stringify(scenario));
  const res = spawnSync(TSX, [SCRIPT], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${dir}:${process.env.PATH}`,
      STUB_SCENARIO: scenarioFile,
      GITHUB_REPOSITORY: 'toon-protocol/toon-plugins',
    },
  });
  return { status: res.status, stdout: res.stdout, stderr: res.stderr };
}

test('a Blocked by reference to a nonexistent issue skips just that ticket (issues #95, #96)', () => {
  const res = runReady({
    list: [201],
    issues: { 201: issue(201, '## Blocked by\n\n#999999\n') },
    blockerStates: { 999999: 'missing' },
    blockerError: null,
  });
  assert.equal(res.status, 0);
  assert.equal(res.stdout.trim(), '[]');
  assert.match(res.stderr, /#201: skip \(blocked by #999999 \(no such issue\)\)/);
});

test('a missing-blocker ticket does not stop the sweep: later candidates are still selected', () => {
  const res = runReady({
    list: [201, 202],
    issues: {
      201: issue(201, '## Blocked by\n\n#999999\n'),
      202: issue(202, 'A clean ticket.\n'),
    },
    blockerStates: { 999999: 'missing' },
    blockerError: null,
  });
  assert.equal(res.status, 0);
  assert.equal(res.stdout.trim(), '[202]');
});

test('an open blocker still skips and a closed blocker still does not block', () => {
  const res = runReady({
    list: [203, 204],
    issues: {
      203: issue(203, '## Blocked by\n\n#12\n'),
      204: issue(204, '## Blocked by\n\n#13\n'),
    },
    blockerStates: { 12: 'open', 13: 'closed' },
    blockerError: null,
  });
  assert.equal(res.status, 0);
  assert.equal(res.stdout.trim(), '[204]');
  assert.match(res.stderr, /#203: skip \(blocked by #12 \(## Blocked by\)\)/);
});

test('a non-404 lookup failure still aborts the sweep instead of silently dropping tickets', () => {
  const res = runReady({
    list: [201],
    issues: { 201: issue(201, '## Blocked by\n\n#12\n') },
    blockerStates: { 12: 'open' },
    blockerError: { status: 1, stderr: 'gh: HTTP 401: Bad credentials (HTTP 401)\n' },
  });
  assert.notEqual(res.status, 0);
  assert.equal(res.stdout.trim(), '');
});
