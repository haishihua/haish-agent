import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INCREMENTAL_TEXT_SETTLE_MS,
  advanceIncrementalSnapshot,
  createIncrementalSnapshot,
} from '../../../src/core/incremental-text.js';

test('incremental snapshot keeps settled text stable and only appends new chunks', () => {
  const first = createIncrementalSnapshot('hello');
  const second = advanceIncrementalSnapshot(first, 'hello world', true, 1000);
  assert.equal(second.blocks.map((block) => block.text).join(''), 'hello');
  assert.deepEqual(second.chunks.map((chunk) => chunk.text), [' world']);
  assert.equal(second.nextBlockId, first.nextBlockId);

  const third = advanceIncrementalSnapshot(second, 'hello world!', true, 1500);
  assert.deepEqual(third.chunks.map((chunk) => chunk.text), [' world', '!']);

  const fourth = advanceIncrementalSnapshot(third, 'hello world! again', true, 1000 + INCREMENTAL_TEXT_SETTLE_MS);
  assert.equal(fourth.blocks.map((block) => block.text).join(''), 'hello world');
  assert.deepEqual(fourth.chunks.map((chunk) => chunk.text), ['!', ' again']);
  assert.equal(advanceIncrementalSnapshot(fourth, fourth.text, true, 5000), fourth);
});

test('replacement or non-streaming text resets the incremental snapshot', () => {
  const first = createIncrementalSnapshot('old reasoning');
  const reset = advanceIncrementalSnapshot(first, 'new', false, 1000);
  assert.equal(reset.text, 'new');
  assert.equal(reset.blocks.map((block) => block.text).join(''), 'new');
  assert.equal(reset.chunks.length, 0);
});

test('tail limit trims blocks and chunks while preserving exact suffix text', () => {
  const text = 'x'.repeat(2500) + 'TAIL';
  const snapshot = createIncrementalSnapshot(text, { tailLimit: 128 });
  assert.equal(snapshot.text, text);
  assert.equal(snapshot.blocks.map((block) => block.text).join('') + snapshot.chunks.map((chunk) => chunk.text).join(''), text.slice(-128));
  assert.ok(snapshot.blocks.length <= 2);

  const grown = advanceIncrementalSnapshot(snapshot, `${text}-more`, true, 100, { tailLimit: 96 });
  const visible = grown.blocks.map((block) => block.text).join('') + grown.chunks.map((chunk) => chunk.text).join('');
  assert.equal(visible, `${text}-more`.slice(-96));
  assert.ok(grown.blocks.every((block) => block.text.length <= 1024) || grown.blocks[0].id === 0);
});
