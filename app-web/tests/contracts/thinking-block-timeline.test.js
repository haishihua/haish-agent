import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

globalThis.window = {};
const { buildChatTimeline } = await import('../../src/core/chat-timeline.js');
const { appendStreamEvent } = await import('../../src/core/stream-events.js');
const { runtimeEventToLog } = await import('../../src/core/runtime-events.js');
const { thinkingSummaryPreview } = await import('../../src/core/thinking-preview.js');
const { taskDetailToRuntimeTask } = await import('../../src/core/task-runtime.js');

const editor = fs.readFileSync(
  new URL('../../src/features/chat/components/ChatTimelineNodes.jsx', import.meta.url),
  'utf8',
);
const css = fs.readFileSync(new URL('../../styles/chat.css', import.meta.url), 'utf8');

const ts = (seconds) => `2026-01-01T00:00:${String(seconds).padStart(2, '0')}.000Z`;
const log = (events) => events.map(runtimeEventToLog);
const delta = (id, text, blockId = 'block-1', seconds = 1) => ({
  type: 'llm_thinking_delta',
  thinking_block_id: blockId,
  delta: text,
  timestamp: ts(seconds),
});

test('thinking deltas form one live block before the answer and complete with backend duration', () => {
  const events = [
    { type: 'llm_thinking_started', thinking_block_id: 'block-1', timestamp: ts(0) },
    delta('d1', 'first ', 'block-1', 1),
    delta('d2', 'second', 'block-1', 2),
  ];
  const task = { eventLog: log(events), toolCalls: [] };
  const running = buildChatTimeline(task, 'running').items;
  assert.equal(running.length, 1);
  assert.equal(running[0].kind, 'thinking');
  assert.equal(running[0].id, 'thinking-block-1');
  assert.equal(running[0].blockId, 'block-1');
  assert.equal(running[0].text, 'first second');
  assert.equal(running[0].status, 'running');
  assert.equal(running[0].streaming, true);
  assert.equal(running[0].startedAt, ts(0));

  const completedTask = {
    eventLog: log([
      ...events,
      {
        type: 'llm_thinking_completed',
        thinking_block_id: 'block-1',
        duration_ms: 4200,
        status: 'completed',
        timestamp: ts(5),
      },
      { type: 'llm_answer_delta', delta: 'visible answer', text_block_id: 'text-1', timestamp: ts(6) },
    ]),
    toolCalls: [],
  };
  const completed = buildChatTimeline(completedTask, 'running').items;
  assert.equal(completed[0].kind, 'thinking');
  assert.equal(completed[0].status, 'done');
  assert.equal(completed[0].streaming, false);
  assert.equal(completed[0].durationMs, 4200);
  assert.equal(completed[0].completedAt, ts(5));
  assert.equal(completed[1].kind, 'text');
  assert.equal(completed[1].text, 'visible answer');
});

test('a running thinking start shows its loading row before any delta arrives', () => {
  const started = {
    type: 'llm_thinking_started',
    thinking_block_id: 'block-loading',
    timestamp: ts(0),
  };
  const running = buildChatTimeline({
    eventLog: log([started]),
    toolCalls: [],
  }, 'running').items;
  assert.equal(running.length, 1);
  assert.equal(running[0].kind, 'thinking');
  assert.equal(running[0].id, 'thinking-block-loading');
  assert.equal(running[0].blockId, 'block-loading');
  assert.equal(running[0].text, '');
  assert.equal(running[0].status, 'running');
  assert.equal(running[0].streaming, true);
  assert.equal(running[0].startedAt, ts(0));

  const completed = buildChatTimeline({
    eventLog: log([
      started,
      delta('d-late', 'reasoning arrived on completion', 'block-loading', 2),
      {
        type: 'llm_thinking_completed',
        thinking_block_id: 'block-loading',
        duration_ms: 3500,
        status: 'completed',
        timestamp: ts(4),
      },
    ]),
    toolCalls: [],
  }, 'running').items;
  assert.equal(completed.length, 1);
  assert.equal(completed[0].id, 'thinking-block-loading');
  assert.equal(completed[0].text, 'reasoning arrived on completion');
  assert.equal(completed[0].status, 'done');
  assert.equal(completed[0].streaming, false);
  assert.equal(completed[0].durationMs, 3500);
});

