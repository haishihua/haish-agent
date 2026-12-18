// 编辑重发支持 skill 斜杠面板的浏览器回归：真实 ChatPanel / EditMessage / chat.css。
// 不调用模型：onEditMessage 只记录最终发送文本。
import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { ChatPanel } from '../../src/features/chat/components/ChatPanel.jsx';
import { AppTooltipProvider } from '../../src/shared/ui/PortalTooltip.jsx';
import '../../styles/chat.css';

window.__pageErrors = [];
window.addEventListener('error', (event) => window.__pageErrors.push(String(event.message || event.error || event)));
window.addEventListener('unhandledrejection', (event) => window.__pageErrors.push(`unhandledrejection ${String(event.reason)}`));

const report = document.getElementById('checks');
const lines = [];
const failures = [];
const log = (line) => { lines.push(line); report.textContent = lines.join('\n'); };
function check(condition, name) {
  log(`${condition ? 'PASS' : 'FAIL'} ${name}`);
  if (!condition) failures.push(name);
}
const flush = () => new Promise((resolve) => {
  const channel = new MessageChannel();
  channel.port1.onmessage = () => { channel.port1.close(); resolve(); };
  channel.port2.postMessage(0);
});
const tick = async (rounds = 3) => {
  for (let round = 0; round < rounds; round += 1) await flush();
  await new Promise((resolve) => setTimeout(resolve, 0));
};

const root = createRoot(document.getElementById('root'));
const render = (content) => flushSync(() => root.render(<AppTooltipProvider>{content}</AppTooltipProvider>));
const originalFetch = window.fetch;
const modelCacheKey = 'haish_provider_models_v1';
const previousModelCache = localStorage.getItem(modelCacheKey);
window.fetch = (input, init) => {
  const url = String(input);
  if (url.includes('/api/')) {
    if (url.endsWith('/api/llm/models')) {
      const model = JSON.parse(init.body).model;
      return Promise.resolve(Response.json({ models: [model], default_model: model }));
    }
    return Promise.reject(new Error('Unexpected API call in offline fixture'));
  }
  return originalFetch(input, init);
};

const skills = [
  { name: 'esx', description: 'Analyze requirements' },
  { name: 'settings-manager', description: 'Manage Haish Settings and conversations' },
];
const agentOptions = [{ id: 'preset.general', label: 'Simple Agent', skills }];

function sourceRows(conversationId, text) {
  const createdAt = Date.now() - 60_000;
  return [
    {
      id: 'source-user', role: 'user', taskId: 'source', conversationId, status: 'cancelled',
      text, createdAt, completedAt: createdAt + 10_000, images: [], annotations: [],
    },
    {
      id: 'source-agent', role: 'agent', taskId: 'source', conversationId, status: 'cancelled',
      agentName: 'Simple Agent', text: '', streaming: false, traceTimeline: [],
      createdAt, completedAt: createdAt + 10_000, traceHydrated: true, hasStoredSteps: false,
    },
  ];
}

const visibleText = (selector) => document.querySelector(`.chat-row-group:not([hidden]) ${selector}`);
const editorNode = () => visibleText('.aui-edit-message textarea');
const sendButton = () => visibleText('.aui-edit-send');
const pencil = () => visibleText('.chat-message-actions button:has(svg.lucide-pencil)');
const typeInto = (node, value) => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(node, value);
  node.dispatchEvent(new Event('input', { bubbles: true }));
};
const pressEnter = (node) => node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));

function panel(rows, calls) {
  const conversationId = 'edit-skill-fixture';
  const selectedKey = `haish_run_config_v1:fixture:chat:${conversationId}`;
  localStorage.setItem(selectedKey, JSON.stringify({ providerId: 'fixture', modelId: 'fixture-model', reasoningEffort: null }));
  return (
    <ChatPanel conversationId={conversationId} selectionStorageKey={selectedKey}
      messages={rows} latestTaskId="source" running={false}
      providerOptions={[{ id: 'fixture', provider: 'fixture', defaultModelId: 'fixture-model', modelOptions: ['fixture-model'] }]}
      agentOptions={agentOptions} defaultAgentId="preset.general"
      onEditMessage={(taskId, text, _config, payload) => { calls.push({ taskId, text, payload }); return true; }} />
  );
}

