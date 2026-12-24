import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { annotationIdentity, annotationSourceKey } from '../../src/features/chat/model/message-annotations.js';
import { buildChatRows } from '../../src/features/app/model/chat-rows.js';
import { buildChatTimeline } from '../../src/core/chat-timeline.js';
import { reconcileFollowUps, reconcileEventLog } from '../../src/features/chat/hooks/useFollowUpQueue.js';

test('promotion immediately removes the queue card; unrelated events preserve its identity', () => {
  const card = { key: 'local', id: 'server', text: 'Use the config centre model' };
  const promoted = { type: 'task_input_promoted', inputId: 'server' };
  const applied = { type: 'task_input_applied', inputs: [{ input_id: 'server', mode: 'steering' }] };
  assert.deepEqual(reconcileEventLog([card], [promoted]), []);
  assert.deepEqual(reconcileEventLog([card], [applied, promoted]), []);
  assert.equal(card.sending, undefined);
  const original = [card];
  assert.equal(reconcileEventLog(original, [{ ...promoted, inputId: 'other' }]), original);
});

test('promotion renders steering before application and keeps the same place after consumption', () => {
  const task = { taskId: 'task', title: 'Fix bug', status: 'running', eventLog: [
    queued, { type: 'tool_call_started', callId: 'before', toolName: 'exec_command' },
    { type: 'task_input_promoted', inputId: 'next', message: 'Run tests', inputMode: 'steering' },
  ] };
  const before = rows(task);
  assert.deepEqual(before.map((row) => row.role), ['user', 'agent']);
  const trace = before[1].traceTimeline;
  const input = trace.find((item) => item.kind === 'user_input');
  assert.equal(input.status, 'pending');
  assert.equal(input.text, 'Run tests');
  assert.equal(input.mode, 'steering');
  const consumedTask = { ...task, eventLog: [...task.eventLog,
    { type: 'tool_call_started', callId: 'after', toolName: 'exec_command' },
    { type: 'task_input_promoted', inputId: 'next', message: 'Run tests' },
    { ...applied, inputs: [{ ...applied.inputs[0], mode: 'steering' }] }] };
  const consumed = rows(consumedTask)[1].traceTimeline;
  assert.equal(consumed.filter((item) => item.kind === 'user_input').length, 1);
  assert.equal(consumed.findIndex((item) => item.kind === 'user_input'), trace.indexOf(input));
  assert.equal(consumed.find((item) => item.kind === 'user_input').status, 'applied');
});

test('legacy promotion with just an input ID recovers text from its queued event', () => {
  const task = { taskId: 'task', status: 'running', eventLog: [queued,
    { type: 'task_input_promoted', inputId: 'next' }] };
  const item = buildChatTimeline(task, 'running').items.find((entry) => entry.kind === 'user_input');
  assert.equal(item.text, 'Run tests');
  assert.equal(item.status, 'pending');
});

test('polls keep the local key, respect FIFO by ID and skip identical snapshots', () => {
  const local = { key: 'local', id: 'server-2', text: 'same' };
  const queue = [local];
  const earlier = { id: 'server-1', text: 'same' };
  const confirmed = { id: 'server-2', text: 'same' };
  assert.equal(reconcileFollowUps(queue, [confirmed]), queue);
  const merged = reconcileFollowUps(queue, [earlier, confirmed]);
  assert.deepEqual(merged, [earlier, local]);
  assert.equal(reconcileFollowUps(merged, [confirmed])[0], local);
  assert.deepEqual(reconcileFollowUps(merged, []), []);
});

function rows(task) {
  return buildChatRows({ agentOptions: [], chatMessageRowsCache: new WeakMap(),
    conversationId: 'conversation', currentConversation: {}, settledRuntimeTaskIds: new Set(),
    taskRuntimeState: { taskOrder: ['task'], tasksById: { task } } });
}
const queued = { type: 'task_input_queued', inputId: 'next', message: 'Run tests', inputMode: 'follow_up' };
const applied = { type: 'task_input_applied', inputs: [{ input_id: 'next', message: 'Run tests', mode: 'follow_up' }] };
const answer = (text) => ({ type: 'llm_answer_delta', contentDelta: text, textBlockId: text === 'Fixed.' ? 'first' : 'second' });