test('thinking flushed by an answer keeps its duration and late completion refines the same block', () => {
  const started = { type: 'llm_thinking_started', thinking_block_id: 'block-1', timestamp: ts(0) };
  const answer = { type: 'llm_answer_delta', delta: 'visible answer', text_block_id: 'text-1', timestamp: ts(4) };
  const before = buildChatTimeline({
    eventLog: log([started, delta('d1', 'reasoning', 'block-1', 1), answer]),
    toolCalls: [],
  }, 'running').items;
  assert.equal(before[0].kind, 'thinking');
  assert.equal(before[0].status, 'done');
  assert.equal(before[0].completedAt, ts(4));
  assert.equal(before[0].durationMs, 4000);
  assert.equal(before[1].kind, 'text');

  const after = buildChatTimeline({
    eventLog: log([
      started,
      delta('d1', 'reasoning', 'block-1', 1),
      answer,
      {
        type: 'llm_thinking_completed',
        thinking_block_id: 'block-1',
        duration_ms: 4200,
        status: 'completed',
        timestamp: ts(5),
      },
    ]),
    toolCalls: [],
  }, 'done').items;
  assert.equal(after[0].status, 'done');
  assert.equal(after[0].completedAt, ts(5));
  assert.equal(after[0].durationMs, 4200);
  assert.equal(after.length, 2);
});

test('an unfinished thinking block becomes interrupted only for cancelled or failed runs', () => {
  const task = { eventLog: log([delta('d1', 'partial')]), toolCalls: [] };
  const cancelled = buildChatTimeline(task, 'cancelled').items[0];
  assert.equal(cancelled.status, 'interrupted');
  assert.equal(cancelled.streaming, false);
  assert.equal(cancelled.text, 'partial');

  const failed = buildChatTimeline({ ...task }, 'failed').items[0];
  assert.equal(failed.status, 'interrupted');

  const done = buildChatTimeline({ ...task }, 'done').items[0];
  assert.equal(done.status, 'done');

  const explicit = buildChatTimeline({
    eventLog: log([
      delta('d1', 'partial'),
      {
        type: 'llm_thinking_completed',
        thinking_block_id: 'block-1',
        status: 'interrupted',
        timestamp: ts(3),
      },
    ]),
    toolCalls: [],
  }, 'cancelled').items[0];
  assert.equal(explicit.status, 'interrupted');
  assert.equal(explicit.completedAt, ts(3));
});

test('history hydration with a synthetic delta closes against legacy completion metadata', () => {
  const task = {
    eventLog: log([
      { type: 'llm_thinking_started', timestamp: ts(0) },
      delta('history-delta', 'persisted reasoning', 'history-start-1', 1),
      { type: 'llm_thinking_completed', timestamp: ts(4) },
      { type: 'llm_answer_delta', delta: 'answer', text_block_id: 'text-1', timestamp: ts(5) },
    ]),
    toolCalls: [],
  };
  const items = buildChatTimeline(task, 'done').items;
  assert.equal(items[0].kind, 'thinking');
  assert.equal(items[0].text, 'persisted reasoning');
  assert.equal(items[0].blockId, 'history-start-1');
  assert.equal(items[0].status, 'done');
  assert.equal(items[0].durationMs, 4000);
  assert.equal(items[1].kind, 'text');
});

test('a no-thinking card survives a following answer without gaining text or preview affordance', () => {
  const task = {
    eventLog: log([
      { type: 'llm_thinking_started', thinking_block_id: 'block-empty', timestamp: ts(0) },
      { type: 'llm_answer_delta', delta: 'visible answer', text_block_id: 'text-1', timestamp: ts(3) },
    ]),
    toolCalls: [],
  };
  const items = buildChatTimeline(task, 'running').items;
  assert.equal(items.length, 2);
  assert.equal(items[0].kind, 'thinking');
  assert.equal(items[0].text, '');
  assert.equal(items[0].status, 'done');
  assert.equal(items[0].durationMs, 3000);
  assert.equal(items[1].kind, 'text');
  assert.equal(items[1].text, 'visible answer');
});

