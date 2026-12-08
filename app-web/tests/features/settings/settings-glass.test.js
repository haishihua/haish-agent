import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = name => readFileSync(new URL(`../../../src/features/settings/components/${name}`, import.meta.url), 'utf8');

test('glass adapters preserve controlled values, disabled state and accessible switch labels', () => {
  const adapters = source('SettingsGlass.jsx');
  assert.match(adapters, /checked=\{checked\} onChange=\{onCheckedChange\} disabled=\{disabled\}/);
  assert.match(adapters, /label=\{label \|\| title/);
  assert.match(adapters, /import \{ Switch as GlassSwitch \} from .*liquid-glass\/controls\/Switch/);
  assert.match(adapters, /theme="dark" size="sm"/);
  assert.doesNotMatch(adapters, /SwitchPrimitive|settings-crisp-switch/);
  assert.match(adapters, /value=\{value \|\| null\}/);
  assert.match(adapters, /if \(next !== null\) onChange\(next\)/);
  assert.match(adapters, /choices\.push\(\{ id: value, label: value \}\)/);
  assert.match(adapters, /pull=\{false\}/);
});

test('dense workflow selects retain their existing adapter while ordinary forms use glass', () => {
  const primitives = source('SettingsPrimitives.jsx');
  assert.match(primitives, /return isWorkflow \? <Select/);
  assert.match(primitives, /: <SettingsGlassSelect/);
});

test('Skills glass tabs share navigation with the sidebar and stay mounted during scope changes', () => {
  const page = source('SettingsPage.jsx');
  const tools = source('ToolsConfigEditor.jsx');
  assert.match(page, /key=\{isSkillPage\(id\) \? 'skills' : id\}/);
  assert.match(page, /onSkillScopeChange=\{next => selectSubtab\('tools', next\)\}/);
  assert.match(tools, /<GlassTabs/);
  assert.match(tools, /value=\{skillTab\}/);
  for (const scope of ['builtin', 'global', 'project']) assert.ok(tools.includes(`value: '${scope}'`));
});
