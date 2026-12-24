import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { ChatPanel } from '../../src/features/chat/components/ChatPanel.jsx';
import { AppTooltipProvider } from '../../src/shared/ui/PortalTooltip.jsx';
import { createDeployHandlers } from '../../src/features/tasks/hooks/createDeployHandlers.js';
import { createTaskControlHandlers } from '../../src/features/conversations/hooks/draft-handlers/task-control.js';
import { buildChatRows } from '../../src/features/app/model/chat-rows.js';
import { normalizeRuntimeEvent, runtimeEventToLog } from '../../src/core/runtime-events.js';
import '../../styles.css';

const requests = [];
const actions = [];
const actionReceipts = [];
const toLog = (event) => runtimeEventToLog(normalizeRuntimeEvent(event));
const makeEvent = (type, id, message) => ({
  type, event_id: `${type}-${id}`, task_id: 'task-a', conversation_id: 'a',
  created_at: new Date().toISOString(),
  payload: { input_id: id, message, mode: type === 'task_input_queued' ? 'follow_up' : 'steering' },
});
let postedImages;
let finishFirstRead;
let reads = 0;
const originalFetch = window.fetch;
window.fetch = (url, options = {}) => {
  if (!String(url).includes('/api/')) return originalFetch(url, options);
  if (url.startsWith('/api/approvals/state')) return Promise.resolve(Response.json({ mode: 'strict' }));
  if (url.endsWith('/api/llm/models')) return Promise.resolve(Response.json({ models: ['model'], default_model: 'model' }));
  if (url.endsWith('/inputs') && options.method === 'POST') {
    const { message, image_attachments } = JSON.parse(options.body);
    postedImages = image_attachments;
    return new Promise((resolve) => requests.push((id) => resolve(id
      ? Response.json({ accepted: true, input_id: id, event: makeEvent('task_input_queued', id, message) })
      : Response.json({ detail: 'Rejected' }, { status: 409 }))));
  }
  if (url.endsWith('/inputs')) {
    reads++;
    if (reads === 1) return new Promise((resolve) => {
      finishFirstRead = () => resolve(Response.json({ inputs: [{ id: 'stale', text: 'stale' }] }));
    });
    return Promise.resolve(Response.json({ inputs: [] }));
  }
  if (url.includes('/inputs/')) {
    actions.push([options.method, url]);
    if (url.endsWith('/steer')) return new Promise((resolve) => actionReceipts.push((status = 202) => {
      const id = url.split('/').at(-2);
      resolve(Response.json({ event: makeEvent('task_input_promoted', id, 'Follow up') }, { status }));
    }));
    return Promise.resolve(Response.json({}));
  }
  return Promise.reject(new Error(`Unexpected fixture request ${url}`));
};

