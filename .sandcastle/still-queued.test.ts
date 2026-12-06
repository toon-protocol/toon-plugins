import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stillQueued } from './still-queued.ts';

const labelled = [{ name: 'ready-for-agent' }];

test('a closed issue that keeps its queue label is no longer queued', () => {
  // Closing an issue keeps its labels, so the label alone would let it
  // through to a full sandbox run (toon-protocol/toon-plugins#99).
  assert.equal(stillQueued({ state: 'CLOSED', labels: labelled }, false), false);
});

test('an open labelled issue with no PR is still queued', () => {
  assert.equal(stillQueued({ state: 'OPEN', labels: labelled }, false), true);
});

test('an open labelled issue with an open PR is no longer queued', () => {
  assert.equal(stillQueued({ state: 'OPEN', labels: labelled }, true), false);
});

test('an open issue without the queue label is no longer queued', () => {
  assert.equal(stillQueued({ state: 'OPEN', labels: [] }, false), false);
});
