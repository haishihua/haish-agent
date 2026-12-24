import test from 'node:test';
import assert from 'node:assert/strict';
import { buildChatTimeline } from '../../../src/core/chat-timeline.js';
import { toAgentRun } from '../../../src/features/chat/model/agent-runs.js';
import { appendStreamEvent } from '../../../src/core/stream-events.js';
import { buildToolView, buildSubAgentTimelineItems } from '../../../src/features/chat/model/tool-view.js';

test('background dispatch receipts group without settling children; replay preserves failure', () => {
  const events = ['a', 'b'].flatMap(callId => [
    { type: 'tool_call_started', toolName: 'dispatch_sub_agent', callId },
    { type: 'tool_call_completed', toolName: 'dispatch_sub_agent', callId,
      toolResponse: { operation: 'sub_agent_dispatch', status: 'ok', summary: 'Dispatched', data: { agent_id: callId } } },
  ]);
  const group = (eventLog, status = 'running') => buildChatTimeline({ eventLog, status }).items[0];
  const active = group(events);
  assert.equal(active.tools.length, 2);
  assert.equal(active.summary, 'Sub-agents · 2');
  assert.equal(active.status, 'running');
  assert.equal(buildToolView(active.tools[0]).finalText, '');
  const finished = group([...events,
    { type: 'sub_agent_finished', parentCallId: 'a', status: 'ok', outputSummary: 'done A' },
    { type: 'sub_agent_finished', parentCallId: 'b', status: 'error', outputSummary: 'failed B' },
  ], 'done');
  assert.deepEqual(finished.tools.map(row => row.status), ['done', 'failed']);
  assert.equal(buildToolView(finished.tools[1]).finalText, 'failed B');
});

test('a plain dispatch receipt is not a final answer; background updates stream after parent completion', () => {
  const toolName = 'dispatch_sub_agent';
  let eventLog = [
    { type: 'tool_call_started', callId: 'p', toolName, toolInput: { agent: 'worker', task: '生成 UUID' } },
    { type: 'tool_call_completed', callId: 'p', toolName, outputSummary: 'Dispatched #fed0866ce1e5' },
  ];
  const card = () => buildChatTimeline({ status: 'done', eventLog }).items[0];
  assert.equal(card().status, 'running');
  assert.equal(buildToolView(card()).finalText, '');
  assert.deepEqual(buildToolView(card()).streamLines, []);
  const emit = event => { eventLog = appendStreamEvent(eventLog, { parentCallId: 'p', ...event }); };
  emit({ type: 'sub_agent_answer_delta', message: '生成中' });
  assert.equal(buildSubAgentTimelineItems(buildToolView(card()))[0].text, '生成中');
  emit({ type: 'sub_agent_tool_call_started', callId: 'cmd', toolName: 'exec_command', toolInput: { command: 'uuidgen' } });
  assert.equal(buildSubAgentTimelineItems(buildToolView(card())).at(-1).toolName, 'exec_command');
  emit({ type: 'sub_agent_finished', status: 'ok', outputSummary: 'UUID result' });
  assert.equal(card().status, 'done');
  assert.equal(buildToolView(card()).finalText, 'UUID result');
});

test('management calls are hidden from both event and stored tool paths', () => {
  const toolName = 'manage_sub_agent';
  const toolCalls = ['list', 'send', 'wait', 'stop'].map(action => ({ callId: action, toolName, toolInput: { action } }));
  const eventLog = toolCalls.flatMap(call => ['tool_call_started', 'tool_call_completed'].map(type => ({ ...call, type })));
  for (const events of [eventLog, []]) assert.deepEqual(buildChatTimeline({ status: 'done', eventLog: events, toolCalls }).items, []);
});

test('untitled runs keep a wide task preview across dispatch receipts', () => {
  const task = '检查 ContractReviewConfigServiceImpl 的配置并核对原有业务逻辑与测试覆盖范围';
  const tool = { toolInput: { task } };
  assert.equal(toAgentRun(tool).taskPreview, true);
  tool.toolResponse = { data: { title: task.slice(0, 48) } };
  assert.equal(toAgentRun(tool).name, task);
  assert.equal(toAgentRun(tool).taskPreview, true);
  tool.toolInput.title = '检查配置';
  assert.equal(toAgentRun(tool).name, '检查配置');
  assert.equal(toAgentRun(tool).taskPreview, false);
});

test('live tools override a missing or late queued receipt', () => {
  const toolName = 'dispatch_sub_agent';
  const eventLog = [{ type: 'tool_call_started', callId: 'a', toolName }];
  const current = () => toAgentRun(buildChatTimeline({ status: 'running', eventLog: [...eventLog] }).items[0]);
  assert.equal(current().status, 'queued');
  eventLog.push({ type: 'sub_agent_tool_call_started', parentCallId: 'a', callId: 'child', toolName: 'read_file' });
  assert.equal(current().status, 'running');
  assert.equal(current().step, 'read_file');
  eventLog.push({ type: 'tool_call_completed', callId: 'a', toolName,
    toolResponse: { operation: 'sub_agent_dispatch', data: { agent_id: 'child', status: 'queued' } } });
  assert.equal(current().status, 'running');
  assert.equal(current().step, 'read_file');
  eventLog.push({ type: 'sub_agent_tool_call_completed', parentCallId: 'a', callId: 'child', toolName: 'read_file' });
  assert.equal(current().step, 'read_file');
  eventLog.push({ type: 'sub_agent_tool_call_started', parentCallId: 'a', callId: 'cmd', toolName: 'exec_command' });
  assert.equal(current().step, 'exec_command');
});

test('Agent Runs maps queued, live steps and frozen elapsed time', () => {
  const tool = { status: 'running', toolResponse: { data: { agent_id: 'a', title: 'Review', status: 'queued' } },
    progressEvents: [{ type: 'tool_call_completed', timestamp: '2026-01-01T00:00:00Z' }] };
  assert.equal(toAgentRun(tool).status, 'queued');
  assert.equal(toAgentRun(tool, 'running').status, 'running');
  tool.progressEvents.push({ type: 'sub_agent_tool_call_started', toolName: 'read_file' });
  assert.equal(toAgentRun(tool).step, 'read_file');
  tool.progressEvents.push({ type: 'sub_agent_finished', timestamp: '2026-01-01T00:00:03Z' });
  const run = toAgentRun({ ...tool, status: 'done' });
  assert.equal(run.endedAt - run.startedAt, 3000);
  assert.equal(run.name, 'Review');
  assert.equal(run.step, '');
});