test('queued follow-ups sit directly above the composer without a blank gap over chat', () => {
  const queueCss = readFileSync(new URL('../../src/shared/ui/agent-elements/message-queue.css', import.meta.url), 'utf8');
  assert.match(queueCss, /\.aui-message-queue\s*\{[^}]*margin:\s*8px var\(--chat-scrollbar-width, 24px\) 4px var\(--chat-gutter, 10px\)/);
  assert.match(queueCss, /\.aui-message-queue\s*\{[^}]*overflow:\s*visible/);
  assert.doesNotMatch(queueCss, /max-height|overflow(?:-[xy])?:\s*(?:auto|scroll)/);
});

test('send now stays inline after ask_user instead of creating another chat row', () => {
  const task = { taskId: 'task', title: 'Ask me', status: 'running', eventLog: [
    { type: 'tool_call_started', callId: 'ask', toolName: 'ask_user', args: {} },
    queued,
    { type: 'tool_call_completed', callId: 'ask', toolName: 'ask_user', result: { interaction_status: 'cancelled' } },
    { type: 'task_input_applied', inputs: [{ input_id: 'next', message: 'Run tests', mode: 'steering' }] },
  ] };
  const result = rows(task);
  assert.deepEqual(result.map((row) => row.role), ['user', 'agent']);
  const trace = result[1].traceTimeline;
  const instructionIndex = trace.findIndex((item) => item.kind === 'user_input');
  assert.ok(instructionIndex > 0);
  assert.equal(trace[instructionIndex].mode, 'steering');
  assert.equal(trace[instructionIndex].text, 'Run tests');
});

test('split answers keep distinct annotation anchors but submit the real assistant ID', () => {
  const task = { taskId: 'task', assistantMessageId: 'reply', status: 'done', title: 'Fix', runtimeHydrated: true, answerText: 'Done.',
    eventLog: [queued, applied, { ...applied, inputs: [{ ...applied.inputs[0], input_id: 'second' }] }] };
  const answers = rows(task).filter(row => row.role === 'agent');
  const keys = answers.map(row => row.annotationSource || row.messageId);
  assert.deepEqual(keys, ['reply:1', 'reply:2', 'reply']);
  for (const key of keys) {
    const item = annotationIdentity(key);
    assert.equal(item.source_message_id, 'reply');
    assert.equal(annotationSourceKey(JSON.parse(JSON.stringify(item))), key);
  }
});

test('pending follow-ups do not enter the assistant trace or user transcript', () => {
  const task = { taskId: 'task', title: 'Fix bug', status: 'running', eventLog: [queued] };
  assert.equal(buildChatTimeline(task, 'running').items.some((item) => item.kind === 'user_input'), false);
  assert.deepEqual(rows(task).filter((row) => row.role === 'user').map((row) => row.text), ['Fix bug']);
});

test('consumed follow-ups become normal user rows between assistant turns', () => {
  const task = { taskId: 'task', title: 'Fix bug', status: 'running', eventLog: [answer('Fixed.'), { type: 'llm_text_phase_resolved', textBlockId: 'first', messagePhase: 'final' }, queued, applied, answer('Tests passed.')] };
  const result = rows(task);
  assert.deepEqual(result.map((row) => row.role), ['user', 'agent', 'user', 'agent']);
  assert.equal(result[2].text, 'Run tests');
  assert.equal(result[1].text, 'Fixed.');
  assert.equal(result[3].traceTimeline[0].text, 'Tests passed.');
  assert.equal(result[1].streaming, false);
  assert.equal(result[3].streaming, true);
  assert.equal(result.some((row) => row.traceTimeline?.some((item) => item.kind === 'user_input')), false);
});
