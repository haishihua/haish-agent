import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { ChatPanel } from '../../src/features/chat/components/ChatPanel.jsx';
import { MessageAnnotations } from '../../src/features/chat/components/MessageAnnotations.jsx';
import { AppTooltipProvider } from '../../src/shared/ui/PortalTooltip.jsx';
import { buildChatRows } from '../../src/features/app/model/chat-rows.js';
import { applyTerminalTaskState, taskDetailToRuntimeTask } from '../../src/core/task-runtime.js';
import '../../styles/chat.css';

const checks = [];
const report = document.getElementById('checks');
const check = (condition, name) => {
  if (!condition) throw new Error(name);
  checks.push(`PASS ${name}`);
  report.textContent = checks.join('\n');
};
const tick = async () => {
  // Drain React effects, observer callbacks and their coalesced layout frame.
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  await new Promise((resolve) => setTimeout(resolve, 20));
};
const root = createRoot(document.getElementById('root'));
const render = (content) => flushSync(() => root.render(<AppTooltipProvider>{content}</AppTooltipProvider>));
const STREAM_BATCH_COUNT = 30;
const HISTORY_ROWS = 60;
const originalFetch = window.fetch;
const modelCacheKey = 'haish_provider_models_v1';
const previousModelCache = localStorage.getItem(modelCacheKey);
window.fetch = (input, init) => {
  if (String(input).includes('/api/')) {
    if (String(input).endsWith('/api/llm/models')) {
      const model = JSON.parse(init.body).model;
      return Promise.resolve(Response.json({ models: [model], default_model: model }));
    }
    return Promise.reject(new Error('Unexpected API call in offline fixture'));
  }
  return originalFetch(input, init);
};

async function checkRows() {
  let historyReads = 0;
  const history = Array.from({ length: HISTORY_ROWS }, (_, index) => ({
    id: `answer-${index}`, messageId: `saved-${index}`, taskId: `task-${index}`,
    role: 'agent', status: 'done',
    // Reading this production row's content detects actual body renders, not
    // parent renders or React.memo comparisons (no component copies/mocks).
    get text() { historyReads += 1; return `Historical answer ${index}`; },
  }));
  const calls = [];
  let version = 0;
  let model = 'fixture-model-a';
  let includeComments = false;
  let latest = { id: 'live', taskId: 'live-task', role: 'agent', status: 'running', streaming: true, text: '' };
  const draw = () => {
    const committedVersion = version;
    const comments = includeComments ? [{ id: 'comment-user', messageId: 'saved-comment-user', role: 'user', status: 'done', text: '', annotations: [{
      id: 'old-quote', source_message_id: 'saved-0', text: 'Historical', comment: 'Keep this', start: 0, end: 10, prefix: '', suffix: '',
    }] }] : [];
    render(<ChatPanel conversationId="streaming-regression" messages={[...history, ...comments, latest]} running={latest.streaming}
      providerOptions={[{ id: `fixture-${model}`, provider: 'fixture', defaultModelId: model, modelOptions: [model] }]}
      onForkMessage={(message) => { calls.push(['fork', committedVersion, message.id]); return true; }}
      onRetryTask={async (taskId, runConfig) => { const savedConfig = await runConfig.ensureSaved({ background: true }); calls.push(['retry', committedVersion, taskId, { modelId: savedConfig.model_id }]); return true; }}
      onEditMessage={async (taskId, text, config) => { const savedConfig = await config.ensureSaved({ background: false }); calls.push(['edit', committedVersion, taskId, text, { modelId: savedConfig.model_id }]); return true; }} />);
  };
  draw();
  await tick();
  await tick();
  const baseline = historyReads;
  check(baseline > 0, 'Historical production message bodies rendered initially');
  for (let batch = 0; batch < STREAM_BATCH_COUNT; batch += 1) {
    version += 1;
    latest = { ...latest, text: `Streaming delta ${batch}` };
    draw();
    await tick();
  }
  check(historyReads === baseline, `${HISTORY_ROWS} historical rows: zero body renders across ${STREAM_BATCH_COUNT} stream batches`);
  includeComments = true;
  draw();
  await tick();
  const commentBaseline = historyReads;
  for (let batch = 0; batch < STREAM_BATCH_COUNT; batch += 1) {
    version += 1;
    latest = { ...latest, text: `Commented stream delta ${batch}` };
    draw();
    await tick();
  }
  check(historyReads === commentBaseline, 'Equivalent comment snapshots also keep all historical answer bodies cached');
  const fork = document.querySelector('[aria-label="Branch into new chat"]');
  const selectedId = fork.closest('[data-message-id]').dataset.messageId;
  fork.click();
  await tick();
  check(JSON.stringify(calls.at(-1)) === JSON.stringify(['fork', version, selectedId]), 'Memoized fork uses the latest handler and the selected message');

  latest = { ...latest, status: 'failed', streaming: false, text: 'Offline failure' };
  version += 1;
  draw();
  await tick();
  [...document.querySelectorAll('button')].find((button) => button.textContent.trim() === 'Retry').click();
  await tick();
  check(calls.at(-1)?.[0] === 'retry' && calls.at(-1)[1] === version && calls.at(-1)[2] === 'live-task'
    && calls.at(-1)[3]?.modelId === model, 'Retry routes to the latest failed task with the latest model');

  latest = { ...latest, role: 'user', status: 'cancelled', text: 'Edit this instruction' };
  draw();
  await tick();
  document.querySelector('[aria-label="Edit message"]').click();
  await tick();
  model = 'fixture-model-b';
  version += 1;
  draw();
  await tick();
  await tick();
  const send = [...document.querySelectorAll('button')].find((button) => button.textContent === 'Send' && button.closest('.message-speech-body'));
  check(Boolean(send), 'Inline message editor remains available after cancellation');
  send.click();
  await tick();
  check(calls.at(-1)?.[0] === 'edit' && calls.at(-1)[1] === version && calls.at(-1)[2] === 'live-task'
    && calls.at(-1)[4].modelId === model, 'Editing an already-open row uses the latest model and handler');
  render(null);
  await tick();
}

