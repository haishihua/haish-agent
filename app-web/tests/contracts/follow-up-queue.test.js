import test from 'node:test';
import assert from 'node:assert/strict';
import { buildChatRows } from '../../src/features/app/model/chat-rows.js';
import { buildChatTimeline } from '../../src/core/chat-timeline.js';
import { reconcileFollowUps } from '../../src/features/chat/hooks/useFollowUpQueue.js';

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
