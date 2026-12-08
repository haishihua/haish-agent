import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { translate, setLocale, getLocale, LOCALE_STORAGE_KEY, uiFormat } from '../../../src/shared/lib/locale.js';

test('UI translations support Chinese and preserve English and unknown content', () => {
  assert.equal(translate('Settings', 'zh'), '设置');
  assert.equal(translate('Settings', 'en'), 'Settings');
  assert.equal(translate('Search conversations', 'zh'), '搜索会话');
  assert.equal(translate('Ask, draft, or delegate', 'zh'), '提问、起草或委派任务');
  assert.equal(translate('Ask, draft, or delegate', 'en'), 'Ask, draft, or delegate');
  assert.equal(translate('User content / model-id', 'zh'), 'User content / model-id');
});

test('extended application copy and interpolation preserve user-provided values', () => {
  for (const label of ['Change Avatar', 'No models', 'Add Hook', 'Replace logins', 'Inputs', 'Request Approval', 'Check for updates']) {
    assert.notEqual(translate(label, 'zh'), label);
    assert.equal(translate(label, 'en'), label);
  }
  setLocale('zh');
  try {
    assert.equal(uiFormat('Connect {name}', { name: 'My Provider / gpt-test' }), '连接 My Provider / gpt-test');
    assert.equal(uiFormat('Show all {count}', { count: 12 }), '显示全部 12 项');
  } finally { setLocale('en'); }
});

test('activity entry and search copy are translated in both modes', () => {
  for (const [source, translated] of [['New Conversation', '新建会话'], ['New Task', '新建任务'], ['Search conversations', '搜索会话'], ['Search tasks', '搜索任务']]) {
    assert.equal(translate(source, 'zh'), translated);
    assert.equal(translate(source, 'en'), source);
  }
  const source = readFileSync(new URL('../../../src/features/conversations/components/ActivityView.jsx', import.meta.url), 'utf8');
  assert.match(source, /uiText\(newEntryLabel\(mode\)\)/);
  assert.match(source, /const searchLabel = uiText\(mode === 'bot' \? 'Search tasks' : 'Search conversations'\)/);
});

test('application feedback templates preserve names, paths and status codes', () => {
  assert.equal(translate('MCP validation failed ({status})', 'zh', { status: 503 }), 'MCP 验证失败（503）');
  assert.equal(translate('{name} is already installed.', 'zh', { name: 'my-skill' }), '已安装 my-skill。');
  assert.equal(translate('Scheduled tasks ({count})', 'zh', { count: 3 }), '定时任务（3）');
  assert.equal(translate('Receive the workflow input and start execution.', 'zh'), '接收工作流输入并开始执行。');
  assert.equal(translate('/Users/example/project', 'zh'), '/Users/example/project');
  const toast = readFileSync(new URL('../../../src/features/app/components/AppToast.jsx', import.meta.url), 'utf8');
  assert.match(toast, /uiText\(heading\)/);
  assert.match(toast, /uiText\(subtitle\)/);
});

test('language selection persists and rejects unsupported languages', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const saved = new Map();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { setItem: (key, value) => saved.set(key, value) } });
  try {
    setLocale('zh');
    assert.equal(getLocale(), 'zh');
    assert.equal(translate('Save'), '保存');
    assert.equal(saved.get(LOCALE_STORAGE_KEY), 'zh');
    setLocale('fr');
    assert.equal(getLocale(), 'zh');
    setLocale('en');
    assert.equal(translate('Save'), 'Save');
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
    setLocale('en');
  }
});