async function checkAnnotationWork() {
  const host = document.createElement('div');
  host.id = 'annotation-host';
  const before = document.createElement('div');
  const source = document.createElement('p');
  source.dataset.annotationSource = 'quoted-answer';
  source.textContent = 'A gray background and blue text.';
  const after = document.createElement('div');
  after.textContent = 'new answer';
  const spacer = document.createElement('div');
  spacer.style.height = '500px';
  host.append(before, source, after, spacer);
  document.body.append(host);
  const listRef = { current: host };
  const nativeWalk = document.createTreeWalker;
  const nativeRects = Range.prototype.getClientRects;
  const NativeObserver = window.MutationObserver;
  let walks = 0;
  let measurements = 0;
  let observations = 0;
  document.createTreeWalker = function (node, ...args) {
    if (node.dataset?.annotationSource === 'quoted-answer') walks += 1;
    return nativeWalk.call(this, node, ...args);
  };
  Range.prototype.getClientRects = function () { measurements += 1; return nativeRects.call(this); };
  window.MutationObserver = class extends NativeObserver {
    observe(target, options) { if (target === host) observations += 1; return super.observe(target, options); }
  };
  const quotes = ['gray', 'blue'].map((text, index) => ({
    id: `quote-${index}`, source_message_id: 'quoted-answer', text, comment: '',
    start: source.textContent.indexOf(text), end: source.textContent.indexOf(text) + text.length, prefix: '', suffix: '',
  }));
  const draw = (drafts) => render(<MessageAnnotations listRef={listRef} drafts={drafts}
    items={drafts.map((item, index) => ({ item, index: index + 1, key: item.id }))} onSave={() => true} onError={() => {}} />);
  try {
    draw([]);
    await tick();
    after.firstChild.data += ' delta';
    await tick();
    check(observations === 0 && walks === 0 && measurements === 0, 'No comments: no marker observer, text traversal or range measurement');
    const selection = window.getSelection();
    const selected = document.createRange();
    selected.setStart(source.firstChild, quotes[0].start);
    selected.setEnd(source.firstChild, quotes[0].end);
    selection.removeAllRanges(); selection.addRange(selected);
    source.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    await tick();
    check(Boolean(document.querySelector('[aria-label="Selected text"] button')), 'Empty marker fast path still permits adding the first comment');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    selection.removeAllRanges();
    await tick();
    walks = 0;
    draw(quotes);
    await tick();
    check(walks === 1, 'Multiple quotes in one answer share one DOM text traversal');
    check(document.querySelectorAll('.haish-annotation-marker').length === 2, 'Both comment markers are visible');
    const baseline = { walks, measurements, observations };
    for (let batch = 0; batch < STREAM_BATCH_COUNT; batch += 1) {
      after.firstChild.data += ' delta';
      await tick();
    }
    check(walks === baseline.walks && measurements === baseline.measurements && observations === baseline.observations,
      'Unrelated streaming output does not re-find, re-measure or re-register old quotes');
    const markerTop = () => parseFloat(document.querySelector('.haish-annotation-marker').style.top);
    const top = markerTop();
    before.append(document.createElement('br'), document.createTextNode('An earlier row expanded'));
    await tick();
    check(markerTop() > top && walks === baseline.walks, 'Earlier content reflow moves markers without traversing quoted text');
    const shiftedTop = markerTop();
    host.scrollTop = 10;
    await tick();
    check(Math.abs(markerTop() - shiftedTop + 10) < 1 && walks === baseline.walks, 'Scroll only updates marker geometry');
    window.dispatchEvent(new Event('resize'));
    source.dispatchEvent(new Event('load'));
    document.fonts?.dispatchEvent(new Event('loadingdone'));
    await tick();
    check(walks === baseline.walks, 'Resize, image and font notifications reuse text ranges');
    source.textContent = 'New prefix. A gray background and blue text.';
    await tick();
    check(walks === baseline.walks + 1, 'Replacing source text re-resolves its quotes exactly once');
    const highlights = globalThis.CSS?.highlights?.get('message-annotations');
    if (highlights) check([...highlights].map((range) => range.toString()).join(',') === 'gray,blue', 'Replaced DOM has fresh ranges pointing to the correct text');
    source.remove();
    await tick();
    check(document.querySelectorAll('.haish-annotation-marker').length === 0, 'Removing a source clears stale markers');
    const replacement = source.cloneNode(true);
    before.after(replacement);
    await tick();
    check(document.querySelectorAll('.haish-annotation-marker').length === 2, 'A remounted history source restores its markers');
    replacement.removeAttribute('data-annotation-source');
    await tick();
    check(document.querySelectorAll('.haish-annotation-marker').length === 0, 'Ineligible source identity invalidates old ranges');
    replacement.dataset.annotationSource = 'quoted-answer';
    await tick();
    check(document.querySelectorAll('.haish-annotation-marker').length === 2, 'Restored source identity is rebound');
    draw([{ ...quotes[0], comment: 'Updated comment' }]);
    await tick();
    check(document.querySelector('.haish-annotation-marker')?.title === 'Updated comment', 'Changing comments updates marker content');
    draw([]);
    await tick();
    check(document.querySelectorAll('.haish-annotation-marker').length === 0 && !globalThis.CSS?.highlights?.has('message-annotations'), 'Removing the last comment clears markers and highlights');
  } finally {
    render(null);
    document.createTreeWalker = nativeWalk;
    Range.prototype.getClientRects = nativeRects;
    window.MutationObserver = NativeObserver;
    host.remove();
  }
}

