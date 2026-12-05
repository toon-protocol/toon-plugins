import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hasOwnPr, selectOwnPr, type ListedPr } from './own-pr.ts';

const own = (over: Partial<ListedPr> = {}): ListedPr => ({
  number: 100,
  url: 'https://github.com/toon-protocol/toon-plugins/pull/100',
  baseRefName: 'main',
  isCrossRepository: false,
  ...over,
});

const fork = (over: Partial<ListedPr> = {}): ListedPr =>
  own({
    number: 101,
    url: 'https://github.com/toon-protocol/toon-plugins/pull/101',
    isCrossRepository: true,
    ...over,
  });

test('fork-only returns none: a fork PR from a same-named branch is not ours', () => {
  assert.equal(selectOwnPr([fork()], 'main'), undefined);
  assert.equal(hasOwnPr([fork()], 'main'), false);
});

test('fork-then-own returns own: the factory PR wins over an earlier fork PR', () => {
  assert.equal(selectOwnPr([fork(), own()], 'main')?.number, 100);
  assert.equal(hasOwnPr([fork(), own()], 'main'), true);
});

test('own-only returns own', () => {
  assert.equal(selectOwnPr([own()], 'main')?.number, 100);
  assert.equal(hasOwnPr([own()], 'main'), true);
});

test('a same-repo PR targeting another base is not ours', () => {
  assert.equal(selectOwnPr([own({ baseRefName: 'dev' })], 'main'), undefined);
  assert.equal(hasOwnPr([own({ baseRefName: 'dev' })], 'main'), false);
});

test('empty list returns none', () => {
  assert.equal(selectOwnPr([], 'main'), undefined);
  assert.equal(hasOwnPr([], 'main'), false);
});
