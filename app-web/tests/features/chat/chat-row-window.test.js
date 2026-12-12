import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHAT_ROW_WINDOW_INITIAL, CHAT_ROW_WINDOW_LIMIT, CHAT_ROW_WINDOW_MEMORY, CHAT_ROW_WINDOW_PAGE,
  messageWindow, recallRowWindow, rememberRowWindow, shiftMessageWindow, visiblePendingTaskIdsIn, windowAround,
} from '../../../src/features/chat/model/chat-row-window.js';

const rows = (total) => Array.from({ length: total }, (_, index) => ({ id: `row-${index}` }));

test('the first paint keeps the newest rows and drops the rest', () => {
  const all = rows(346);
  const range = messageWindow(all, null, CHAT_ROW_WINDOW_INITIAL);
  assert.equal(range.end - range.start, CHAT_ROW_WINDOW_INITIAL);
  assert.equal(range.end, all.length);
  assert.equal(range.below, 0);
});

test('short conversations fit with no virtual padding', () => {
  assert.deepEqual(messageWindow(rows(10), null, 24), { start: 0, end: 10, above: 0, below: 0 });
});

test('an arbitrary search, annotation or map target needs only one bounded window', () => {
  const all = rows(866);
  for (const index of [0, 1, 23, 24, 345, 864, 865]) {
    const target = windowAround(all, index);
    const { start, end } = messageWindow(all, target.firstId, target.count);
    assert.ok(start <= index && end > index);
    assert.equal(end - start, CHAT_ROW_WINDOW_INITIAL);
  }
});

test('both directions visit every row, keep overlap and recycle distant history', () => {
  const all = rows(866);
  let current = messageWindow(all, null, CHAT_ROW_WINDOW_INITIAL);
  for (const direction of [-1, 1]) {
    const seen = new Set();
    for (let i = 0; i < 100; i++) {
      for (const row of all.slice(current.start, current.end)) seen.add(row.id);
      if (direction < 0 ? !current.start : current.end === all.length) break;
      const next = shiftMessageWindow(all, current, direction);
      const range = messageWindow(all, next.firstId, next.count);
      assert.ok(range.end - range.start <= CHAT_ROW_WINDOW_LIMIT);
      assert.ok(range.start < current.end && range.end > current.start);
      const moved = direction < 0 ? current.start - range.start : range.end - current.end;
      assert.ok(moved > 0 && moved <= CHAT_ROW_WINDOW_PAGE);
      current = range;
    }
    assert.equal(seen.size, all.length);
  }
});

test('a removed anchor returns to the latest rows, including empty history', () => {
  assert.equal(messageWindow(rows(90), 'missing', 24).end, 90);
  assert.deepEqual(messageWindow([], 'missing', 24), { start: 0, end: 0, above: 0, below: 0 });
});

test('inserting a day separator or appending a streamed message keeps the reading window anchored', () => {
  const all = rows(110);
  const target = windowAround(all, 37);
  const updated = [{ kind: 'day', id: 'day' }, ...all, { id: 'new' }];
  const range = messageWindow(updated, target.firstId, target.count);
  assert.equal(updated[range.start].id, target.firstId);
  assert.ok(range.above > 0 && range.below > 0);
});

test('the window position survives a conversation switch, bounded by memory slots', () => {
  const memory = new Map();
  rememberRowWindow(memory, 'conversation-a', 72);
  assert.equal(recallRowWindow(memory, 'conversation-a'), 72);
  assert.equal(recallRowWindow(memory, 'conversation-b'), CHAT_ROW_WINDOW_INITIAL);
  assert.equal(recallRowWindow(memory, ''), CHAT_ROW_WINDOW_INITIAL);
  rememberRowWindow(memory, 'conversation-a', Number.NaN);
  assert.equal(recallRowWindow(memory, 'conversation-a'), CHAT_ROW_WINDOW_INITIAL);
  for (let index = 0; index < CHAT_ROW_WINDOW_MEMORY + 3; index += 1) {
    rememberRowWindow(memory, `conversation-${index}`, CHAT_ROW_WINDOW_INITIAL * (index + 1));
  }
  assert.equal(memory.size, CHAT_ROW_WINDOW_MEMORY);
  assert.equal(recallRowWindow(memory, `conversation-${CHAT_ROW_WINDOW_MEMORY + 2}`), CHAT_ROW_WINDOW_INITIAL * (CHAT_ROW_WINDOW_MEMORY + 3));
  assert.equal(recallRowWindow(memory, 'conversation-0'), CHAT_ROW_WINDOW_INITIAL);
  assert.equal(recallRowWindow(null, 'conversation-a'), CHAT_ROW_WINDOW_INITIAL);
});

const fakeContainer = (items) => ({
  querySelectorAll: () => items.map((row) => ({
    dataset: { messageId: row.messageId },
    getClientRects: () => (row.hidden ? [] : [{}]),
    getBoundingClientRect: () => ({ top: row.top, bottom: row.top + row.height }),
  })),
});
const viewport = { top: 100, bottom: 500 };
const taskIdByRowId = new Map([
  ['m-above', 'task-above'], ['m-visible', 'task-visible'], ['m-lookahead', 'task-lookahead'],
  ['m-below', 'task-below'], ['m-hidden', 'task-hidden'], ['m-no-task', ''],
]);

test('only the pending rows at the viewport are requested, top to bottom', () => {
  const container = fakeContainer([
    { messageId: 'm-above', top: -200, height: 80 },
    { messageId: 'm-visible', top: 120, height: 80 },
    { messageId: 'm-lookahead', top: 520, height: 80 },
    { messageId: 'm-below', top: 900, height: 80 },
    { messageId: 'm-hidden', top: 120, height: 80, hidden: true },
    { messageId: 'm-no-task', top: 200, height: 80 },
  ]);
  assert.deepEqual(visiblePendingTaskIdsIn(container, viewport, taskIdByRowId, 160), ['task-visible', 'task-lookahead']);
  assert.deepEqual(visiblePendingTaskIdsIn(container, viewport, taskIdByRowId, 0), ['task-visible']);
});

test('the pending-row probe survives missing rows and missing lookups', () => {
  assert.deepEqual(visiblePendingTaskIdsIn(null, viewport, taskIdByRowId), []);
  assert.deepEqual(visiblePendingTaskIdsIn(fakeContainer([]), viewport, taskIdByRowId), []);
  assert.deepEqual(visiblePendingTaskIdsIn(fakeContainer([{ messageId: 'm-visible', top: 120, height: 80 }]), viewport, null), []);
  const duplicate = fakeContainer([
    { messageId: 'm-visible', top: 120, height: 80 },
    { messageId: 'm-visible', top: 200, height: 80 },
  ]);
  assert.deepEqual(visiblePendingTaskIdsIn(duplicate, viewport, taskIdByRowId), ['task-visible']);
});