const root = createRoot(document.querySelector('#root'));
const conversationIdRef = { current: 'a' };
const providerOptions = [{ id: 'fixture', provider: 'fixture', defaultModelId: 'model', modelOptions: ['model'] }];
const runtimes = new Map();
const rowCache = new WeakMap();
let draft;
function stateFor(owner) {
  if (!runtimes.has(owner)) {
    const taskId = `task-${owner}`;
    runtimes.set(owner, { taskOrder: [taskId], tasksById: { [taskId]: {
      taskId, conversationId: owner, title: 'Initial request', status: 'running',
      eventLog: [{ type: 'tool_call_started', callId: 'long-tool', toolName: 'exec_command', inputSummary: 'Long-running tool' }],
    } } });
  }
  return runtimes.get(owner);
}
const { queueTaskInput, steerTaskInput } = createTaskControlHandlers({
  API_BASE: '', apiFetch: window.fetch, buildApiHeaders: () => ({}),
  updateTaskRuntimeState: (change, owner) => {
    runtimes.set(owner, change(stateFor(owner)));
    render(draft, conversationIdRef.current);
  },
});
function render(text, owner = 'a', eventLog) {
  draft = text;
  conversationIdRef.current = owner;
  const taskId = `task-${owner}`;
  let state = stateFor(owner);
  if (eventLog) {
    state = { ...state, tasksById: { ...state.tasksById, [taskId]: { ...state.tasksById[taskId], eventLog } } };
    runtimes.set(owner, state);
  }
  const task = state.tasksById[taskId];
  const { handleDeploy } = createDeployHandlers({
    conversationIdRef, conversationId: owner, selectedConversationId: owner, conversationReady: true,
    draftConversationRef: { current: null }, viewModeRef: { current: 'chat' }, queueTaskInput,
    getRuntime: () => ({ busy: true, activeTaskId: taskId, taskRuntimeState: state }), showToast() {},
  });
  const messages = buildChatRows({ agentOptions: [], chatMessageRowsCache: rowCache,
    conversationId: owner, currentConversation: {}, settledRuntimeTaskIds: new Set(), taskRuntimeState: state });
  flushSync(() => root.render(<AppTooltipProvider>
    <ChatPanel conversationId={owner} running petTask={task} petRunState="running"
      messages={messages} onSteerInput={steerTaskInput}
      draft={draft} onDraftChange={(value) => { draft = value; }} onSend={handleDeploy}
      providerOptions={providerOptions} agentOptions={[{ id: 'agent', label: 'Agent' }]} defaultAgentId="agent" />
  </AppTooltipProvider>));
}
function append(event, owner = 'a') {
  const state = stateFor(owner);
  const taskId = `task-${owner}`;
  runtimes.set(owner, { ...state, tasksById: { ...state.tasksById,
    [taskId]: { ...state.tasksById[taskId], eventLog: [...state.tasksById[taskId].eventLog, event] } } });
  render(draft, conversationIdRef.current);
}

const frame = () => new Promise(requestAnimationFrame);
const rows = () => [...document.querySelectorAll('.aui-message-queue li')];
const buttons = () => [...document.querySelectorAll('.aui-message-queue button')];
const inline = () => [...document.querySelectorAll('.chat-timeline-user-input')].filter((el) => el.checkVisibility());
const visible = (button) => getComputedStyle(button).visibility === 'visible' && !button.disabled;
const check = (condition, name) => { if (!condition) throw new Error(name); };
async function waitFor(condition, name) {
  const deadline = performance.now() + 700;
  while (!condition()) {
    check(performance.now() < deadline, name);
    await frame();
  }
}
const submitted = () => !document.querySelector('.chat-send.is-submitting');
async function send(text) {
  render(text);
  const before = requests.length;
  document.querySelector('.chat-send[type="submit"]').click();
  await frame();
  const row = rows().at(-1);
  check(rows().length === 1 && row.textContent.includes(text) && requests.length === before + 1, 'missing first-frame card or POST');
  check(draft === '', `composer was not cleared with the first-frame card: ${JSON.stringify(draft)}`);
  check(buttons().every((button) => button.disabled && !visible(button)), 'premature action');
  return row;
}

