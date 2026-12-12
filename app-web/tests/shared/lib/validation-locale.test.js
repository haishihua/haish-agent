import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { executionConfigError } from '../../../src/core/execution-config.js';
import { configItemsForSection } from '../../../src/features/settings/model/settings-payload.js';
import { getLocale, setLocale, translate } from '../../../src/shared/lib/locale.js';

test('execution validation switches language and preserves node names', () => {
  const previous = getLocale();
  try {
    setLocale('en');
    assert.equal(executionConfigError({}), 'Chat: select a saved model configuration before sending.');
    setLocale('zh');
    assert.equal(executionConfigError({}), '对话：发送前请选择已保存的模型配置。');
    assert.equal(executionConfigError({ executionMode: 'bot' }), '发送前请选择可用的工作流。');
    const name = 'User Custom / 名称';
    assert.equal(executionConfigError({ executionMode: 'bot', workflow: { nodes: [{ id: 'agent', type: 'agent', label: name }] } }), `节点 ${name}：发送前请选择已保存的模型配置。`);
  } finally { setLocale(previous); }
});

test('chat actions translate without changing quoted content or runtime defaults', () => {
  for (const text of ['Edit message', 'Branch into new chat', 'Save comment', 'Add to chat', 'Reset layout', 'Delete connection']) {
    assert.notEqual(translate(text, 'zh'), text);
    assert.equal(translate(text, 'en'), text);
  }
  const quote = readFileSync(new URL('../../../src/shared/ui/agent-elements/Quote.jsx', import.meta.url), 'utf8');
  assert.match(quote, /\{item\.text\}/);
  assert.match(quote, /\{item\.comment\}/);
  const editor = readFileSync(new URL('../../../src/features/settings/components/WorkflowConfigEditor.jsx', import.meta.url), 'utf8');
  assert.match(editor, /resetLayoutLabel=\{uiText\('Reset layout'\)\}/);
  const controls = readFileSync(new URL('../../../src/features/workflow/components/WorkflowCanvasControls.jsx', import.meta.url), 'utf8');
  assert.match(controls, /resetLayoutLabel = 'Reset layout'/);
});

test('chat and workflow runtime copy supports Chinese while the slogan stays English', () => {
  for (const text of ['Runtime Config', 'Run Result', 'Model Configuration', 'Configure the model used by this node', 'Completed', 'Submit answers', 'Browser output', 'Schedule task', 'Remote Control']) {
    assert.notEqual(translate(text, 'zh'), text);
    assert.equal(translate(text, 'en'), text);
  }
  assert.equal(translate('Your ideas. My execution.', 'zh'), 'Your ideas. My execution.');
  const config = readFileSync(new URL('../../../src/features/workflow/components/WorkflowRuntimeConfig.jsx', import.meta.url), 'utf8');
  assert.match(config, /remainingUiText\("Model Configuration"\)/);
  assert.match(config, /value\.model_id/);
});

test('shared controls translate fixed copy but preserve web result content', () => {
  for (const text of ['Copy message', 'Cancel the job', 'Browser details', 'Need retry', 'Max retries', 'Describe what the task should do.']) {
    assert.notEqual(translate(text, 'zh'), text);
    assert.equal(translate(text, 'en'), text);
  }
  assert.equal(translate('Found {count} sources', 'zh', { count: 2 }), '找到 2 个来源');
  const search = readFileSync(new URL('../../../src/shared/ui/agent-elements/WebSearch.jsx', import.meta.url), 'utf8');
  assert.match(search, /\{content\}/);
  assert.match(search, /\{result\.snippet\}/);
  assert.match(search, /error \|\| uiText\('Search failed'\)/);
});

test('dynamic status copy and interval counts support both languages', () => {
  for (const text of ['Preparing conversation...', 'Stop again', 'Analysis failed', 'Reconnecting…', 'Schedule (Interval)', 'Layout saved']) {
    assert.notEqual(translate(text, 'zh'), text);
    assert.equal(translate(text, 'en'), text);
  }
  assert.equal(translate('Every {count} min', 'zh', { count: 2.5 }), '每 2.5 分钟');
  const vision = readFileSync(new URL('../../../src/features/chat/components/VisionToolDetail.jsx', import.meta.url), 'utf8');
  assert.match(vision, /remainingUiText\(status\)/);
  assert.match(vision, /\{result \|\| progress\}/);
});

test('provider rows localize the unset model placeholder and retain provider names', () => {
  const unnamed = { id: 'unnamed', provider: 'custom', model: '' };
  const named = { id: 'named', provider: 'custom', name: 'Custom', model: 'not set' };
  const draft = {
    chat: { provider: 'openai', model: 'gpt-example' },
    profiles: [unnamed, named],
    vision: { providers: [unnamed] },
    image: { providers: [unnamed] },
    compact: { providers: [unnamed] },
    embedding: { ...unnamed, enabled: true },
  };
  const rows = (section, subtab, language) => configItemsForSection(
    section, draft, {}, subtab, null, null, (text) => translate(text, language),
  ).map(({ title, summary }) => [title, summary]);
  assert.deepEqual(rows('llm', 'chat', 'zh'), [['OpenAI', 'gpt-example'], ['Custom', '未设置'], ['Custom', 'not set']]);
  assert.deepEqual(rows('llm', 'chat', 'en'), [['OpenAI', 'gpt-example'], ['Custom', 'not set'], ['Custom', 'not set']]);
  for (const [section, subtab] of [['llm', 'vision'], ['llm', 'image'], ['compact', ''], ['embedding', '']]) {
    assert.deepEqual(rows(section, subtab, 'zh'), [['Custom', '未设置']]);
  }
});

test('selected feedback is translated while server output stays unchanged', () => {
  for (const text of ['settings saved', 'compact settings saved', 'provider deleted', 'agent settings saved', 'custom agent saved', 'custom agent deleted', 'Pasted image', 'Could not load earlier steps.', 'Name is required.']) {
    assert.notEqual(translate(text, 'zh'), text);
    assert.equal(translate(text, 'en'), text);
  }
  assert.equal(translate('agent save failed: {status}', 'zh', { status: 503 }), '智能体保存失败：503');
  assert.equal(translate('Raw server error: model-id /tmp/foo', 'zh'), 'Raw server error: model-id /tmp/foo');
  for (const component of ['ToolsConfigEditor', 'BrowserConfigEditor', 'HooksConfigEditor']) {
    const source = readFileSync(new URL(`../../../src/features/settings/components/${component}.jsx`, import.meta.url), 'utf8');
    assert.match(source, /detail=\{uiText\(error/);
  }
  const attachment = readFileSync(new URL('../../../src/features/chat/components/composer/AttachmentChips.jsx', import.meta.url), 'utf8');
  assert.match(attachment, /img\.file\?\.name \|\| img\.path \|\| uiText\('Pasted image'\)/);
});
