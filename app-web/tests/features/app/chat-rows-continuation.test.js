import test from 'node:test';
import assert from 'node:assert/strict';
import { buildChatRows } from '../../../src/features/app/model/chat-rows.js';
import { latestChatTaskId } from '../../../src/features/app/model/chat-rows.js';

test('子代理结果展示名称和正文，普通用户原文不变', () => {
  const displayText = '[SubAgent #123456789abc completed] 睡眠结束\n第二行\n[SubAgent #abcdef123456 cancelled]';
  const parent = task({ taskId: 'p', displayText, eventLog: ['123456789abc', 'abcdef123456'].map((agent_id, i) => ({
    type: 'tool_call_completed', callId: agent_id, toolName: 'dispatch_sub_agent',
    toolResponse: { operation: 'sub_agent_dispatch', data: { agent_id, title: `睡眠测试-${i + 1}` } },
  })) });
  const result = task({ taskId: 'r', displayText, description: 'Scheduled run child-abc: ' + displayText });
  const state = { taskOrder: ['p', 'r'], tasksById: { p: parent, r: result } };
  const cache = new WeakMap();
  const users = build(state, cache, 'zh').filter(row => row.role === 'user');
  const english = build(state, cache, 'en').find(row => row.childResults);
  assert.equal(english.text, '睡眠测试-1 睡眠结束\n第二行\n睡眠测试-2 Cancelled');
  assert.equal(users[0].text, displayText);
  assert.equal(users[1].text, '睡眠测试-1 睡眠结束\n第二行\n睡眠测试-2 已取消');
});

function writeEvent(callId, path, added) {
  return {
    type: 'tool_call_completed', callId, toolName: 'write_file',
    toolResponse: { status: 'resolved', subject: { path }, data: { added_lines: added, removed_lines: 0 } },
  };
}

function task(overrides) {
  return {
    conversationId: 'conv', status: 'done', stage: 'done', title: '原问题', displayText: '原问题',
    createdAt: '2026-12-16T00:00:00Z', completedAt: '2026-12-16T00:00:01Z',
    runtimeHydrated: true, eventLog: [], toolCalls: [], ...overrides,
  };
}

function build(state, cache = new WeakMap(), locale) {
  return buildChatRows({
    locale,
    agentOptions: [], chatMessageRowsCache: cache, conversationId: 'conv',
    currentConversation: null, settledRuntimeTaskIds: new Set(), taskRuntimeState: state,
  });
}

test('续跑任务把两段 agent 轨迹、改文件和最终回答合成同一轮', () => {
  const source = task({
    taskId: 'source', status: 'cancelled', userMessageId: 'user-1', assistantMessageId: 'assistant-1',
    eventLog: [writeEvent('call-1', 'src/a.js', 2)],
  });
  const continuation = task({
    taskId: 'next', continuationOfTaskId: 'source', userMessageId: 'hidden-user',
    assistantMessageId: 'assistant-2', createdAt: '2026-12-16T00:00:02Z',
    answerText: '续跑后的回答', eventLog: [writeEvent('call-2', 'src/b.js', 3)],
  });
  const state = {
    latestTaskId: 'next', activeTaskId: null, taskOrder: ['source', 'next'],
    tasksById: { source, next: continuation },
  };

  const rows = build(state);

  assert.equal(rows.filter((row) => row.role === 'user').length, 1);
  assert.equal(rows[0].text, '原问题');
  assert.equal(rows[0].taskId, 'source');
  assert.equal(rows[0].editTaskId, 'next');
  assert.equal(rows[0].status, 'done');
  assert.equal(rows.filter((row) => row.role === 'agent').length, 1);
  const agent = rows.find((row) => row.role === 'agent');
  assert.equal(agent.id, 'source-agent');
  assert.equal(agent.taskId, 'next');
  assert.equal(agent.text, '续跑后的回答');
  assert.deepEqual(agent.changedFiles.files.map((file) => file.path).sort(), ['src/a.js', 'src/b.js']);
  assert.equal(agent.changedFiles.totalAdditions, 5);
  assert.equal(latestChatTaskId(state), 'next');
});

test('先渲染源任务再收到续跑任务时，缓存命中仍会合并到原行', () => {
  const cache = new WeakMap();
  const source = task({
    taskId: 'source', status: 'cancelled', userMessageId: 'user-1',
    eventLog: [writeEvent('call-1', 'src/a.js', 2)],
  });
  const state = {
    latestTaskId: 'source', activeTaskId: null, taskOrder: ['source'],
    tasksById: { source },
  };
  const first = build(state, cache);
  assert.equal(first.length, 2);

  const continuation = task({
    taskId: 'next', continuationOfTaskId: 'source', answerText: '接续回答',
    status: 'done', userMessageId: 'hidden-user',
    eventLog: [writeEvent('call-2', 'src/b.js', 1)],
  });
  const merged = build({
    ...state, latestTaskId: 'next', taskOrder: ['source', 'next'],
    tasksById: { source, next: continuation },
  }, cache);

  assert.equal(merged.filter((row) => row.role === 'agent').length, 1);
  assert.equal(merged.find((row) => row.role === 'agent').text, '接续回答');
  assert.equal(merged.find((row) => row.role === 'user').status, 'done');
  assert.equal(merged.find((row) => row.role === 'agent').changedFiles.count, 2);
});

test('续跑任务退回取消时仍只保留原用户气泡和一条可再次续跑的 agent 行', () => {
  const source = task({ taskId: 'source', status: 'cancelled', userMessageId: 'user-1' });
  const continuation = task({
    taskId: 'next', continuationOfTaskId: 'source', status: 'cancelled', userMessageId: 'hidden-user',
    answerText: '', completedAt: null,
  });
  const rows = build({
    latestTaskId: 'next', activeTaskId: null, taskOrder: ['source', 'next'],
    tasksById: { source, next: continuation },
  });

  const agents = rows.filter((row) => row.role === 'agent');
  assert.equal(agents.length, 1);
  assert.equal(agents[0].taskId, 'next');
  assert.equal(agents[0].status, 'cancelled');
  assert.equal(rows.filter((row) => row.role === 'user').length, 1);
});

test('续跑失败后合并行仍指向续跑任务，重试作用于新任务', () => {
  const source = task({ taskId: 'source', status: 'cancelled', userMessageId: 'user-1' });
  const failed = task({
    taskId: 'next', continuationOfTaskId: 'source', status: 'failed',
    userMessageId: 'hidden-user', answerText: '', error: '模型超时', completedAt: null,
  });
  const rows = build({
    latestTaskId: 'next', activeTaskId: null, taskOrder: ['source', 'next'],
    tasksById: { source, next: failed },
  });

  const agents = rows.filter((row) => row.role === 'agent');
  assert.equal(agents.length, 1);
  assert.equal(agents[0].taskId, 'next');
  assert.equal(agents[0].status, 'failed');
  assert.equal(agents[0].text, '模型超时');
  assert.equal(rows[0].taskId, 'source');
  assert.equal(rows[0].editTaskId, 'next');
  assert.equal(rows[0].status, 'failed');
});
