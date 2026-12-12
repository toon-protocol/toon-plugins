import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canonicalIssueNumber } from './issue-number.ts';

test('canonicalIssueNumber strips leading zeros', () => {
  assert.equal(canonicalIssueNumber('0123'), '123');
  assert.equal(canonicalIssueNumber('123'), '123');
  assert.equal(canonicalIssueNumber('  42  '), '42');
});

test('canonicalIssueNumber rejects 0, non-numeric, and missing values', () => {
  assert.throws(() => canonicalIssueNumber('0'), /positive issue number/);
  assert.throws(() => canonicalIssueNumber('00'), /positive issue number/);
  assert.throws(() => canonicalIssueNumber('12a'), /numeric issue number/);
  assert.throws(() => canonicalIssueNumber(''), /numeric issue number/);
  assert.throws(() => canonicalIssueNumber(undefined), /numeric issue number/);
});

test('canonicalIssueNumber rejects values that do not round-trip', () => {
  assert.throws(() => canonicalIssueNumber('9007199254740993'), /positive issue number/);
});
