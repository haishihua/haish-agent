import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../../../styles/modals.css', import.meta.url), 'utf8');
const picker = readFileSync(new URL('../../../src/features/chat/components/ModelPickers.jsx', import.meta.url), 'utf8');
const chatCss = readFileSync(new URL('../../../styles/chat.css', import.meta.url), 'utf8');

test('composer agent avatars share the agent avatar component', () => {
  assert.match(picker, /<AgentAvatar agentId=\{current\.id\}/);
  assert.match(picker, /<AgentAvatar agentId=\{option\.id\}/);
});

test('agent menu uses a neutral border beside the permission control', () => {
  const menu = css.match(/\.agent-picker-menu\s*\{([^}]*)\}/)[1];
  assert.match(menu, /border:\s*1px solid var\(--line/);
  assert.doesNotMatch(menu, /239,\s*191,\s*100/);
  assert.match(chatCss, /\.chat-composer-tools\s*\{[^}]*gap:\s*4px;/);
  assert.match(css, /\.approval-mode-segments \[data-approval-icon\]\s*\{[^}]*width:\s*21px[^}]*height:\s*21px/);
});