test('separate model rounds keep separate thinking blocks and preserve no-thinking cards', () => {
  const task = {
    eventLog: log([
      { type: 'llm_thinking_started', thinking_block_id: 'block-1', timestamp: ts(0) },
      delta('d1', 'round one', 'block-1', 1),
      {
        type: 'llm_thinking_completed',
        thinking_block_id: 'block-1',
        duration_ms: 1500,
        status: 'completed',
        timestamp: ts(2),
      },
      { type: 'llm_thinking_started', thinking_block_id: 'block-empty', timestamp: ts(3) },
      {
        type: 'llm_thinking_completed',
        thinking_block_id: 'block-empty',
        status: 'completed',
        timestamp: ts(4),
      },
      { type: 'llm_thinking_started', thinking_block_id: 'block-2', timestamp: ts(5) },
      delta('d2', 'round two', 'block-2', 6),
      {
        type: 'llm_thinking_completed',
        thinking_block_id: 'block-2',
        duration_ms: 2300,
        status: 'completed',
        timestamp: ts(9),
      },
    ]),
    toolCalls: [],
  };
  const items = buildChatTimeline(task, 'done').items;
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, 'thinking_group');
  assert.equal(items[0].id, 'thinking-group-thinking-block-1');
  assert.equal(items[0].status, 'done');
  assert.equal(items[0].summary, 'Thought 3 times');
  const blocks = items[0].thoughts;
  assert.deepEqual(blocks.map((item) => item.text), ['round one', '', 'round two']);
  assert.deepEqual(blocks.map((item) => item.id), [
    'thinking-block-1', 'thinking-block-empty', 'thinking-block-2',
  ]);
  assert.deepEqual(blocks.map((item) => item.status), ['done', 'done', 'done']);
  assert.deepEqual(blocks.map((item) => item.durationMs), [1500, 1000, 2300]);
  assert.notEqual(blocks[0].id, blocks[2].id);
});

test('streaming a delta into a grouped thinking block updates only the active thought', () => {
  const task = {
    status: 'running',
    eventLog: log([
      { type: 'llm_thinking_started', thinking_block_id: 'block-1', timestamp: ts(0) },
      delta('d1', 'first', 'block-1', 1),
      {
        type: 'llm_thinking_completed',
        thinking_block_id: 'block-1',
        duration_ms: 1200,
        timestamp: ts(2),
      },
      { type: 'llm_thinking_started', thinking_block_id: 'block-2', timestamp: ts(3) },
      delta('d2', 'second', 'block-2', 4),
    ]),
    toolCalls: [],
  };
  const first = buildChatTimeline(task, 'running');
  assert.equal(first.items.length, 1);
  assert.equal(first.items[0].kind, 'thinking_group');
  assert.equal(first.items[0].thoughts[1].text, 'second');
  const previousThought = first.items[0].thoughts[0];

  const nextTask = {
    ...task,
    eventLog: appendStreamEvent(task.eventLog, runtimeEventToLog({
      type: 'llm_thinking_delta',
      thinking_block_id: 'block-2',
      delta: ' tail',
      timestamp: ts(5),
    })),
  };
  const next = buildChatTimeline(nextTask, 'running');
  assert.equal(next.items.length, 1);
  assert.equal(next.items[0].thoughts[0], previousThought);
  assert.equal(next.items[0].thoughts[1].text, 'second tail');
  assert.equal(first.items[0].thoughts[1].text, 'second');
});