async function checkEarlierSteps(mode) {
  const TURN_COUNT = 15;
  const messages = Array.from({ length: TURN_COUNT }, (_, index) => ({
    id: `paged-${index}`, taskId: `paged-${index}`, messageId: `saved-paged-${index}`,
    role: 'agent', status: 'done', text: `Answer ${index}`,
    conversationId: 'paging-regression', traceHydrated: false,
  }));
  let calls = 0;
  const draw = () => render(<ChatPanel conversationId="paging-regression" messages={messages}
    onLoadTaskSteps={async () => { calls += 1; }} />);
  draw();
  await tick();
  await tick();
  const list = document.querySelector('.chat-message-list');
  list.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true }));
  const type = (value) => {
    const input = document.querySelector('[aria-label="Find in conversation"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  if (mode === 'search') {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true }));
    await tick();
    type('historical-step-needle-paged-0');
  } else {
    const target = document.querySelector('[data-message-id="paged-8"]');
    list.scrollTop = mode === 'top' ? 0 : target.offsetTop - list.offsetTop;
    list.dispatchEvent(new Event('scroll', { bubbles: true }));
  }
  for (let frame = 0; frame < 7; frame += 1) await tick();
  check(calls === 0, `${mode} navigation leaves all steps unloaded`);
  if (mode === 'search') {
    // 步骤/工具内容不进搜索：搜索既不扫步骤正文，也不为“找步骤”把步骤行展开；
    // 消息正文（包括窗口之外的早期轮次）仍然可搜。
    check(document.querySelector('.haish-search-count')?.textContent === '0 matches'
      && !document.querySelector('.chat-timeline-text'),
    'Search leaves execution steps out and does not force them open');
    type('Answer 0');
    let count = '';
    for (let attempt = 0; attempt < 20; attempt += 1) {
      count = document.querySelector('.haish-search-count')?.textContent || '';
      if (/^\d+ \/ \d+$/.test(count)) break;
      await tick();
    }
    check(calls === 0, 'Searching answers leaves the event log unloaded');
    check(count === '1 / 1', `Search still covers message bodies from older turns (${count})`);
  }
  render(null);
  await tick();
}