async function checkQueue() {
  render('');
  await frame();
  const first = await send('Follow up');
  const queue = document.querySelector('.aui-message-queue');
  const queueStyle = getComputedStyle(queue);
  check(queueStyle.overflowX === 'visible' && queueStyle.overflowY === 'visible' && queueStyle.maxHeight === 'none',
    'queue must stay a light stack, not a scroll region');
  const entry = first.getAnimations().find((a) => a.animationName === 'aui-queue-enter');
  requests.at(-1)('early');
  finishFirstRead();
  await waitFor(submitted, 'receipt missing');
  check(rows().length === 1 && rows()[0] === first && reads === 1, 'late poll changed the queue');
  if (entry?.playState === 'running') check(!buttons().some(visible), 'action visible during entry');
  await entry?.finished;
  await frame();
  check(first === rows()[0] && buttons().every(visible), 'remounted or missing actions after entry');
  buttons()[1].click();
  await frame();
  check(!rows().length && inline().length === 1 && inline()[0].innerText === 'Follow up', 'send now must be inline in the first frame');
  check(actions[0]?.join(' ') === 'POST /api/tasks/task-a/inputs/early/steer', 'wrong steer identity');
  // The backend has neither acknowledged nor consumed the message yet.
  await new Promise((resolve) => setTimeout(resolve, 1100));
  check(inline().length === 1 && !rows().length, 'waiting for HTTP hid or duplicated the instruction');
  actionReceipts.at(-1)();
  await frame();
  append(toLog(makeEvent('task_input_promoted', 'early', 'Follow up')));
  append({ type: 'tool_call_started', callId: 'next-tool', toolName: 'exec_command' });
  append({ type: 'task_input_applied', inputs: [{ input_id: 'early', message: 'Follow up', mode: 'steering' }] });
  check(inline().length === 1 && !rows().length, 'receipt or applied event duplicated the instruction');
  check(document.querySelectorAll('.chat-message-row.user').length === 1, 'steering became a standalone user row');

  // Rejected steering restores the card and removes only its optimistic trace.
  const rejected = await send('Rejected steering');
  requests.at(-1)('reject');
  await waitFor(submitted, 'reject queue receipt missing');
  await Promise.all(rejected.getAnimations().map((a) => a.finished));
  buttons()[1].click();
  await frame();
  check(inline().length === 2 && !rows().length, 'second steering was not immediate');
  actionReceipts.at(-1)(500);
  await waitFor(() => rows().length === 1 && inline().length === 1, 'failed steering did not restore card');
  buttons()[2].click();
  await waitFor(() => !rows().length, 'remove after failure failed');

  const second = await send('Slow receipt');
  await Promise.all(second.getAnimations().map((a) => a.finished));
  check(buttons().every((button) => button.disabled && !visible(button)), 'actions before slow receipt');
  requests.at(-1)('late');
  await waitFor(submitted, 'slow receipt missing');
  check(rows()[0] === second && buttons().every(visible), 'receipt replayed animation');
  buttons()[2].click();
  await waitFor(() => !rows().length, 'delete failed');

  await send('Edit this');
  append({ type: 'task_input_queued', inputId: 'edit', inputMode: 'follow_up', message: 'Edit this',
    imageAttachments: [{ image_id: 'img-edit', path: '/uploads/test.png', mime: 'image/png' }] });
  requests.at(-1)('edit');
  await waitFor(submitted, 'edit receipt missing');
  render('Existing draft');
  buttons()[0].click();
  await waitFor(() => !rows().length, 'edit did not withdraw');
  check(draft === 'Existing draft\nEdit this', 'edit lost text');
  check(actions.at(-1).join(' ') === 'DELETE /api/tasks/task-a/inputs/edit', 'edit withdrew wrong input');

  check(document.querySelector('.chat-composer-images img')?.src.includes('test.png'), 'edit lost image preview');
  await send('Edited');
  check(postedImages?.[0]?.image_id === 'img-edit', 'resend lost image');
  requests.at(-1)('resent');
  await waitFor(submitted, 'resend receipt missing');
  buttons()[2].click();
  await waitFor(() => !rows().length, 'remove resend failed');

  await send('Retry me');
  requests.at(-1)(null);
  await waitFor(submitted, 'rejection missing');
  check(!rows().length && draft === 'Retry me', 'failure lost draft or left queued row');
  await send('Already consumed');
  append({ type: 'task_input_applied', inputs: [{ input_id: 'done', message: 'Already consumed', mode: 'steering' }] });
  requests.at(-1)('done');
  await waitFor(submitted, 'consumed receipt missing');
  check(!rows().length, 'late receipt resurrected applied message');
  await send('Only in A');
  render('Draft in B', 'b');
  requests.at(-1)('other');
  await waitFor(submitted, 'late receipt missing');
  check(!rows().length && draft === 'Draft in B', 'receipt crossed conversations');
}

window.queueFixture = { render, requests, actionReceipts, append };
const result = document.querySelector('#result');
checkQueue().then(() => {
  result.textContent = 'PASS: immediate inline steering, delayed receipt, deduplication, rollback, queue timing, navigation';
}, (error) => {
  result.textContent = `FAIL: ${error.message}`;
  console.error(error);
});