test('runtime log and stream coalescing preserve thinking block identity', () => {
  const logged = runtimeEventToLog({
    type: 'llm_thinking_completed',
    thinking_block_id: 'block-9',
    duration_ms: 900,
    status: 'completed',
    timestamp: ts(2),
  });
  assert.equal(logged.thinkingBlockId, 'block-9');
  assert.equal(logged.durationMs, 900);

  const base = {
    type: 'llm_thinking_delta',
    task_id: 'task',
    conversation_id: 'conversation',
    loop_index: 1,
  };
  const first = appendStreamEvent([], { ...base, event_id: 'a', thinking_block_id: 'block-a', delta: 'a' });
  const merged = appendStreamEvent(first, { ...base, event_id: 'b', thinking_block_id: 'block-a', delta: 'b' });
  assert.equal(merged.length, 1);
  assert.equal(merged[0].delta, 'ab');
  assert.deepEqual(merged[0].deltaEventIds, ['a', 'b']);
  const split = appendStreamEvent(merged, { ...base, event_id: 'c', thinking_block_id: 'block-b', delta: 'c' });
  assert.equal(split.length, 2);
  assert.equal(split[1].delta, 'c');
});

test('completed thinking preview excerpts the first visible line', () => {
  assert.equal(
    thinkingSummaryPreview('\n```\n## Heading **bold** `code`\nsecond line'),
    'Heading bold code',
  );
  assert.equal(thinkingSummaryPreview('- first item\nsecond line'), 'first item');
  assert.equal(thinkingSummaryPreview(''), '');
});

test('live_thinking snapshot updates the running thinking block during polling', () => {
  const detail = {
    task_id: 'task',
    conversation_id: 'conversation',
    status: 'running',
    title: 'Live thinking',
    description: 'Live thinking',
    events: [{ type: 'llm_thinking_started', thinking_block_id: 'block-1', timestamp: ts(0) }],
    live_thinking: {
      loop_index: 1,
      thinking_block_id: 'block-1',
      text: 'first line\nsecond line\nthird line\nfourth line',
    },
  };
  const hydrated = taskDetailToRuntimeTask(detail);
  assert.deepEqual(hydrated.liveThinking, {
    loopIndex: 1,
    blockId: 'block-1',
    text: 'first line\nsecond line\nthird line\nfourth line',
  });
  const running = buildChatTimeline(hydrated, 'running').items;
  assert.equal(running.length, 1);
  assert.equal(running[0].kind, 'thinking');
  assert.equal(running[0].status, 'running');
  assert.equal(running[0].streaming, true);
  assert.equal(running[0].durationMs, null);
  assert.equal(running[0].text, detail.live_thinking.text);

  const cleared = taskDetailToRuntimeTask({ ...detail, live_thinking: null }, hydrated);
  assert.equal(cleared.liveThinking, null);
  const empty = taskDetailToRuntimeTask({
    ...detail,
    live_thinking: { loop_index: 1, thinking_block_id: 'block-1', text: '  \n ' },
  }, hydrated);
  assert.equal(empty.liveThinking, null);
});

