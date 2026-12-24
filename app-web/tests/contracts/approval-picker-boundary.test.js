import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const css = fs.readFileSync(new URL('../../styles/modals.css', import.meta.url), 'utf8');
const picker = fs.readFileSync(new URL('../../src/features/chat/components/ModelPickers.jsx', import.meta.url), 'utf8');
const control = fs.readFileSync(new URL('../../src/shared/ui/liquid-glass/tab-bar/glass-tab-bar.tsx', import.meta.url), 'utf8');

test('approval modes stay in one inline, labeled, click-only control', () => {
  assert.match(css, /\.approval-mode-segments\s*\{[^}]*width: 132px;/);
  assert.match(picker, /value: id, label: uiText\(label\), disabled/);
  assert.match(picker, /<GlassTabBar items=\{items\} value=\{mode\} onValueChange=\{onChange\}/);
  assert.match(control, /released === pressed/);
  assert.match(control, /activation="manual"/);
  assert.doesNotMatch(picker, /approval-mode-menu/);
});

test('approval mode icons use bundled SVGs and full access unlocks only when selected', () => {
  for (const name of ['request-approval', 'auto-approval', 'full-access-locked', 'full-access-unlocked']) {
    assert.ok(picker.includes(`/permission-icons/${name}.svg?raw`));
    assert.ok(fs.existsSync(new URL(`../../src/features/chat/assets/permission-icons/${name}.svg`, import.meta.url)));
  }
  assert.match(picker, /id === 'full' \? \(selected \? 'unlocked' : 'locked'\) : id/);
  assert.match(css, /vector-effect: non-scaling-stroke;/);
});

test('approval control exposes selection and supports reduced motion', () => {
  assert.match(control, /aria-label=\{item.label\}/);
  assert.match(control, /prefers-reduced-motion: reduce/);
  assert.match(control, /reduced\.matches/);
});
