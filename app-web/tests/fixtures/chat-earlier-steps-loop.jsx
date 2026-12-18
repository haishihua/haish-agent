// Exercise the real message window, timer, runtime reader and timeline offline.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { ChatPanel } from '../../src/features/chat/components/ChatPanel.jsx';
import { AppTooltipProvider } from '../../src/shared/ui/PortalTooltip.jsx';
import { buildChatRows } from '../../src/features/app/model/chat-rows.js';
import { normalizeRuntimeEvents } from '../../src/core/runtime-events.js';
import { taskDetailToRuntimeTask, taskSummaryToRuntimeTask } from '../../src/core/task-runtime.js';
import { createTaskRuntimeRestoreHandlers } from '../../src/features/conversations/hooks/draft-handlers/task-runtime-restore.js';
import '../../styles/base.css';
import '../../styles/chat.css';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const root = createRoot(document.getElementById('root'));
const providerOptions = [{ id: 'fixture', provider: 'fixture', defaultModelId: 'fixture-model', modelOptions: ['fixture-model'] }];
const originalFetch = window.fetch;
window.fetch = (input, init) => String(input).includes('/api/')
  ? Promise.reject(new Error('Unexpected API call in offline fixture')) : originalFetch(input, init);
const records = Array.from({ length: 26 }, (_, index) => ({
  conversation_id: 'offline', task_id: `turn-${index}`, execution_mode: 'chat', title: `Question ${index}`,
  has_steps: index === 1 ? undefined : index !== 23,
  inherited: index === 22,
  status: index === 24 ? 'cancelled' : 'done', answer_text: `Answer ${index}`,
  created_at: '2026-10-12T00:00:00Z', updated_at: '2026-10-12T00:00:12Z', completed_at: '2026-10-12T00:00:12Z',
}));
const taskOrder = records.map(record => record.task_id);
const log = [];
const tasksById = {};
const chatMessageRowsCache = new WeakMap();
const event = (id) => ({ event_id: id, type: 'agent_progress_delta', payload: { message: `step-${id}` } });
const { fetchTaskRuntimeDetail } = createTaskRuntimeRestoreHandlers({
  API_BASE: '', normalizeRuntimeEvents, taskRuntimeFetchesRef: { current: new Map() }, taskRuntimeEventCacheRef: { current: new Map() },
  async apiFetch(url, { signal }) {
    log.push(url);
    await sleep(70);
    signal.throwIfAborted();
    const record = records.find(r => url.startsWith(`/api/tasks/${r.task_id}?`) || url.startsWith(`/api/tasks/${r.task_id}/`));
    if (!record) throw new Error('Wrong task');
    if (record.task_id === 'turn-1') return Response.json({ ...record, events: [
      { type: 'run_started', event_id: 'start' },
      { type: 'llm_answer_delta', event_id: 'answer', payload: { delta: record.answer_text } },
      { type: 'run_finished', event_id: 'end' },
    ] });
    if (record.task_id === 'turn-2') return Response.json({ ...record, events: [
      { type: 'todo_updated', event_id: 'todo', payload: { items: [{ content: 'Verify', status: 'completed' }] } },
    ] });
    if (url.endsWith('before_event_id=tail')) return Response.json({ ...record, events: [event('first')] });
    return Response.json({ ...record, truncated: true, earlier_cursor: 'tail', events: [event('tail')] });
  },
});
async function load(conversationId, taskId, signal) {
  const { normalizedTask } = await fetchTaskRuntimeDetail(taskId, conversationId, signal);
  tasksById[taskId] = taskDetailToRuntimeTask(normalizedTask);
  draw();
  return true;
}
function draw() {
  const messages = buildChatRows({ agentOptions: [], chatMessageRowsCache, conversationId: 'offline',
    settledRuntimeTaskIds: new Set(taskOrder), taskRuntimeState: { taskOrder, tasksById } });
  flushSync(() => root.render(<AppTooltipProvider>
    <ChatPanel conversationId="offline" messages={messages} providerOptions={providerOptions} onLoadTaskSteps={load} />
  </AppTooltipProvider>));
}
const show = async () => {
  flushSync(() => root.render(null));
  log.length = 0;
  for (const record of records) tasksById[record.task_id] = taskSummaryToRuntimeTask(record);
  draw();
  await sleep(180);
};
window.__earlierStepsShow = show;
window.__earlierStepsSnapshot = () => ({ requests: log.slice(), hydrated: taskOrder.filter(id => tasksById[id].runtimeHydrated) });
window.__earlierStepsChecks = async () => {
  const results = [];
  const check = (condition, name) => {
    results.push({ name, pass: Boolean(condition) });
    document.getElementById('checks').textContent = results.map(r => `${r.pass ? 'PASS' : 'FAIL'} ${r.name}`).join('\n');
  };
  await show();
  check(log.length === 0, 'Opening settled turns does not request any steps');
  const row = id => document.querySelector(`[data-message-id="turn-${id}-agent"]`);
  const timer = id => row(id)?.querySelector('.chat-timeline-time-icon')?.parentElement;
  const isStatic = id => timer(id)?.matches('.chat-timeline-elapsed-pill') && timer(id).tabIndex === -1
    && !timer(id).closest('button, [role="button"]') && getComputedStyle(timer(id)).cursor === 'default';
  check(isStatic(23) && timer(23).textContent === '12s', 'A known empty trace is a non-interactive timer before any click');
  check(Boolean(timer(22)) && !isStatic(22), 'Inherited turns keep their source steps clickable');
  timer(23).click();
  await sleep(30);
  check(log.length === 0, 'Clicking a static timer never requests events');
  check(timer(25)?.textContent === '12s' && timer(24)?.getAttribute('aria-expanded') === 'false', 'Done and cancelled turns have their original timer');
  const list = document.querySelector('.chat-message-list');
  list.dispatchEvent(new WheelEvent('wheel', { deltaY: -500, bubbles: true }));
  list.scrollTop = 0;
  list.dispatchEvent(new Event('scroll'));
  await sleep(180);
  for (let n = 0; n < 5 && !timer(0); n++) {
    document.querySelector('.chat-earlier-rows button')?.click();
    await sleep(100);
  }
  check(timer(0) && log.length === 0, 'Scrolling to the first turn only loads messages');
  const timerLayout = () => {
    const node = timer(0);
    const box = node.getBoundingClientRect();
    const header = node.parentElement.getBoundingClientRect();
    const icon = node.querySelector('svg').getBoundingClientRect();
    return [box.x - header.x, box.y - header.y, box.width, box.height, icon.x - box.x, icon.y - box.y].join();
  };
  const initialLayout = timerLayout();
  timer(0).click();
  timer(0).click();
  await sleep(30);
  check(timer(0).disabled && log.length === 1, 'Repeated clicks share a single read');
  check(timer(0).querySelector('.lucide-timer')?.getAnimations().length === 0
    && timer(0).textContent === '12s' && timerLayout() === initialLayout, 'Timer stays unchanged during a read');
  for (let n = 0; n < 80 && !row(0)?.querySelector('.chat-timeline'); n++) await sleep(25);
  check(log.length === 2 && log[0].startsWith('/api/tasks/turn-0?') && log[1].endsWith('before_event_id=tail'), 'One click gets all pages for one turn');
  check(timer(0)?.getAttribute('aria-expanded') === 'true' && row(0)?.querySelector('.chat-timeline'), 'Steps expand automatically');
  check(timer(0).querySelector('.lucide-timer') && timer(0).textContent === '12s' && timerLayout() === initialLayout,
    'The same timer and duration stay in place after loading');
  check(['step-first', 'step-tail'].every(text => row(0).textContent.includes(text)), 'Both pages are visible');
  check(window.__earlierStepsSnapshot().hydrated.join() === 'turn-0', 'Neighbouring turns keep their summaries');
  timer(0).click();
  await sleep(40);
  check(!row(0).querySelector('.chat-timeline'), 'Timer collapses the trace');
  timer(0).click();
  await sleep(100);
  check(log.length === 2 && row(0).querySelector('.chat-timeline'), 'Reopening uses the loaded trace');
  const originalText = row(1).textContent;
  timer(1).click();
  for (let n = 0; n < 80 && !tasksById['turn-1'].runtimeHydrated; n++) await sleep(25);
  check(tasksById['turn-1'].runtimeHydrated && isStatic(1) && timer(1).querySelector('.lucide-timer')
    && row(1).textContent === originalText && !row(1).querySelector('.chat-timeline'),
    'A legacy task found to have no steps becomes a static timer');
  timer(1).click();
  await sleep(40);
  check(log.length === 3, 'An empty legacy turn cannot be queried again');
  timer(2).click();
  for (let n = 0; n < 80 && !row(2)?.querySelector('.chat-timeline'); n++) await sleep(25);
  check(row(2).textContent.includes('Verify') && log.length === 4, 'A task with only a todo panel can still expand');
  timer(22).click();
  for (let n = 0; n < 80 && !row(22)?.querySelector('.chat-timeline'); n++) await sleep(25);
  check(row(22)?.querySelector('.chat-timeline') && log.length === 6
    && ['step-first', 'step-tail'].every(text => row(22).textContent.includes(text))
    && timer(22).textContent === '12s', 'Inherited turn lazily loads its source steps');
  document.title = `${results.every(r => r.pass) ? 'PASS' : 'FAIL'} ${results.length} timer checks`;
  return results;
};
show();