test('collapsed thinking streams top-down in a three-line roll and shrinks to one line when done', () => {
  assert.match(editor, /thinkingSummaryPreview\(item\.text\)/);
  assert.match(editor, /const hasThinkingContent = Boolean\(String\(liveText\)\.trim\(\)\);/);
  assert.match(editor, /const previewText = running \? liveText : thinkingSummaryPreview\(item\.text\);/);
  assert.match(editor, /const showPreview = !open && hasThinkingContent && Boolean\(previewText\.trim\(\)\);/);
  assert.match(editor, /chat-thinking-preview \$\{running \? 'is-running' : 'is-done'\}\$\{previewOverflow \? ' has-overflow' : ''\}/);
  assert.match(editor, /<IncrementalText text=\{previewText\} streaming tailLimit=\{THINKING_PREVIEW_TAIL_CHARS\} \/>/);
  assert.match(editor, /import \{ THINKING_PREVIEW_TAIL_CHARS, thinkingSummaryPreview \} from '\.\.\/\.\.\/\.\.\/core\/thinking-preview\.js';/);
  assert.match(editor, /new ResizeObserver\(sync\)/);
  assert.match(editor, /\}, \[running, open, item\.id\]\);/);
  assert.match(editor, /node\.scrollTop = node\.scrollHeight;/);
  assert.match(editor, /chat-thinking-preview-caret/);
  assert.match(editor, /chat-thinking-preview-summary/);

  assert.match(css, /\.chat-thinking-preview \{[^}]*color: rgba\(174, 185, 211, 0\.5\);/);
  assert.doesNotMatch(css, /\.chat-thinking-preview \{[^}]*(?:background|border):/);
  assert.match(css, /\.chat-thinking-preview-window \{[^}]*height: 4\.5em;[^}]*transition: height 220ms ease;/);
  assert.doesNotMatch(css, /\.chat-thinking-preview-window \{[^}]*justify-content: flex-end;/);
  assert.match(css, /\.chat-thinking-preview\.is-running \.chat-thinking-preview-window \{[^}]*overflow-y: auto;/);
  assert.match(css, /\.chat-thinking-preview\.is-running\.has-overflow \.chat-thinking-preview-window \{[^}]*mask-image:/);
  assert.match(css, /\.chat-thinking-preview\.is-done \.chat-thinking-preview-window \{\s*height: 1\.5em;/);
  assert.match(css, /\.chat-thinking-preview-caret \{[^}]*animation: chatActivityBlink/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.chat-thinking-preview-window \{\s*transition: none;/);
});

test('thinking block reuses the shared tool row, leading icon, and status icons', () => {
  assert.match(editor, /export const ChatTimelineThinkingNode = React\.memo\(function ChatTimelineThinkingNode\(\{ item, conversationId = '', taskId = '' \}\) \{/);
  assert.match(editor, /if \(item\.kind === 'thinking'\) \{\s*return <ChatTimelineThinkingNode key=\{item\.id\} item=\{item\} conversationId=\{conversationId\} taskId=\{taskId\} \/>;/);
  assert.match(editor, /if \(item\.kind === 'thinking_group'\) \{\s*return <ChatTimelineThinkingGroup key=\{item\.id\} item=\{item\} conversationId=\{conversationId\} taskId=\{taskId\} \/>;/);
  assert.match(editor, /function ChatTimelineThinkingGroup\(\{ item, conversationId = '', taskId = '' \}\)/);
  assert.match(editor, /<ToolTimeline[\s\S]*?icon=\{<Brain size=\{14\} aria-hidden="true" \/>\}/);
  assert.match(editor, /const \[open, setOpen\] = React\.useState\(false\);/);
  assert.match(editor, /'Thinking interrupted'/);
  assert.match(editor, /`Thinking \$\{seconds\}s`/);
  assert.match(editor, /`Thought for \$\{seconds \?\? 0\}s`/);
  assert.match(editor, /const toolStatus = running \? 'running' : interrupted \? 'failed' : 'done';/);
  assert.match(editor, /<ToolCall\s+label=\{label\}\s+status=\{toolStatus\}\s+icon=\{<Brain size=\{14\} aria-hidden="true" \/>\}/);
  assert.match(editor, /open=\{open\}\s+onOpenChange=\{setOpen\}\s+expandable=\{hasThinkingContent\}/);
  assert.doesNotMatch(editor, /ThinkingStatusIcon/);
  assert.doesNotMatch(editor, /chat-thinking-toggle/);
  assert.doesNotMatch(editor, /chat-thinking-label/);

  assert.match(css, /\.chat-thinking-node \{\s*min-width: 0;/);
  assert.match(css, /\.chat-thinking-rule \{[^}]*width: 1px;[^}]*background: rgba\(138, 166, 209, 0\.2\);/);
  assert.match(css, /\.chat-thinking-content \{[^}]*color: rgba\(174, 185, 211, 0\.68\);/);
  assert.match(css, /\.chat-thinking-content \{[^}]*font-size: 12\.5px;/);
  assert.doesNotMatch(css, /\.chat-thinking-status/);
  assert.doesNotMatch(css, /chat-thinking-status-spin/);
  assert.doesNotMatch(css, /chat-thinking-label-shimmer/);
});
