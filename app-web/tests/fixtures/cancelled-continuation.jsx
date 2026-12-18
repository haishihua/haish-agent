// Offline browser check: cancelled latest turn exposes 续跑 and sends its default message.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { ChatPanel } from '../../src/features/chat/components/ChatPanel.jsx';
import { AppTooltipProvider } from '../../src/shared/ui/PortalTooltip.jsx';
import { buildChatRows } from '../../src/features/app/model/chat-rows.js';
import { setLocale } from '../../src/shared/lib/locale.js';
import '../../styles.css';

setLocale('zh');
const root = createRoot(document.getElementById('root'));
const report = document.getElementById('checks');
const checks = [];
function check(ok, label) {
  checks.push(`${ok ? 'PASS' : 'FAIL'} ${label}`);
  report.textContent = checks.join('\n');
  if (!ok) throw new Error(label);
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 20));
const errors = [];
window.addEventListener('unhandledrejection', (event) => errors.push(String(event.reason)));
window.addEventListener('error', (event) => errors.push(event.message));
const originalFetch = window.fetch;
window.fetch = (input, init) => {
  if (String(input).endsWith('/api/llm/models')) {
    const body = JSON.parse(init.body);
    return Promise.resolve(Response.json({ provider: body.provider, models: [body.model || 'fixture-model'],
      default_model: body.model || 'fixture-model' }));
  }
  if (String(input).includes('/api/approvals/state')) return Promise.resolve(Response.json({ mode: 'smart' }));
  if (String(input).includes('/api/')) return Promise.reject(new Error('Unexpected live API request'));
  return originalFetch(input, init);
};

const render = (content) => flushSync(() => root.render(<AppTooltipProvider>{content}</AppTooltipProvider>));
const baseTask = {
  conversationId: 'continuation-fixture', title: '原问题', displayText: '原问题',
  status: 'cancelled', stage: 'done', createdAt: '2026-12-16T00:00:00Z',
  completedAt: '2026-12-16T00:00:01Z', originViewMode: 'chat', runtimeHydrated: true,
  eventLog: [], toolCalls: [],
};
const source = { ...baseTask, taskId: 'source', userMessageId: 'source-user' };
const continuation = {
  ...baseTask, taskId: 'next', continuationOfTaskId: 'source', userMessageId: 'hidden-user',
  title: '继续执行任务', displayText: '继续执行任务',
};
const rowsFor = (tasks) => buildChatRows({
  agentOptions: [], chatMessageRowsCache: new WeakMap(), conversationId: 'continuation-fixture',
  currentConversation: null, settledRuntimeTaskIds: new Set(),
  taskRuntimeState: {
    latestTaskId: tasks.at(-1).taskId,
    taskOrder: tasks.map((task) => task.taskId),
    tasksById: Object.fromEntries(tasks.map((task) => [task.taskId, task])),
  },
});

const calls = [];
const edits = [];
const configKey = 'haish_run_config_v1:fixture:chat:continuation-fixture';
localStorage.setItem(configKey, JSON.stringify({ providerId: 'fixture', modelId: 'fixture-model', reasoningEffort: null }));
let running = false;
let latest = 'source';
let messages = rowsFor([source]);
let controlledDraft;
const draw = () => render(
  <ChatPanel conversationId="continuation-fixture" messages={messages} latestTaskId={latest}
    selectionStorageKey={configKey} running={running}
    providerOptions={[{ id: 'fixture', provider: 'fixture', defaultModelId: 'fixture-model', modelOptions: ['fixture-model'] }]}
    {...(controlledDraft !== undefined ? { draft: controlledDraft, onDraftChange: (next) => { controlledDraft = next; } } : {})}
    onSend={(...args) => { calls.push(args); return true; }}
    onEditMessage={(taskId, text) => { edits.push({ taskId, text }); return true; }} onToast={() => {}} />,
);

