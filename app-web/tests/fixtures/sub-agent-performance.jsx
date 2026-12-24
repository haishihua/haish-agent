import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { MessageQueue } from '../../src/shared/ui/agent-elements/MessageQueue.jsx';
import { LexicalComposerInput } from '../../src/features/chat/components/LexicalComposerInput.jsx';
import { useChildAgents } from '../../src/features/chat/components/ChildAgents.jsx';
import { ChildPanelHost } from '../../src/features/chat/components/ChildPanel.jsx';
import { ChatAgentTimeline } from '../../src/features/chat/components/ChatTimelineNodes.jsx';
import { ToolApprovalsContext } from '../../src/features/chat/components/nodes/shared.js';
import { appendStreamEvent } from '../../src/core/stream-events.js';
import { buildChatTimeline } from '../../src/core/chat-timeline.js';
import { AppTooltipProvider } from '../../src/shared/ui/PortalTooltip.jsx';
import '../../styles/chat.css';

function Buttons({ count }) {
  const [draft, setDraft] = React.useState('continue');
  const inputRef = React.useRef(null);
  const children = useChildAgents('offline', draft, inputRef, null, () => {}, count);
  return <form className="chat-composer">{children.buttons}
    <LexicalComposerInput ref={inputRef} value={draft} recipient={children.target} onRemoveRecipient={children.clearRecipient} onChange={setDraft} />
    <button type="button" id="send-child" onClick={async () => { if (await children.send()) setDraft(''); }} />
    <button type="button" id="next-child" onClick={() => setDraft('again')} />
  </form>;
}
const checks = [];
const report = document.getElementById('checks');
const check = (condition, name) => {
  if (!condition) throw new Error(name);
  checks.push(`PASS ${name}`);
  report.textContent = checks.join('\n');
};
const tick = async () => {
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  await new Promise((resolve) => setTimeout(resolve, 30));
};
const root = createRoot(document.getElementById('root'));
const nativeFetch = window.fetch;
window.fetch = (input, init) => String(input).includes('/api/')
  ? Promise.reject(new Error('Unexpected API call in offline fixture')) : nativeFetch(input, init);

let detailReads = 0;
let progressReads = 0;
let measuringDetails = false;
let siblingReads = 0;
let childReads = 0;
const input = { agent: 'reviewer', title: 'Review #1', task: 'Review current implementation',
  get context() { detailReads += 1; return 'large request payload'; } };
const sibling = { kind: 'tool', id: 'sibling', callId: 'sibling', category: 'subagent',
  toolName: 'dispatch_sub_agent', status: 'done', toolInput: { task: 'Other task' },
  get label() { siblingReads += 1; return 'Unchanged delegate'; } };
const childInput = { get path() { childReads += 1; return 'child.js'; } };
let task = { status: 'running', toolCalls: [], eventLog: [
  { type: 'tool_call_started', callId: 'a', toolName: 'dispatch_sub_agent', toolInput: input },
  { type: 'sub_agent_tool_call_started', parentCallId: 'a', callId: 'child', toolName: 'read_file', toolInput: childInput },
  { type: 'sub_agent_tool_call_completed', parentCallId: 'a', callId: 'child', toolName: 'read_file', outputSummary: 'Read complete' },
  { type: 'sub_agent_answer_delta', parentCallId: 'a', message: 'first ', delta: 'first ' },
] };
const draw = () => {
  // The model may inspect the previous tail once when replacing a compacted
  // delta; this counter isolates UI detail traversal, not projection metadata.
  measuringDetails = false;
  const timeline = buildChatTimeline(task);
  const item = timeline.items[0];
  // The header reads the latest step; only older events indicate detail traversal.
  item.progressEvents.slice(0, -1).forEach((event) => {
    if (!Object.getOwnPropertyDescriptor(event, 'type').get) {
      const type = event.type;
      // Non-enumerable instrumentation avoids React development profiling's
      // recursive prop diff; production detail code reads event.type directly.
      Object.defineProperty(event, 'type', { enumerable: false, get() { if (measuringDetails) progressReads += 1; return type; } });
    }
  });
  measuringDetails = true;
  flushSync(() => root.render(<AppTooltipProvider>
    <section className="chat-workspace" style={{ height: 540 }}>
      <ChildPanelHost conversationId="offline" messages={[{ role: 'agent', taskId: 'offline-task', traceTimeline: [item, sibling] }]}>
        <div className="chat-message-region"><ChatAgentTimeline items={[item, sibling]} taskId="offline-task" mcpUserInput={false} /></div>
      </ChildPanelHost>
    </section>
  </AppTooltipProvider>));
};
const append = (text) => {
  task = { ...task, eventLog: appendStreamEvent(task.eventLog,
    { type: 'sub_agent_answer_delta', parentCallId: 'a', delta: text, message: text }) };
  draw();
};
const card = () => document.querySelector('[data-tool-call-id="a"]').closest('.chat-agent-runs');
const panel = () => document.querySelector('.child-panel');
const toggle = () => card().querySelector('[data-tool-call-id="a"]').click();