async function checkPagingRecovery() {
  let calls = 0;
  let fail = true;
  let pending = true;
  const timer = () => document.querySelector('.chat-row-group:not([hidden]) .chat-timeline-collapsed');
  const draw = () => render(<ChatPanel conversationId="paging-recovery"
    messages={[{ id: 'recovery', conversationId: 'paging-recovery', taskId: 'recovery', role: 'agent', text: 'Earlier answer', status: 'done',
      traceHydrated: !pending, hasStoredSteps: true, traceTimeline: pending ? [] : [{ kind: 'text', id: 'progress', text: 'Step' }] }]}
    onLoadTaskSteps={async () => {
      calls += 1;
      if (fail) throw new Error('Offline');
      pending = false;
      draw();
      return true;
    }} />);
  draw();
  await tick();
  timer().click();
  for (let frame = 0; frame < 5; frame += 1) await tick();
  check(calls === 1 && document.querySelector('[data-message-id="recovery"] [role="alert"]'), 'Failed loads wait for another timer click');
  fail = false;
  timer().click();
  await tick();
  check(calls === 2 && !pending && timer().getAttribute('aria-expanded') === 'true'
    && document.querySelector('[data-message-id="recovery"]').textContent.includes('Earlier answer'), 'Retry on the same timer keeps the answer');
  render(null);
  await tick();

  const completions = new Map();
  const hydrate = (id) => new Promise((resolve) => completions.set(id, resolve));
  const show = (id, pending = true) => render(<ChatPanel conversationId={id}
    messages={[{ id, conversationId: id, taskId: id, role: 'agent', text: id, status: 'done', traceHydrated: !pending }]}
    onLoadTaskSteps={hydrate} />);
  show('slow-conversation');
  await tick();
  timer().click();
  show('next-conversation');
  await tick();
  timer().click();
  await tick();
  check(completions.size === 2, 'Switching conversations does not wait for the previous page request');
  completions.get('slow-conversation')();
  await tick();
  check(timer()?.getAttribute('aria-busy') === 'true',
    'A late completion cannot clear the new conversation loading state');
  show('next-conversation', false);
  completions.get('next-conversation')();
  await tick();
  render(null);
  await tick();

  const returningRequests = [];
  const showReturning = (id, pending = true) => render(<ChatPanel conversationId={id}
    messages={[{ id, taskId: id, role: 'agent', text: id, status: 'done', traceHydrated: !pending }]}
    onLoadTaskSteps={(_cid, _task, signal) => new Promise((resolve) => returningRequests.push({ resolve, signal }))} />);
  showReturning('returning-conversation');
  await tick();
  timer().click();
  showReturning('empty-conversation', false);
  await tick();
  showReturning('returning-conversation');
  await tick();
  check(returningRequests.length === 1 && returningRequests[0].signal.aborted, 'Navigation aborts the old read, returning does not request steps');
  timer().click();
  check(returningRequests.length === 2, 'The next click starts a fresh read');
  showReturning('returning-conversation', false);
  returningRequests.forEach(({ resolve }) => resolve());
  await tick();
  render(null);
  await tick();
}

