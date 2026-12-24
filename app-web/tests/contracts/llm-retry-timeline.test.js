import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

globalThis.window = {};
const { buildChatTimeline } = await import('../../src/core/chat-timeline.js');
const { runtimeEventToLog } = await import('../../src/core/runtime-events.js');
const { taskHasAssistantStreamContent } = await import('../../src/core/task-runtime.js');

function retryEvent(state, attempt = 2, maxAttempts = null) {
  return runtimeEventToLog({
    type: 'llm_retry',
    event_id: `retry-${state}-${attempt}-${maxAttempts}`,
    operation_id: 'operation-1',
    state,
    attempt,
    max_attempts: maxAttempts,
    reason: 'tls_error',
  });
}

test('retry lifecycle updates one English status row in place', () => {
  const retrying = buildChatTimeline({
    eventLog: [retryEvent('retrying', 2, 4)],
  }, 'running').items;
  assert.equal(retrying.length, 1);
  assert.equal(retrying[0].summary, 'Connection interrupted · retrying 2/4');
  assert.equal(retrying[0].status, 'running');

  const recovered = buildChatTimeline({
    eventLog: [retryEvent('retrying', 2, 4), retryEvent('recovered', 2, 4)],
  }, 'running').items;
  assert.equal(recovered.length, 1);
  assert.equal(recovered[0].summary, 'Connection restored on attempt 2/4');
  assert.equal(recovered[0].status, 'done');
});

test('unlimited retries retain the attempt count without a total limit', () => {
  const retrying = buildChatTimeline({ eventLog: [retryEvent('retrying', 2)] }, 'running').items;
  assert.equal(retrying.length, 1);
  assert.equal(retrying[0].summary, 'Connection interrupted · retrying 2');
  assert.equal(retrying[0].status, 'running');

  const recovered = buildChatTimeline({
    eventLog: [retryEvent('retrying', 2), retryEvent('recovered', 2)],
  }, 'running').items;
  assert.equal(recovered.length, 1);
  assert.equal(recovered[0].summary, 'Connection restored on attempt 2');
  assert.equal(recovered[0].status, 'done');
});

test('exhausted retry keeps the count without exposing raw errors', () => {
  const [item] = buildChatTimeline({ eventLog: [retryEvent('exhausted', 4, 4)] }, 'failed').items;
  assert.equal(item.summary, 'Connection failed after 4 attempts');
  assert.equal(item.status, 'failed');
  assert.equal(item.errorMessage, undefined);
});

test('retry rows remain visible when task terminates', () => {
  for (const [taskStatus, expected] of [['done', 'done'], ['completed', 'done'], ['failed', 'failed'], ['cancelled', 'cancelled'], ['aborted', 'cancelled']]) {
    const task = { eventLog: [retryEvent('retrying', 2)] };
    const [item] = buildChatTimeline(task, taskStatus).items;
    assert.equal(item.status, expected, taskStatus);
  }
});

test('output continuation keeps its own retry card', () => {
  const continuation = runtimeEventToLog({
    type: 'llm_retry', operation_id: 'continuation', reason: 'output_truncated',
    state: 'exhausted', attempt: 1, max_attempts: null,
  });
  const timeline = buildChatTimeline({ eventLog: [continuation] }, 'failed');
  const cards = timeline.items.filter(item => item.metaType === 'llm_retry');
  assert.equal(cards.length, 1);
  assert.equal(cards[0].summary, 'Response incomplete · partial output preserved');
});

test('retry rows count as assistant stream content', () => {
  assert.equal(taskHasAssistantStreamContent({ eventLog: [retryEvent('retrying', 2)] }), true);
});

test('retry status is accessible and replaces generic activity while running', () => {
  const source = fs.readFileSync(
    new URL('../../src/features/chat/components/ChatTimelineNodes.jsx', import.meta.url),
    'utf8',
  );
  assert.match(source, /role="status" aria-live="polite" aria-atomic="true"/);
  assert.match(source, /<AppIcon name="retry" size=\{13\} className="chat-timeline-retry-icon" \/>/);
  assert.match(source, /activity && !retrying/);
});

test('retry cards and actions use the shared vector icon', () => {
  const iconSource = fs.readFileSync(new URL('../../src/shared/ui/AppIcon.jsx', import.meta.url), 'utf8');
  const styleSource = fs.readFileSync(new URL('../../styles/chat.css', import.meta.url), 'utf8');
  const taskCardSource = fs.readFileSync(new URL('../../src/features/conversations/components/ConversationTaskCards.jsx', import.meta.url), 'utf8');

  assert.match(iconSource, /retry: RefreshCw/);
  assert.match(taskCardSource, /<AppIcon name="retry" size=\{15\} \/>/);
  assert.doesNotMatch(styleSource, /\.chat-timeline-meta\.status-running \.chat-timeline-retry-icon/);
  assert.doesNotMatch(styleSource, /\.chat-bubble-rerun-icon/);
});

test('retry and compaction use shared tool rows with their own disclosure behavior', () => {
  const componentSource = fs.readFileSync(
    new URL('../../src/features/chat/components/ChatTimelineNodes.jsx', import.meta.url),
    'utf8',
  );
  const styleSource = fs.readFileSync(new URL('../../styles/chat.css', import.meta.url), 'utf8');
  assert.match(componentSource, /<ToolCall /);
  assert.match(componentSource, /<ToolTimeline /);
  assert.match(componentSource, /<ToolCall label=\{item\.summary \|\| remainingUiText\('Retrying model response…'\)\} status=\{item\.status \|\| 'done'\} expandable=\{false\}/);
  assert.match(componentSource, /open=\{open\} onOpenChange=\{setOpen\} expandable=\{expandable\}/);
  assert.doesNotMatch(componentSource, /chat-timeline-chip-head/);
  assert.doesNotMatch(styleSource, /\.chat-timeline-chip-head \{/);
});