(async () => {
  try {
    draw();
    await tick();
    check(!panel() && detailReads === 0 && progressReads === 0,
      'Initially folded card mounts no detail panel and reads no request/progress details');
    const siblingBaseline = siblingReads;
    for (let batch = 0; batch < 20; batch += 1) { append('word '); await tick(); }
    check(detailReads === 0 && progressReads === 0, `20 folded stream updates perform zero detail reads (request=${detailReads}, progress=${progressReads})`);
    check(siblingReads === siblingBaseline, '20 stream updates and new approval context Maps do not rerender the unchanged sibling');
    toggle();
    await tick();
    check(panel() && !card().querySelector('.chat-subagent-conversation'), 'Details mount exclusively in the side panel');
    check(detailReads > 0 && progressReads > 0 && panel().textContent.includes('first word'),
      'Opening projects and displays the current request and streamed answer');
    const clock = panel().querySelector('button.chat-timeline-collapsed');
    const speaker = panel().querySelector('.chat-subagent-speaker');
    const avatar = speaker.querySelector('.agent-avatar');
    check(avatar.getBoundingClientRect().left > speaker.firstElementChild.getBoundingClientRect().right,
      'Main agent avatar sits to the right of its label');
    check(avatar.querySelector('canvas[data-bot-avatar]')
      && panel().querySelector('.agent-response .agent-speaker-avatar canvas[data-bot-avatar="flower"]')?.width > 0,
    'Dispatch uses the agent avatar and the child renders a bot canvas.');
    check(panel().querySelector('.chat-child-name')?.textContent === 'Review #1'
      && card().querySelector('li[data-status="running"]') && panel().querySelector('[data-tool-name="read_file"]'),
      'Before dispatch receipt, live child steps are visible and not queued');
    const firstTool = panel().querySelector('[data-tool-name="read_file"] .aui-tool-trigger');
    const gap = firstTool.getBoundingClientRect().top - clock.getBoundingClientRect().bottom;
    check(clock.getAttribute('aria-expanded') === 'true' && gap >= 8 && gap <= 16, `Live tool trace has ${gap}px gap`);
    const childBaseline = childReads;
    append('expanded-marker');
    await tick();
    check(panel().textContent.includes('expanded-marker'), 'Expanded card updates with the latest streamed text');
    check(childReads === childBaseline, 'Expanded text updates do not rerender a completed child tool');
    clock.click();
    await tick();
    check(!panel().querySelector('[data-tool-name="read_file"]') && panel().textContent.includes('expanded-marker'),
      'Closing trace preserves streamed text');
    panel().querySelector('header button').click();
    await new Promise((resolve) => setTimeout(resolve, 300));
    const foldedBaseline = { detailReads, progressReads };
    append(' hidden-marker');
    await tick();
    check(detailReads === foldedBaseline.detailReads && progressReads === foldedBaseline.progressReads,
      'After folding, subsequent streaming again performs zero detail reads');
    toggle();
    await tick();
    check(panel().textContent.includes('hidden-marker'), 'Reopening shows all updates received while folded');
    task = { ...task, status: 'done', eventLog: appendStreamEvent(task.eventLog,
      { type: 'tool_call_completed', callId: 'a', toolName: 'dispatch_sub_agent', toolResponse: { data: { answer: 'Final reviewed answer' } } }) };
    draw();
    await tick();
    check(card().querySelector('li[data-status="done"]') && panel().textContent.includes('Final reviewed answer')
      && !panel().querySelector('.chat-timeline-text.streaming'), 'Completion replaces partial output with the final answer and settles the header');
    const name = panel().querySelector('.chat-child-name').getBoundingClientRect();
    const answer = panel().querySelector('.chat-child-content').getBoundingClientRect();
    check(Math.abs(name.left - answer.left) < 1 && answer.top - name.bottom >= 8,
      `Answer aligns with name; vertical gap ${answer.top - name.bottom}px`);
    const partialEvents = task.eventLog.slice(0, -1);
    for (const status of ['failed', 'cancelled']) {
      task = { ...task, status, eventLog: partialEvents };
      draw();
      await tick();
      check(card().querySelector(`li[data-status="${status === 'cancelled' ? 'stopped' : status}"]`) && panel().textContent.includes('hidden-marker')
        && !panel().querySelector('.chat-timeline-text.streaming'),
        `${status} settles the header and preserves non-streaming partial output`);
    }
    // Exercise a new approval value crossing the memo boundary, without posting
    // decisions or starting a live subscription.
    const request = { request_id: 'offline-approval', task_id: 'offline-task', tool_call_id: 'a', tool_name: 'dispatch_sub_agent', raw_command: 'Review' };
    const { ChatTimelineToolNode } = await import('../../src/features/chat/components/ChatTimelineNodes.jsx');
    const approvalItem = buildChatTimeline(task).items[0];
    const drawApproval = (requests) => flushSync(() => root.render(<AppTooltipProvider>
      <ChildPanelHost conversationId="offline" messages={[]}>
        <ToolApprovalsContext.Provider value={requests}><ChatTimelineToolNode item={approvalItem} taskId="offline-task" /></ToolApprovalsContext.Provider>
      </ChildPanelHost>
    </AppTooltipProvider>));
    drawApproval(new Map());
    await tick();
    drawApproval(new Map([['a', request]]));
    await tick();
    check(Boolean(card().querySelector('.haish-approval-card')),
      'Changing approval context still reaches a memoized tool');
    drawApproval(new Map());
    await tick();
    check(!card().querySelector('.haish-approval-card'), 'Removing approval context clears the inline request');
    const starts = Array.from({ length: 6 }, (_, i) => ({ type: 'tool_call_started', callId: `c${i}`,
      toolName: 'dispatch_sub_agent', toolInput: { title: `Review ${i}`, task: 'Review' } }));
    const receipts = starts.map((call, i) => ({ ...call, type: 'tool_call_completed',
      toolResponse: { operation: 'sub_agent_dispatch', data: { agent_id: `agent${i}`, status: 'running' } } }));
    const renderRuns = eventLog => flushSync(() => root.render(<AppTooltipProvider>
      <ChildPanelHost conversationId="offline" messages={[{ role: 'agent', traceTimeline: buildChatTimeline({ status: 'running', eventLog }).items }]}>
      <ChatAgentTimeline items={buildChatTimeline({ status: 'running', eventLog }).items} mcpUserInput={false} />
    </ChildPanelHost>
    </AppTooltipProvider>));
    renderRuns(starts.slice(0, 1));
    const first = document.querySelector('button[data-tool-call-id="c0"]');
    first.click();
    await tick();
    const log = starts.slice();
    for (const receipt of [null, ...receipts.reverse()]) {
      if (receipt) log.push(receipt);
      renderRuns(log.slice());
      await tick();
      check(document.querySelectorAll('.chat-agent-runs').length === 1 && document.querySelectorAll('.chat-agent-runs li[data-status]').length === 6
        && !document.querySelector('[data-tool-name="dispatch_sub_agent"]') && first.isConnected && !first.hasAttribute('aria-expanded') && panel()?.textContent.includes('Review 0'),
        `One stable Agent Runs card at ${log.length - starts.length}/6 receipts`);
    }
    check(first.dataset.childId === 'agent0', 'Receipt binds the child ID without replacing the open row');
    const timeline = buildChatTimeline({ status: 'running', eventLog: starts }).items;
    const renderButtons = count => flushSync(() => root.render(<AppTooltipProvider><section className="chat-workspace" style={{ height: 540 }}>
      <ChildPanelHost conversationId="offline" messages={[{ role: 'agent', traceTimeline: timeline }]}>
        <div className="chat-message-region" />
        {count > 0 && <MessageQueue queued={Array.from({length: count}, (_, i) => ({id: String(i), text: '你好'}))} />}
        <Buttons key="composer" count={count} />
      </ChildPanelHost>
    </section></AppTooltipProvider>));
    renderButtons(0);
    await tick();
    window.dispatchEvent(new CustomEvent('haish:child-agents', { detail: { conversation_id: 'offline', task_id: 't',
      agents: starts.slice(0, 2).map((call, i) => ({ agent_id: `agent${i}`, parent_call_id: call.callId, title: `Review ${i}`, status: 'running' })) } }));
    await tick();
    for (const i of [0, 1]) {
      document.querySelectorAll('.child-agents button')[i].click();
      await tick();
      check(panel()?.querySelector('.chat-child-name')?.textContent === `Review ${i}` && document.querySelectorAll('.child-panel').length === 1,
        `Composer opens Review ${i} before receipt in the same panel`);
    }
    for (const count of [1, 3, 0]) {
      renderButtons(count);
      await tick();
      const anchor = document.querySelector(count ? '.aui-message-queue' : '.chat-composer');
      const gap = anchor.getBoundingClientRect().top - document.querySelector('.child-agents button').getBoundingClientRect().bottom;
      check(gap >= 4 && gap <= 10, `Child buttons clear ${count} queued messages by ${gap}px`);
    }
    const selected = () => [...document.querySelectorAll('.child-agents button[aria-pressed=true]')].map(b => b.getAttribute('aria-label')).join();
    check(selected() === 'Review 1', 'Switching replaces the previous recipient');
    document.querySelectorAll('.child-agents button')[1].click();
    await tick();
    const posts = [];
    window.fetch = async (_, init) => { posts.push(JSON.parse(init.body)); return Response.json({}); };
    document.querySelector('#send-child').click();
    await tick();
    const editor = document.querySelector('.chat-composer-editor');
    check(editor.querySelectorAll('[data-child-token]').length === 1 && editor.textContent.trim() === 'Review 1', 'Only the selected icon and name remain after send');
    const buttons = document.querySelector('.child-agents');
    const rect = buttons.firstElementChild.getBoundingClientRect();
    check(rect.left - buttons.getBoundingClientRect().left >= 8 && rect.top - buttons.getBoundingClientRect().top >= 4, 'Hover has clearance on the first button');
    document.querySelector('#next-child').click();
    await tick();
    document.querySelector('#send-child').click();
    await tick();
    check(selected() === 'Review 1' && posts.length === 2 && posts.every(p => p.agent_ids.join() === 'agent1'), 'Repeated sends keep the same single recipient');
    const divider = panel().querySelector('[role=separator]');
    const before = panel().offsetWidth;
    divider.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    await tick();
    check(panel().offsetWidth > before, 'Resizing adjusts the panel boundary');
    const scroll = panel().querySelector('.child-panel-scroll');
    check(scroll.scrollWidth === scroll.clientWidth, 'No horizontal overflow');
    check(getComputedStyle(document.querySelector('.child-agents')).position === 'absolute', 'Buttons occupy no composer row');
    for (const key of ['Backspace', 'Delete']) {
      editor.focus();
      editor.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      await tick();
      check(panel() && !selected() && !editor.querySelector('[data-child-token]') && posts.length === 2, `${key} clears only the recipient`);
      buttons.querySelectorAll('button')[1].click();
      await tick();
      check(selected() === 'Review 1' && editor.querySelector('[data-child-token]'), 'Same agent can be selected again');
    }
    document.querySelector('#next-child').click();
    await tick();
    const text = editor.querySelector('[data-lexical-text]').firstChild;
    window.getSelection().collapse(text, 0);
    editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }));
    await tick();
    check(!selected() && editor.textContent.trim() === 'again', 'Backspace at start preserves draft');
    buttons.querySelectorAll('button')[1].click();
    await tick();
    panel().querySelector('header button').click();
    await tick();
    check(!panel() && !editor.querySelector('[data-child-token]') && !document.querySelector('.child-agents button[aria-pressed=true]'), 'Closing clears recipients');
    report.dataset.result = 'PASS';
    document.title = `PASS: ${checks.length} sub-agent performance checks`;
  } catch (error) {
    report.dataset.result = 'FAIL';
    document.title = `FAIL: ${error.message}`;
    report.textContent = [...checks, `FAIL ${error.message}\n${error.stack || ''}`].join('\n');
  } finally {
    root.unmount();
    window.fetch = nativeFetch;
  }
})();
