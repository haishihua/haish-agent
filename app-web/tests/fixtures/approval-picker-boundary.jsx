import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { ApprovalModePicker } from '../../src/features/chat/components/ModelPickers.jsx';
import { approvalStore } from '../../src/core/approval-store.js';
import { AppTooltipProvider } from '../../src/shared/ui/PortalTooltip.jsx';
import '../../styles.css';

const errors = [];
window.addEventListener('error', event => errors.push(event.message));
window.haish = { onApprovalEvent: () => () => {} };
approvalStore.start();
const nativeFetch = window.fetch;
const posts = [];
const modes = new Map([['fixture-conversation', 'full'], ['other-conversation', 'full'], ['left-edge-conversation', 'strict']]);
let failNext = false;
const stateResponses = [];
const stateRequests = [];
window.fetch = async (url, options) => {
  if (String(url).includes('/api/approvals/state')) {
    const id = new URL(String(url), window.location.href).searchParams.get('conversation_id');
    stateRequests.push({ id, signal: options.signal });
    if (stateResponses.length) return stateResponses.shift();
    return Response.json({ mode: modes.get(id) || 'full' });
  }
  if (String(url).endsWith('/api/approvals/mode')) {
    const body = JSON.parse(options.body);
    posts.push(body);
    if (failNext) { failNext = false; return new Response('', { status: 500 }); }
    modes.set(body.conversation_id, body.mode);
    return Response.json({ ok: true, ...body });
  }
  return nativeFetch(url, options);
};
const root = createRoot(document.getElementById('root'));
const render = (width, readOnly = false, workflow = false, conversationId = 'fixture-conversation', draft = false) => flushSync(() => root.render(
  <AppTooltipProvider><div className="stage">
    <aside className="fixture-sidebar">Conversation list</aside>
    <div className="fixture-workspace" style={{ width, position: 'relative' }}>
      <div className={workflow ? 'workflow-composer-dock' : 'fixture-chat-dock'}>
        <div className="chat-composer"><div className="chat-composer-input-row">Describe your task…</div>
          <div className="chat-composer-actions"><div className="chat-composer-tools"><ApprovalModePicker conversationId={conversationId} readOnly={readOnly} draft={draft} /></div></div>
        </div>
      </div>
    </div>
  </div></AppTooltipProvider>,
));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const results = [];
const check = (ok, label) => results.push(`${ok ? 'PASS' : 'FAIL'} ${label}`);
const options = () => [...document.querySelectorAll('.approval-mode-segments [role="tab"]')];
const selected = () => options().find(button => button.getAttribute('aria-selected') === 'true')?.ariaLabel;
const icon = () => options()[2]?.querySelector('[data-approval-icon]')?.dataset.approvalIcon;
const track = () => document.querySelector('.approval-mode-segments');
const retry = () => document.querySelector('.approval-mode-error button');
const disabledTab = button => button.disabled || button.ariaDisabled === 'true';
function neutral(busy) {
  return track()?.ariaBusy === String(busy) && options().length === 3 && icon() === 'locked'
    && options().every(button => disabledTab(button) && button.ariaSelected === 'false'
      && button.querySelector('[data-approval-icon] svg')?.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
    && !track().querySelector('[data-glass-highlight]').checkVisibility();
}
async function run() {
  render(360, false, false, null);
  check(neutral(true) && !stateRequests.length, 'No conversation yet: visible icons without a selection or request');

  let finishLoad;
  stateResponses.push(new Promise(resolve => { finishLoad = resolve; }));
  render(360, false, false, 'slow');
  const initialTrack = track();
  options()[2]?.click();
  check(neutral(true) && !posts.length, 'Pending mode: three disabled icons, no highlight or writes');
  finishLoad(Response.json({ mode: 'strict' }));
  await sleep(50);
  check(track() === initialTrack && selected() === 'Request Approval' && options().every(button => !disabledTab(button)), 'Slow response enables the same control with the confirmed selection');

  stateResponses.push(new Response('', { status: 503 }), Response.json({ mode: null }), Response.json({ mode: 'unknown' }), Response.json({ mode: 'smart' }));
  render(240, false, true, 'retry');
  for (const failure of ['HTTP error', 'Empty mode', 'Unknown mode']) {
    await sleep(50);
    check(neutral(false) && retry() && approvalStore.getMode('retry') === null, `${failure}: keep icons visible and offer retry`);
    const alert = document.querySelector('.approval-mode-error')?.getBoundingClientRect();
    const input = document.querySelector('.chat-composer-input-row').getBoundingClientRect();
    check(alert && alert.top >= input.bottom && alert.bottom <= track().getBoundingClientRect().top && alert.right <= input.right + 1, `${failure}: retry fits between the editor and icons at 240px`);
    retry()?.click();
  }
  await sleep(50);
  check(stateRequests.filter(item => item.id === 'retry').length === 4 && selected() === 'Auto Approve' && !retry() && !posts.length, 'Retry reloads only this conversation and clears the error');

  stateResponses.push(new Promise(resolve => { finishLoad = resolve; }));
  render(360, false, false, 'live');
  approvalStore.setMode('live', 'full');
  finishLoad(Response.json({ mode: 'strict' }));
  await sleep(50);
  check(selected() === 'Full Access' && !retry(), 'Realtime mode wins over a late response');

  stateResponses.push(new Promise(resolve => { finishLoad = resolve; }));
  const glass = track().querySelector('[role="tablist"]');
  const lens = glass.querySelector('canvas');
  render(360, false, false, 'leaving');
  check(neutral(true), 'No old selection during a conversation load');
  const previousRequest = stateRequests.at(-1);
  render(360, false, false, 'slow');
  check(glass.isConnected && lens.isConnected && !glass.hasAttribute('data-glass-moving'), 'Switch reuses the glass and canvas without replaying lens motion');
  check(previousRequest.signal.aborted && selected() === 'Request Approval', 'Switching conversations aborts the old request and shows a cached selection immediately');
  finishLoad(Response.json({ mode: 'full' }));
  await sleep(50);
  check(selected() === 'Request Approval' && approvalStore.getMode('leaving') === null, 'Late response after switching cannot update the picker or cache');

  for (const workflow of [false, true]) {
    for (const width of [240, 360, 640]) {
      render(width, false, workflow);
      await sleep(70);
      const workspace = document.querySelector('.fixture-workspace').getBoundingClientRect();
      const boxes = options().map(button => button.getBoundingClientRect());
      check(boxes.length === 3 && boxes.every(box => box.left >= workspace.left && box.right <= workspace.right && Math.abs(box.top - boxes[0].top) < 1), `${workflow ? 'Workflow' : 'Chat'} ${width}px: three segments in one row`);
    }
  }
  const edgeGap = (side) => {
    const host = document.querySelector('.approval-mode-segments');
    const pill = host.querySelector('[data-glass-highlight]');
    return Math.abs(host.getBoundingClientRect()[side] - pill.getBoundingClientRect()[side]);
  };
  check(selected() === 'Full Access' && icon() === 'unlocked', 'Selected Full Access is unlocked');
  check(Math.abs(edgeGap('right') - 2) < .1, 'Full Access uses the original 2px right inset');
  render(640, false, true, 'left-edge-conversation'); await sleep(70);
  check(selected() === 'Request Approval' && Math.abs(edgeGap('left') - 2) < .1, 'Request Approval uses the original 2px left inset');
  render(640, false, true); await sleep(70);
  options()[1].click(); await sleep(50);
  check(posts.at(-1).mode === 'smart' && selected() === 'Auto Approve' && icon() === 'locked', 'Auto Approve saves and Full Access locks');
  failNext = true;
  options()[2].click(); await sleep(50);
  check(selected() === 'Auto Approve' && icon() === 'locked' && document.querySelector('[role="alert"]'), 'Failed change rolls back with an error');
  render(360, true);
  const readOnlyPosts = posts.length;
  options()[2].click(); await sleep(30);
  check(options().every(disabledTab) && posts.length === readOnlyPosts && selected() === 'Auto Approve', 'Read-only disables all segments and prevents writes');
  render(360, false, true, 'other-conversation'); await sleep(70);
  check(selected() === 'Full Access', 'Other conversation remains Full Access');
  render(360, false, false, 'draft-conversation', true); await sleep(70);
  const savedCount = posts.length;
  options()[0].click(); await sleep(50);
  check(posts.length === savedCount && approvalStore.getMode('draft-conversation') === 'strict' && selected() === 'Request Approval', 'Draft selection stays local until the first send');
  check(errors.length === 0, 'No page errors');
}
run().catch(error => check(false, error.message)).finally(() => {
  const output = document.getElementById('checks');
  output.textContent = results.join('\n');
  output.dataset.result = results.some(row => row.startsWith('FAIL')) ? 'FAIL' : 'PASS';
});