async function checkMessageFolding() {
  const text = Array.from({ length: 20 }, (_, i) => `Line ${i}`).join('\n');
  const { AgentRunDetail, ChatTimelineUserInputNode } = await import('../../src/features/chat/components/ChatTimelineNodes.jsx');
  const { NodeConversation } = await import('../../src/features/workflow/components/runtime/WorkflowNodeConversation.jsx');
  render(<><ChatPanel conversationId="fold" messages={[
    { id: 'short', role: 'user', text: 'Hello' },
    { id: 'long', role: 'user', text },
    { id: 'child', role: 'user', text, childResults: [{ id: 'one', name: 'Agent', text }] },
  ]} />
    <div data-message-id="steer"><ChatTimelineUserInputNode item={{ id: 'steer', text }} /></div>
    <div data-message-id="dispatch"><AgentRunDetail item={{ toolName: 'dispatch_sub_agent', status: 'done',
      toolInput: { role: 'worker', task: text.replaceAll('\n', '\n\n') } }} taskId="sub" /></div>
    <div data-message-id="workflow"><NodeConversation node={{ id: 'node', type: 'agent' }}
      task={{ taskId: 'wf', displayText: text }} status="done" /></div>
  </>);
  await tick();
  check(!document.querySelector('[data-message-id="short"] button.user-message-toggle'), 'Short prompt has no toggle');
  for (const id of ['long', 'child', 'steer', 'dispatch', 'workflow']) {
    const row = document.querySelector(`[data-message-id="${id}"]`);
    const button = row.querySelector('.user-message-toggle');
    const preview = row.querySelector('.user-message-preview');
    const height = preview.clientHeight;
    check(height > 0 && height < preview.scrollHeight && button.ariaExpanded === 'false', `${id} starts folded`);
    button.click();
    await tick();
    check(preview.clientHeight > height && button.ariaExpanded === 'true', `${id} expands`);
    button.click();
    await tick();
    check(preview.clientHeight === height && button.ariaExpanded === 'false', `${id} folds again`);
  }
}

async function checkAnswerCadence() {
  const prefix = '## 结果\n\n| 改动 | 建议 |\n|---|---|\n' + '| 独立校验与回归测试 | 🟢 保留 |\n'.repeat(12) + '\n';
  const draw = (text, streaming) => render(<ChatPanel conversationId="cadence" running={streaming}
    messages={[{ id: 'cadence', taskId: 'cadence', role: 'agent', status: streaming ? 'running' : 'done', streaming,
      text: streaming ? '' : text, traceTimeline: streaming ? [{ kind: 'text', id: 'live', text, streaming, source: 'unknown' }] : [] }]} />);
  draw(prefix, true);
  await tick();
  const body = () => document.querySelector('[data-message-id="cadence"] .chat-bubble-text');
  const gaps = [];
  let text = prefix, last = body().textContent, changed = performance.now(), batch = 0;
  const start = changed;
  while (performance.now() - start < 1650) {
    if (batch < 10 && performance.now() - start >= batch * 150) {
      text += '验证流式回复连续输出效果';
      batch++;
      draw(text, true);
    }
    await new Promise(requestAnimationFrame);
    if (last !== body().textContent) {
      const now = performance.now();
      gaps.push(Math.round(now - changed));
      changed = now;
      last = body().textContent;
    }
  }
  draw(text + '完成', false);
  await tick();
  check(body().textContent.endsWith(text.slice(prefix.length) + '完成'), 'Finish immediately flushes all text');
  gaps.sort((a, b) => a - b);
  check(gaps.length > batch, `${batch} batches, ${gaps.length} visible updates, median ${gaps[Math.floor(gaps.length / 2)]}ms, p95 ${gaps[Math.floor(gaps.length * .95)]}ms`);
}