async function run() {
  draw();
  await tick();
  await tick();
  const list = document.querySelector('.chat-message-list');
  check(!list.textContent.includes('继续执行任务'), '默认续跑消息不渲染成用户气泡');
  check(list.textContent.includes('原问题'), '原始用户气泡保留');
  const button = document.querySelector('.chat-send.is-continue');
  check(button?.getAttribute('aria-label') === '续跑' && button.textContent.trim() === ''
    && button.querySelector('svg')?.getAttribute('fill') === 'none'
    && Boolean(button.querySelector('svg path')),
    '取消后的空输入框只显示描边三角按钮，不显示续跑文字');
  check(!document.querySelector('.chat-send-label'),
    '续跑按钮没有文字标签');
  const trigger = document.querySelector('.chat-send-tooltip-trigger');
  trigger.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }));
  await new Promise((resolve) => setTimeout(resolve, 430));
  check(![...document.querySelectorAll('.portal-tooltip, .chat-send-label')]
    .some((node) => node.textContent.includes('续跑')),
    '续跑按钮没有额外提示文案');
  trigger.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }));
  document.querySelector('.chat-composer').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await tick();
  await tick();
  check(calls.length === 1, '回车/提交只发送一笔续跑请求');
  check(calls[0][0] === '继续执行任务' && calls[0][7] === '继续执行任务',
    '续跑发送默认消息“继续执行任务”');
  check(calls[0][1] === null && Array.isArray(calls[0][4]) && calls[0][4].length === 0,
    '续跑不携带附件或图片');
  check(calls[0][11] === 'source', '续跑请求携带 source 作为 continuation_of_task_id');

  controlledDraft = '补充要求';
  draw();
  await tick();
  await tick();
  check(!document.querySelector('.chat-send.is-continue')
    && document.querySelector('.chat-send')?.getAttribute('aria-label') === '发送',
    '输入文字后恢复普通发送，不覆盖用户输入');
  document.querySelector('.chat-composer').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await tick();
  await tick();
  check(calls.length === 2 && calls[1][0] === '补充要求' && calls[1][11] === null,
    '有文字时按普通消息发送，不带续跑关联');

  controlledDraft = '';
  latest = 'next';
  messages = rowsFor([source, continuation]);
  draw();
  await tick();
  await tick();
  check(document.querySelectorAll('.chat-message-list .chat-message-row.user').length === 1,
    '合并后的续跑取消轮次仍只有一个用户气泡');
  check(document.querySelector('.chat-send.is-continue')?.getAttribute('aria-label') === '续跑',
    '续跑再次取消后仍可再次续跑');
  const editButton = () => document.querySelector('button[aria-label="编辑消息"]');
  check(Boolean(editButton()), '合并续跑取消轮次仍可编辑原始用户消息');
  editButton().click();
  await tick();
  const editor = document.querySelector('.aui-edit-message textarea');
  check(editor?.value === '原问题', '合并续跑后的编辑框载入原始用户消息');
  document.querySelector('.aui-edit-message .aui-edit-send')?.click();
  await tick();
  check(edits.length === 1 && edits[0].taskId === 'next' && edits[0].text === '原问题',
    '合并续跑后的编辑重发指向最新续跑任务');
  check(!document.querySelector('.aui-edit-message'), '编辑重发完成后收起编辑框');
  const before = calls.length;
  document.querySelector('.chat-send.is-continue').click();
  await tick();
  await tick();
  check(calls.length === before + 1 && calls.at(-1)[11] === 'next',
    '点击续跑按钮指向最新任务 next');

  messages = rowsFor([source, { ...continuation, status: 'done', stage: 'done' }]);
  draw();
  await tick();
  await tick();
  const userBubble = document.querySelector('.chat-message-row.user .chat-bubble');
  check(userBubble && !userBubble.classList.contains('cancelled')
    && getComputedStyle(userBubble).opacity === '1',
    '续跑完成后原用户消息恢复高亮');
  check(!document.querySelector('.chat-send.is-continue')
    && document.querySelector('.chat-send')?.getAttribute('aria-label') === '发送',
    '最新轮次完成后不再显示续跑');
  check(Boolean(editButton()), '续跑完成后原始用户消息仍可编辑重发');

  running = true;
  draw();
  await tick();
  check(!document.querySelector('.chat-send.is-continue') && document.querySelector('.chat-send.stop[aria-label="停止"]'),
    '运行中恢复停止按钮，不显示续跑');
  check(errors.length === 0, '无页面错误');
}

run().catch((error) => {
  checks.push(`FAIL ${error.message}`);
  report.textContent = checks.join('\n');
}).finally(() => {
  window.fetch = originalFetch;
  report.dataset.result = checks.some((line) => line.startsWith('FAIL')) ? 'FAIL' : 'PASS';
});
