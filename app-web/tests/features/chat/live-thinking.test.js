import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendLiveThinkingDelta,
  clearLiveThinkingPending,
  isLiveThinkingSynced,
  liveThinkingPendingText,
  markLiveThinkingSynced,
  subscribeLiveThinking,
} from '../../../src/core/live-thinking.js';

test('live thinking deltas append to the pending tail and clear on root sync', () => {
  let notifications = 0;
  const unsubscribe = subscribeLiveThinking(() => { notifications += 1; });
  try {
    assert.equal(isLiveThinkingSynced('conv-live', 'task-live', 'block-1'), false);
    markLiveThinkingSynced('conv-live', 'task-live', 'block-1');
    assert.equal(isLiveThinkingSynced('conv-live', 'task-live', 'block-1'), true);
    assert.equal(isLiveThinkingSynced('conv-live', 'task-live', 'block-2'), false);

    appendLiveThinkingDelta('conv-live', 'task-live', 'block-1', 'foo');
    appendLiveThinkingDelta('conv-live', 'task-live', 'block-1', 'bar');
    assert.equal(liveThinkingPendingText('conv-live', 'task-live', 'block-1'), 'foobar');
    assert.equal(liveThinkingPendingText('conv-live', 'task-live', 'other'), '');
    assert.equal(notifications, 2);

    clearLiveThinkingPending('conv-live');
    assert.equal(liveThinkingPendingText('conv-live', 'task-live', 'block-1'), '');
    assert.equal(notifications, 3);
  } finally {
    unsubscribe();
    clearLiveThinkingPending('conv-live');
  }
});

test('empty block ids follow the currently synced block for a task', () => {
  markLiveThinkingSynced('conv-empty', 'task-empty', 'block-x');
  appendLiveThinkingDelta('conv-empty', 'task-empty', '', 'part');
  assert.equal(liveThinkingPendingText('conv-empty', 'task-empty', 'block-x'), 'part');
  clearLiveThinkingPending('conv-empty');
});
