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

// A stub `gh` answering from a scenario JSON file, paginating the labels and
// blocked-by connections at `scenario.pageSize` items per page (the real API
// pages at 100; the small page size keeps the fixtures short while still
// exercising the follow-the-cursor loop). A cursor is the index of the next
// page, encoded as `page-<index>`.
const STUB_GH = `#!/usr/bin/env node
import { readFileSync } from 'node:fs';
const scenario = JSON.parse(readFileSync(process.env.STUB_SCENARIO, 'utf8'));
const args = process.argv.slice(2);
const fail = (status, stderr) => { process.stderr.write(stderr); process.exit(status); };
const PAGE = scenario.pageSize ?? 50;
if (args[0] === 'api' && args[1] === 'graphql') {
  const num = args.find((a) => a.startsWith('num='))?.slice(4);
  const issue = scenario.issues[num];
  if (!issue) fail(1, 'gh: Not Found (HTTP 404)\\\\n');
  const after = (name) => args.find((a) => a.startsWith(name + '='))?.slice(name.length + 1);
  const page = (items, cursor) => {
    const start = cursor === undefined ? 0 : Number(cursor.split('-').pop());
    const nodes = items.slice(start, start + PAGE);
    const hasNextPage = start + PAGE < items.length;
    return { nodes, pageInfo: { hasNextPage, endCursor: hasNextPage ? \`page-\${start + PAGE}\` : null } };
  };
  process.stdout.write(JSON.stringify({
    number: Number(num),
    state: 'OPEN',
    body: issue.body ?? '',
    labels: page((issue.labels ?? []).map((name) => ({ name })), after('labelsAfter')),
    subIssues: { totalCount: 0 },
    blockedBy: page(issue.blockedBy ?? [], after('blockedAfter')),
  }));
  process.exit(0);
}
if (args[0] === 'api' && args[1]?.startsWith('repos/')) { process.stdout.write('closed\\\\n'); process.exit(0); }
if (args[0] === 'pr' && args[1] === 'list') { process.stdout.write('[]'); process.exit(0); }
if (args[0] === 'issue' && args[1] === 'list') {
  process.stdout.write(JSON.stringify(scenario.list));
  process.exit(0);
}
fail(1, 'stub gh: unhandled args ' + JSON.stringify(args) + '\\\\n');
`;

const issue = (number: number, labels: string[], blockedBy: { number: number; state: string }[] = []) => ({
  number,
  labels,
  blockedBy,
  body: '',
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

test('a wayfinder label past the first page still keeps the ticket from the factory (#108)', () => {
  const res = runReady({
    pageSize: 2,
    list: [201],
    issues: { 201: issue(201, ['ready-for-agent', 'area-a', 'wayfinder:research']) },
  });
  assert.equal(res.status, 0);
  assert.equal(res.stdout.trim(), '[]');
  assert.match(res.stderr, /#201: skip \(a wayfinder:research ticket, for a human\)/);
});

test('an open blocker past the first page still blocks the ticket (#108)', () => {
  const res = runReady({
    pageSize: 2,
    list: [202],
    issues: {
      202: issue(202, ['ready-for-agent'], [
        { number: 1, state: 'CLOSED' },
        { number: 2, state: 'CLOSED' },
        { number: 999, state: 'OPEN' },
      ]),
    },
  });
  assert.equal(res.status, 0);
  assert.equal(res.stdout.trim(), '[]');
  assert.match(res.stderr, /#202: skip \(blocked by #999\)/);
});

test('pagination follows more than two pages: a wayfinder label on the third page still skips (#108)', () => {
  const res = runReady({
    pageSize: 2,
    list: [203],
    issues: { 203: issue(203, ['ready-for-agent', 'area-a', 'area-b', 'area-c', 'wayfinder:human']) },
  });
  assert.equal(res.status, 0);
  assert.equal(res.stdout.trim(), '[]');
  assert.match(res.stderr, /#203: skip \(a wayfinder:human ticket, for a human\)/);
});

test('a clean ticket spread over several pages is still selected (#108)', () => {
  const res = runReady({
    pageSize: 2,
    list: [204],
    issues: {
      204: issue(204, ['ready-for-agent', 'area-a', 'area-b'], [
        { number: 1, state: 'CLOSED' },
        { number: 2, state: 'CLOSED' },
        { number: 3, state: 'CLOSED' },
      ]),
    },
  });
  assert.equal(res.status, 0);
  assert.equal(res.stdout.trim(), '[204]');
  assert.match(res.stderr, /#204: ready/);
});