async function run() {
  const calls = [];
  const conversationId = 'edit-skill-fixture';
  const rows = sourceRows(conversationId, 'Use the esx skill.\n需求id=20525');
  render(panel(rows, calls));
  await tick(4);

  check(Boolean(pencil()), 'a cancelled turn still offers edit');
  pencil().click();
  await tick();
  const editor = editorNode();
  check(editor?.value === '需求id=20525', 'an existing injected skill prefix is split back out of the draft');
  check(document.querySelector('.aui-edit-message .chat-skill-token[data-skill-token="esx"]')?.textContent.includes('esx'),
    'the existing skill is restored as a removable token');
  check(!document.querySelector('.aui-edit-message .chat-skill-menu'), 'the slash menu stays closed for ordinary prompt text');
  document.querySelector('.aui-edit-message .chat-skill-token')?.click();
  await tick();
  check(!document.querySelector('.aui-edit-message .chat-skill-token'), 'clicking the restored token removes the original skill');

  typeInto(editorNode(), '/set');
  await tick();
  let menu = document.querySelector('.aui-edit-message .chat-skill-menu');
  check(Boolean(menu) && menu.textContent.includes('/settings-manager'),
    'typing /set in the edit box opens the same skill slash panel');
  const option = [...(menu?.querySelectorAll('.chat-skill-menu-item') || [])]
    .find((item) => item.textContent.includes('/settings-manager'));
  option?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  await tick();
  check(document.querySelector('.aui-edit-message .chat-skill-token[data-skill-token="settings-manager"]')?.textContent.includes('settings-manager'),
    'selecting a menu item replaces the slash query with the chosen skill token');
  check(editorNode()?.value === '', 'selecting a skill leaves an empty prompt for the user to fill');
  check(Boolean(sendButton()) && sendButton().disabled, 'a selected skill without a prompt cannot be sent alone');

  typeInto(editorNode(), '帮我检查设置');
  await tick();
  check(!document.querySelector('.aui-edit-message .chat-skill-menu'), 'typing prompt text after selecting a skill keeps the menu closed');
  check(Boolean(sendButton()) && !sendButton().disabled, 'the send button enables once the prompt is typed');
  sendButton().click();
  await tick();
  check(calls.length === 1 && calls[0].text === 'Use the settings-manager skill.\n帮我检查设置',
    `edit-and-resend sends the selected skill in the same transport prefix as the composer (${JSON.stringify(calls[0]?.text)})`);
  check(!editorNode(), 'the editor closes after the edited resend is accepted');

  check(Boolean(pencil()), 'the cancelled row is ready for another edit');
  pencil().click();
  await tick();
  check(Boolean(document.querySelector('.aui-edit-message .chat-skill-token[data-skill-token="esx"]')),
    'reopening the editor restores the original skill token again');
  document.querySelector('.aui-edit-message .chat-skill-token')?.click();
  await tick();
  check(!document.querySelector('.aui-edit-message .chat-skill-token'), 'clicking the token removes the selected skill');
  typeInto(editorNode(), '/esx 检查需求');
  await tick();
  menu = document.querySelector('.aui-edit-message .chat-skill-menu');
  check(Boolean(menu) && menu.textContent.includes('/esx'), 'typing a complete /skill query still opens the slash panel');
  pressEnter(editorNode());
  await tick();
  check(calls.length === 1, 'Enter on an open slash panel selects the skill instead of sending');
  check(document.querySelector('.aui-edit-message .chat-skill-token[data-skill-token="esx"]'),
    'keyboard selection turns the query into the skill token');
  check(editorNode()?.value === '检查需求', 'keyboard selection keeps only the prompt after the slash token');
  pressEnter(editorNode());
  await tick();
  check(calls.length === 2 && calls[1].text === 'Use the esx skill.\n检查需求',
    `pressing Enter again sends the edited message with the chosen skill (${JSON.stringify(calls[1]?.text)})`);
  check(window.__pageErrors.length === 0, `no page errors (${window.__pageErrors.join(' | ')})`);
}

(async () => {
  try {
    await document.fonts.ready;
    await run();
    report.dataset.result = failures.length ? 'FAIL' : 'PASS';
    document.title = `${failures.length ? 'FAIL' : 'PASS'}: ${lines.length} edit skill checks`;
  } catch (error) {
    check(false, `${error.message}\n${error.stack || ''}`);
    report.dataset.result = 'FAIL';
    document.title = `FAIL: ${error.message}`;
  } finally {
    render(null);
    window.fetch = originalFetch;
    if (previousModelCache === null) localStorage.removeItem(modelCacheKey);
    else localStorage.setItem(modelCacheKey, previousModelCache);
  }
})();
