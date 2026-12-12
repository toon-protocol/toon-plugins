import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  BLOCKED_SIGNAL,
  COMPLETE_SIGNAL,
  implementOutcome,
  noSignalError,
} from './implement-outcome.ts';

test('COMPLETE signals a complete implement run', () => {
  assert.equal(implementOutcome(COMPLETE_SIGNAL), 'complete');
});

test('BLOCKED signals a blocked implement run', () => {
  assert.equal(implementOutcome(BLOCKED_SIGNAL), 'blocked');
});

test('no signal means the run exhausted its sessions unfinished', () => {
  assert.equal(implementOutcome(undefined), 'no-signal');
});

test('an unexpected signal is never treated as complete', () => {
  assert.equal(implementOutcome('<promise>PARTIAL</promise>'), 'no-signal');
});

test('no-signal error names the branch when the partial push succeeded', () => {
  assert.equal(
    noSignalError(true, 'sandcastle/issue-128'),
    "The implement run did not signal completion within 10 sessions, so no PR was opened. The partial work is on 'sandcastle/issue-128'."
  );
});

test('no-signal error says the work was not saved when the partial push failed', () => {
  assert.equal(
    noSignalError(false, 'sandcastle/issue-128'),
    'The implement run did not signal completion within 10 sessions, so no PR was opened. The partial work was not saved to the remote, so it may only exist in the sandbox.'
  );
});
