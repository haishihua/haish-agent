import test from 'node:test';
import assert from 'node:assert/strict';
import { createFrameBudget } from '../../../src/shared/lib/chat-animation-frames.js';

test('only sustained contention alternates frames, then both recover', () => {
  const draw = createFrameBudget();
  let now = 0;
  const pair = gap => [draw(0, now += gap), draw(1, now)];
  for (let i = 0; i < 10; i++) assert.ok(draw(0, now += 33));
  assert.deepEqual(pair(17), [true, true]);
  assert.deepEqual(pair(33), [true, true]);
  for (let i = 0; i < 4; i++) pair(33);
  const first = pair(33);
  assert.notEqual(first[0], first[1]);
  assert.deepEqual(pair(33), first.reverse());
  for (let i = 0; i < 120; i++) pair(17);
  assert.deepEqual(pair(17), [true, true]);
  for (let i = 0; i < 8; i++) pair(33);
  assert.deepEqual(pair(1000), [true, true]);
});