async function checkLiveMarkdown() {
  const tool = { kind: 'tool', id: 'tool', toolName: 'read_file', status: 'completed', toolInput: { path: 'sample' } };
  const draw = (text, streaming, source = 'unknown') => render(<ChatPanel conversationId="md" running={streaming}
    messages={[{ id: 'md-answer', taskId: 'md', role: 'agent', status: streaming ? 'running' : 'done', streaming,
      traceLatestTodos: [{ content: 'Verify', status: 'in_progress' }],
      text: streaming ? '' : text, traceTimeline: streaming && text ? [tool, { kind: 'text', id: 'a', text, streaming, source }] : [tool] }]} />);
  const row = () => document.querySelector('[data-message-id="md-answer"]');
  const text = '## Result\n\n**ready**';
  draw('', true);
  await tick();
  const todo = row().querySelector('.chat-todo-panel');
  const activity = () => row().querySelector('.chat-timeline-activity');
  check(todo && todo.getBoundingClientRect().bottom <= activity().getBoundingClientRect().top,
    'Activity follows the checklist');
  const reportText = '**审查完成**\n\n| 验证项 | 规则审查 |\n|---|---|\n| 文件 | ✅ |\n\n正在检查文件';
  draw(reportText, true);
  await tick();
  check(row().querySelector('.chat-bubble-text table td')?.textContent === '文件'
    && row().querySelector('.chat-bubble-text [data-streamdown="strong"]')?.textContent === '审查完成',
    'Unresolved streaming text renders a table and bold before final answer');
  const narration = row().querySelector('.chat-bubble-text');
  check(narration?.textContent.includes('正在检查文件') && narration.parentElement === todo.parentElement
    && todo.matches('.chat-timeline.streaming > .chat-todo-panel'), 'Intermediate text and checklist share the original timeline');
  const nextTool = { ...tool, id: 'next', toolInput: { path: 'followup.txt' } };
  render(<ChatPanel conversationId="md" running messages={[{ id: 'md-answer', taskId: 'md', role: 'agent',
    status: 'running', streaming: true, text: '', traceLatestTodos: [{ content: 'Verify', status: 'in_progress' }],
    traceTimeline: [tool, { kind: 'text', id: 'a', text: reportText + '和目录', source: 'commentary' }, nextTool] }]} />);
  const settled = row().querySelector('.chat-timeline-text');
  check(settled?.textContent.includes('正在检查文件和目录') && !row().querySelector('.chat-bubble-text')
    && settled.nextElementSibling?.textContent.includes('followup.txt') && todo.isConnected,
    'Complete commentary and the following tool are visible in the same commit');
  check(activity() && todo.getBoundingClientRect().bottom <= activity().getBoundingClientRect().top,
    'Intermediate text keeps activity below the checklist');
  draw('## Result', true);
  await tick();
  const heading = row().querySelector('.chat-bubble-text h2');
  check(heading && row().querySelector('.chat-timeline'), 'Live Markdown and tool history appear together');
  draw(text, true, 'answer');
  const deadline = performance.now() + 350;
  while (performance.now() < deadline && row().querySelector('[data-streamdown="strong"]')?.textContent !== 'ready') await tick();
  check(row().querySelector('.chat-bubble-text [data-streamdown="strong"]')?.textContent === 'ready'
    && !row().querySelector('.chat-timeline-text'), 'Live answer is formatted once');
  check(row().querySelectorAll('.chat-todo-panel').length === 1 && todo.isConnected,
    'The same checklist remains mounted');
  draw(text, true, 'final');
  check(!activity() && row().querySelector('h2') === heading, 'Phase update only hides activity');
  draw(text + '\n\n补充内容', false);
  await tick();
  check(row().querySelectorAll('h2').length === 1 && row().textContent.includes('补充内容'), 'Final snapshot adds its suffix without repeating the answer');
  check(!row().querySelector('.chat-todo-panel'), 'Completion collapses the checklist');
  check(row().querySelector('h2') === heading && !row().querySelector('.chat-timeline'), 'Completion keeps the heading node and collapses tools');
}

