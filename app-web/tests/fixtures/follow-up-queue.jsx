import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { ChatPanel } from '../../src/features/chat/components/ChatPanel.jsx';
import { AppTooltipProvider } from '../../src/shared/ui/PortalTooltip.jsx';
import { createDeployHandlers } from '../../src/features/tasks/hooks/createDeployHandlers.js';
import { createTaskControlHandlers } from '../../src/features/conversations/hooks/draft-handlers/task-control.js';
import '../../styles.css';

// Hold the POST independently of the animation, including across conversation switches.
const requests = [];
const actions = [];
let finishFirstRead;
let reads = 0;
const originalFetch = window.fetch;
window.fetch = (url, options = {}) => {
  if (!String(url).includes('/api/')) return originalFetch(url, options);
  if (url.startsWith('/api/approvals/state')) return Promise.resolve(Response.json({}));
  if (url.endsWith('/api/llm/models')) return Promise.resolve(Response.json({ models: ['model'], default_model: 'model' }));
  if (url.endsWith('/inputs') && options.method === 'POST') {
    return new Promise((resolve) => requests.push((id) => resolve(id
      ? Response.json({ accepted: true, input_id: id })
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
    return Promise.resolve(Response.json({}));
  }
  return Promise.reject(new Error(`Unexpected fixture request ${url}`));
};

const root = createRoot(document.querySelector('#root'));
const conversationIdRef = { current: 'a' };
const providerOptions = [{ id: 'fixture', provider: 'fixture', defaultModelId: 'model', modelOptions: ['model'] }];
const { queueTaskInput } = createTaskControlHandlers({ API_BASE: '', apiFetch: window.fetch, buildApiHeaders: () => ({}) });
let draft;
function render(text, owner = 'a', eventLog = []) {
  draft = text;
  conversationIdRef.current = owner;
  const taskId = `task-${owner}`;
  const { handleDeploy } = createDeployHandlers({
    conversationIdRef, conversationId: owner, selectedConversationId: owner, conversationReady: true,
    draftConversationRef: { current: null }, viewModeRef: { current: 'chat' }, queueTaskInput,
    getRuntime: () => ({ busy: true, activeTaskId: taskId, taskRuntimeState: {} }), showToast() {},
  });
  flushSync(() => root.render(<AppTooltipProvider>
    <ChatPanel conversationId={owner} running petTask={{ taskId, eventLog }} petRunState="running"
      messages={[{ id: taskId, taskId, role: 'user', status: 'running', text: 'Initial request' }]}
      draft={draft} onDraftChange={(value) => { draft = value; }} onSend={handleDeploy}
      providerOptions={providerOptions} agentOptions={[{ id: 'agent', label: 'Agent' }]} defaultAgentId="agent" />
  </AppTooltipProvider>));
}

const frame = () => new Promise(requestAnimationFrame);
const rows = () => [...document.querySelectorAll('.aui-message-queue li')];
const buttons = () => [...document.querySelectorAll('.aui-message-queue button')];
const visible = (button) => getComputedStyle(button).visibility === 'visible' && !button.disabled;
const check = (condition, name) => { if (!condition) throw new Error(name); };
async function waitFor(condition, name) {
  const deadline = performance.now() + 600;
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
  check(rows().length === 1 && row.textContent.includes(text) && requests.length === before + 1, 'missing or duplicate first-frame card or POST');
  check(buttons().slice(-2).every((button) => button.disabled && getComputedStyle(button).visibility === 'hidden'), 'premature action');
  return row;
}

async function checkQueue() {
  render('');
  await frame();
  const first = await send('Follow up');
  const entry = first.getAnimations().find((a) => a.animationName === 'aui-queue-enter');
  requests.at(-1)('early');
  finishFirstRead();
  await waitFor(submitted, 'receipt missing');
  check(rows().length === 1 && rows()[0] === first && reads === 1, 'late poll changed the queue or POST triggered a read');
  check(!buttons()[0].disabled, 'receipt missing');
  if (entry?.playState === 'running') check(!buttons().some(visible), 'action visible during entry');
  await entry?.finished;
  await frame();
  check(first === rows()[0] && buttons().every(visible), 'remounted or missing actions after entry');
  buttons()[0].click();
  await waitFor(() => !rows().length, 'steer failed');
  check(!rows().length && actions[0]?.join(' ') === 'POST /api/tasks/task-a/inputs/early/steer', 'wrong steer identity');

  const second = await send('Slow receipt');
  await Promise.all(second.getAnimations().map((a) => a.finished));
  await frame();
  check(buttons().every((button) => button.disabled && getComputedStyle(button).visibility === 'hidden'), 'actions before slow receipt');
  requests.at(-1)('late');
  await waitFor(submitted, 'slow receipt missing');
  check(rows()[0] === second && buttons().every(visible), 'receipt replayed animation');
  buttons()[1].click();
  await waitFor(() => !rows().length, 'delete failed');
  check(!rows().length && actions[1]?.join(' ') === 'DELETE /api/tasks/task-a/inputs/late', 'wrong delete identity');

  await send('Retry me');
  requests.at(-1)(null);
  await waitFor(submitted, 'rejection missing');
  check(!rows().length && draft === 'Retry me', 'failure lost draft or left queued row');
  await send('Already consumed');
  render('', 'a', [{ type: 'task_input_applied', inputs: [{ input_id: 'done' }] }]);
  requests.at(-1)('done');
  await waitFor(submitted, 'consumed receipt missing');
  check(!rows().length, 'late receipt resurrected applied message');
  await send('Only in A');
  render('Draft in B', 'b');
  requests.at(-1)('other');
  await waitFor(submitted, 'late receipt missing');
  check(!rows().length && draft === 'Draft in B', 'receipt crossed conversations');
}

const result = document.querySelector('#result');
checkQueue().then(() => {
  result.textContent = 'PASS: first frame, receipt timing, actions, failure, consumption, navigation';
}, (error) => {
  result.textContent = `FAIL: ${error.message}`;
  console.error(error);
});
