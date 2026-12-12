import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { defangClosingReferences } from './review-summary.ts';

// The close-linked-issues workflow greps the whole PR body for a closing
// keyword followed by an issue number and closes every open issue it finds
// (.github/workflows/close-linked-issues.yml:58-60). It has no notion of
// negation or code fences, so a closing-keyword reference in the embedded
// review summary must be defanged before the body is built
// (toon-protocol/toon-plugins#86).

test('a negated closing reference is defanged', () => {
  assert.equal(
    defangClosingReferences('This does not close #45, which remains follow-up work.'),
    'This does not close `#45`, which remains follow-up work.',
  );
});

test('a fenced closing-keyword template line is defanged', () => {
  assert.equal(
    defangClosingReferences('Template for the next PR:\n```\nCloses #45\n```'),
    'Template for the next PR:\n```\nCloses `#45`\n```',
  );
});

test('colon form and other keywords are defanged', () => {
  assert.equal(
    defangClosingReferences('Fixes: #45 is still open for the docs part.'),
    'Fixes: `#45` is still open for the docs part.',
  );
  assert.equal(
    defangClosingReferences('The old approach resolves #45 only partially.'),
    'The old approach resolves `#45` only partially.',
  );
  assert.equal(
    defangClosingReferences('Note this also closes #45 as a side effect.'),
    'Note this also closes `#45` as a side effect.',
  );
  assert.equal(defangClosingReferences('fixed #45 yesterday.'), 'fixed `#45` yesterday.');
});

test('a list after one keyword is defanged in full', () => {
  assert.equal(
    defangClosingReferences('closes #45 and #46, and fixes #47.'),
    'closes `#45` and `#46`, and fixes `#47`.',
  );
  assert.equal(
    defangClosingReferences('fixes #45, #46, and #47.'),
    'fixes `#45`, `#46`, and `#47`.',
  );
});

test('a bare issue reference with no closing keyword is left alone', () => {
  assert.equal(
    defangClosingReferences('Follow-up work on #45 is tracked separately.'),
    'Follow-up work on #45 is tracked separately.',
  );
  // A reference in the next sentence after a closing one is not part of it.
  assert.equal(
    defangClosingReferences('closes #45. See #46 for details.'),
    'closes `#45`. See #46 for details.',
  );
});

test('words between the keyword and the number are left alone', () => {
  assert.equal(
    defangClosingReferences('closes issue #45 for the docs.'),
    'closes issue #45 for the docs.',
  );
  assert.equal(defangClosingReferences('the fix for #45 landed.'), 'the fix for #45 landed.');
  // "encloses" is not a closing keyword; "closing" matches neither the
  // workflow grep nor this helper.
  assert.equal(defangClosingReferences('encloses #45 in a box.'), 'encloses #45 in a box.');
  assert.equal(defangClosingReferences('Closing #45 with capital C.'), 'Closing #45 with capital C.');
});

test('defanging is idempotent', () => {
  const once = defangClosingReferences('This does not close #45, which remains follow-up.');
  assert.equal(defangClosingReferences(once), once);
  assert.equal(defangClosingReferences('already closes `#45` here.'), 'already closes `#45` here.');
});

// The workflow's exact grep, run for real over the body the runner builds
// (agent-implement-issue.ts: `Closes #N` + `## Review` + summary).
const WORKFLOW_GREP = '(^|[^[:alnum:]_])(close[sd]?|fix(e[sd])?|resolve[sd]?):?[[:space:]]+#[0-9]+';

function workflowParsedIssues(body: string): number[] {
  const step1 = spawnSync('grep', ['-oiE', WORKFLOW_GREP], { input: body, encoding: 'utf8' });
  if (step1.status !== 0) return [];
  const step2 = spawnSync('grep', ['-oE', '[0-9]+$'], { input: step1.stdout, encoding: 'utf8' });
  if (step2.status !== 0) return [];
  return [...new Set(step2.stdout.trim().split('\n').filter(Boolean).map(Number))].sort((a, b) => a - b);
}

function buildBody(issueNumber: number, summary: string): string {
  return [`Closes #${issueNumber}`, '', '## Review', '', summary].join('\n');
}

test('the workflow grep sees only the intended issue in a defanged body (toon-plugins#86)', () => {
  const summary = 'Implemented the retry. This does not close #45, which remains follow-up work.';
  // Without the defang, the same body closes #45 too — the regression this
  // test exists to catch.
  assert.deepEqual(workflowParsedIssues(buildBody(7, summary)), [7, 45]);
  assert.deepEqual(workflowParsedIssues(buildBody(7, defangClosingReferences(summary))), [7]);
});