async function checkCancelledTrace() {
  let task = taskDetailToRuntimeTask({
    task_id: 'cancelled-tools', conversation_id: 'cancelled-trace', title: 'Inspect files',
    status: 'running', answer_text: 'First step Second step', events: [
      { type: 'agent_progress_delta', payload: { message: 'First step' } },
      { type: 'tool_call_started', payload: { call_id: 'read', tool_name: 'read_file', arguments: { path: 'fixture.txt' } } },
      { type: 'tool_call_completed', payload: { call_id: 'read', tool_name: 'read_file', success: true } },
      { type: 'agent_progress_delta', payload: { message: 'Second step' } },
      { type: 'tool_call_started', payload: { call_id: 'last', tool_name: 'read_file', arguments: { path: 'last.txt' } } },
    ],
  });
  const draw = () => render(<ChatPanel conversationId="cancelled-trace" running={task.status === 'running'}
    messages={buildChatRows({ agentOptions: [], chatMessageRowsCache: new WeakMap(),
      conversationId: 'cancelled-trace', currentConversation: {}, settledRuntimeTaskIds: new Set(),
      taskRuntimeState: { taskOrder: ['cancelled-tools'], tasksById: { 'cancelled-tools': task } } })} />);
  const row = () => document.querySelector('[data-message-id="cancelled-tools-agent"]');
  draw();
  await tick();
  const toolCount = row().querySelectorAll('.chat-tool-node').length;
  check(toolCount > 0, 'Running trace shows tool cards');
  task = applyTerminalTaskState(task, 'cancelled', { aborted: true });
  draw();
  await tick();
  check(row().querySelectorAll('.chat-tool-node').length === toolCount,
    'Stop preserves visible tool cards without a details click');
  check(row().querySelector('.chat-timeline-collapsed')?.getAttribute('aria-expanded') === 'true',
    'Cancelled trace stays expanded by default');
  check([...row().querySelectorAll('.chat-timeline-text')].map(node => node.textContent).join('|') === 'First step|Second step'
    && !row().querySelector('.chat-bubble-text'), 'Cancelled text keeps its tool chronology instead of a merged answer');
  render(null);
  await tick();
  draw();
  await tick();
  check(row().querySelectorAll('.chat-tool-node').length === toolCount,
    'Reopening a hydrated cancelled turn displays its tools immediately');
  render(null);
  await tick();
}

(async () => {
  try {
    await document.fonts.ready;
    if (new URLSearchParams(location.search).has('fold')) {
      await checkMessageFolding();
    } else if (new URLSearchParams(location.search).has('cadence')) {
      await checkAnswerCadence();
    } else if (new URLSearchParams(location.search).has('live-markdown')) {
      await checkLiveMarkdown();
    } else if (new URLSearchParams(location.search).has('cancelled-trace')) {
      await checkCancelledTrace();
    } else {
      for (const mode of ['top', 'visible', 'search']) await checkEarlierSteps(mode);
      await checkRows();
      await checkAnnotationWork();
      await checkPagingRecovery();
      await checkLiveMarkdown();
      await checkCancelledTrace();
    }
    report.dataset.result = 'PASS';
    document.title = `PASS: ${checks.length} chat streaming checks`;
  } catch (error) {
    report.dataset.result = 'FAIL';
    document.title = `FAIL: ${error.message}`;
    report.textContent = [...checks, `FAIL ${error.message}\n${error.stack || ''}`].join('\n');
  } finally {
    root.unmount();
    window.fetch = originalFetch;
    if (previousModelCache === null) localStorage.removeItem(modelCacheKey);
    else localStorage.setItem(modelCacheKey, previousModelCache);
  }
})();
