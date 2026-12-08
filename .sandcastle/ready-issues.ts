// Which `ready-for-agent` issues can an agent start on right now?
//
// This is the frontier `to-tickets` describes: tickets whose blockers are all
// closed. `to-tickets` opens every ticket with `ready-for-agent` at once, blockers
// included, so the label alone is not permission to start. An issue is picked up
// only when ALL of these hold:
//
//   - it is open and carries `ready-for-agent`;
//   - it is not a spec. `to-spec` also applies `ready-for-agent`, and building a
//     whole spec in one run is the rough edge upstream documents. A spec is an
//     issue with sub-issues, or one written from the to-spec template (it has a
//     `## User Stories` section);
//   - nothing blocks it: no open issue in GitHub's native "blocked by"
//     relationship, and no open issue listed under the `## Blocked by` heading
//     that to-tickets writes when the native relationship is not used;
//   - no open PR already exists for its branch (`sandcastle/issue-N`).
//
// A blocked issue is skipped quietly and keeps its label. The workflow sweeps
// again whenever an issue closes, which is the moment a blocker can clear.
//
// Usage (host side, `gh` authenticated via GH_TOKEN):
//   npx tsx .sandcastle/ready-issues.ts          # sweep every ready-for-agent issue
//   npx tsx .sandcastle/ready-issues.ts 123      # consider only #123
// Prints a JSON array of issue numbers, and writes it as `issues=` to
// $GITHUB_OUTPUT when that is set.

import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';

const READY_LABEL = 'ready-for-agent';

interface IssueFacts {
  number: number;
  state: string;
  body: string;
  labels: { nodes: { name: string }[] };
  subIssues: { totalCount: number };
  blockedBy: { nodes: { number: number; state: string }[] };
}

function gh(args: string[]): string {
  return execFileSync('gh', args, { encoding: 'utf8' });
}

const [owner, repo] = (
  process.env.GITHUB_REPOSITORY ??
  gh(['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner']).trim()
).split('/') as [string, string];

/** The issue's facts, or null when the number is not an issue at all — a pull
 * request number, or a number that was never opened. The GraphQL `issue`
 * field is unresolvable for those, so `gh` exits non-zero; that is a skip,
 * not a sweep failure. Any other `gh` failure (auth, network, …) still
 * throws, so a broken sweep fails loudly instead of silently selecting
 * nothing. A literal `null` answer, should `gh` ever print one with exit 0,
 * is the same skip. */
function facts(number: number): IssueFacts | null {
  const query = `query($owner:String!,$repo:String!,$num:Int!){
    repository(owner:$owner,name:$repo){
      issue(number:$num){
        number state body
        labels(first:50){ nodes{ name } }
        subIssues(first:1){ totalCount }
        blockedBy(first:50){ nodes{ number state } }
      }
    }
  }`;
  let out: string;
  try {
    out = gh([
      'api',
      'graphql',
      '-f',
      `query=${query}`,
      '-F',
      `owner=${owner}`,
      '-F',
      `repo=${repo}`,
      '-F',
      `num=${number}`,
      '--jq',
      '.data.repository.issue',
    ]);
  } catch (error) {
    if (error instanceof Error && /Could not resolve to an Issue/.test(error.message)) return null;
    throw error;
  }
  return JSON.parse(out) as IssueFacts | null;
}

/** Issue numbers referenced under a `## Blocked by` heading, up to the next heading. */
function blockersInBody(body: string): number[] {
  const section = /^##\s+Blocked by\s*$([\s\S]*?)(?=^##\s|(?![\s\S]))/im.exec(body);
  if (!section) return [];
  return [...section[1]!.matchAll(/(?<![\w/])#(\d+)\b/g)].map((m) => Number(m[1]));
}

function isOpen(number: number): boolean {
  return gh(['api', `repos/${owner}/${repo}/issues/${number}`, '--jq', '.state']).trim() === 'open';
}

function hasOpenPr(number: number): boolean {
  const prs = gh([
    'pr',
    'list',
    '--head',
    `sandcastle/issue-${number}`,
    '--state',
    'open',
    '--json',
    'number',
  ]);
  return (JSON.parse(prs) as unknown[]).length > 0;
}

/** Why `issue` cannot start now, or null when it can. */
function reasonToSkip(issue: IssueFacts): string | null {
  if (issue.state !== 'OPEN') return 'not open';
  if (!issue.labels.nodes.some((l) => l.name === READY_LABEL)) return `no ${READY_LABEL} label`;
  // Wayfinder tickets are HITL or research. Only ready-for-agent starts the factory, and
  // a wayfinder ticket that somehow carries it is still not the factory's to build.
  const wayfinder = issue.labels.nodes.find((l) => l.name.startsWith('wayfinder:'));
  if (wayfinder) return `a ${wayfinder.name} ticket, for a human`;
  if (issue.subIssues.totalCount > 0) return 'has sub-issues (a spec, not a ticket)';
  if (/^##\s+User Stories\s*$/im.test(issue.body)) return 'written from the to-spec template';

  const native = issue.blockedBy.nodes.filter((b) => b.state === 'OPEN').map((b) => b.number);
  if (native.length > 0) return `blocked by #${native.join(', #')}`;

  const listed = blockersInBody(issue.body).filter((n) => n !== issue.number && isOpen(n));
  if (listed.length > 0) return `blocked by #${listed.join(', #')} (## Blocked by)`;

  if (hasOpenPr(issue.number)) return 'already has an open PR';
  return null;
}

function candidates(): number[] {
  const only = process.argv[2]?.trim();
  if (only) {
    if (!/^\d+$/.test(only))
      throw new Error(`Expected an issue number, got ${JSON.stringify(only)}.`);
    return [Number(only)];
  }
  // `gh issue list --limit 200` capped the sweep: with more ready issues than
  // the limit, later ones were silently never selected. Walk the search cursor
  // instead, so every open ready-for-agent issue is a candidate. (GitHub's
  // search itself returns at most 1000 results; this repository is far from
  // that, and the sweep would need a different listing to pass it.)
  const query = `query($search:String!,$after:String){
    search(query:$search,type:ISSUE,first:100,after:$after){
      pageInfo{ hasNextPage endCursor }
      nodes{ ... on Issue{ number } }
    }
  }`;
  const numbers: number[] = [];
  let after: string | null = null;
  for (;;) {
    const args = [
      'api',
      'graphql',
      '-f',
      `query=${query}`,
      '-F',
      `search=repo:${owner}/${repo} is:open is:issue label:"${READY_LABEL}"`,
    ];
    if (after !== null) args.push('-F', `after=${after}`);
    args.push(
      '--jq',
      '{numbers: [.data.search.nodes[].number], hasNextPage: .data.search.pageInfo.hasNextPage, endCursor: .data.search.pageInfo.endCursor}',
    );
    const page = JSON.parse(gh(args)) as {
      numbers: number[];
      hasNextPage: boolean;
      endCursor: string | null;
    };
    numbers.push(...page.numbers);
    if (!page.hasNextPage) break;
    after = page.endCursor;
  }
  return numbers;
}

function main() {
  const ready: number[] = [];
  for (const number of candidates()) {
    const issue = facts(number);
    if (issue === null) {
      console.error(`#${number}: skip (not an issue)`);
      continue;
    }
    const skip = reasonToSkip(issue);
    if (skip) {
      console.error(`#${number}: skip (${skip})`);
    } else {
      console.error(`#${number}: ready`);
      ready.push(number);
    }
  }

  const json = JSON.stringify(ready);
  console.log(json);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `issues=${json}\n`);
}

main();
