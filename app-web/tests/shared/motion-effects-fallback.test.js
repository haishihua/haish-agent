import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (path) => fs.readFileSync(new URL(`../../src/${path}`, import.meta.url), 'utf8');

test('all platforms use the original metal title and send effects', () => {
  const topbar = read('features/app/components/TopBar.jsx');
  const effects = read('shared/ui/MotionEffects.jsx');
  assert.match(topbar, /reducedMotion \? 'Haish' : \(/);
  assert.match(topbar, /<MetalText/);
  assert.doesNotMatch(topbar, /topbar-title-shimmer|linux\s*\?|hasWebgl/);
  assert.doesNotMatch(effects, /platform\s*===\s*['"]linux['"]|hasWebgl/);
  assert.match(effects, /<ErrorBoundary fallback=\{fallback\}>/);
  assert.match(effects, /chat-send-metal-static/);
  assert.equal((effects.match(/<MetalFx\b/g) || []).length, 2);
  assert.match(effects, /paused=\{prefersReducedMotion\(\) \|\| !active\}/);
});

test('the global error boundary keeps its error screen unless a fallback is passed', () => {
  const source = read('shared/ui/ErrorBoundary.jsx');
  assert.match(source, /if \(this\.props\.fallback !== undefined\) return this\.props\.fallback;/);
  assert.match(source, /aui-error-screen/);
});

test('schedule subscription degrades instead of throwing when preload is missing', () => {
  const source = read('features/schedules/hooks/useSchedules.js');
  assert.match(source, /window\.haish\?\.onScheduleEvent\?\.\(callback\)/);
  assert.doesNotMatch(source, /window\.haish\.onScheduleEvent/);
});
