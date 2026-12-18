import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const row = readFileSync(new URL('../../../src/features/chat/components/ChatMessageRow.jsx', import.meta.url), 'utf8');
const element = readFileSync(new URL('../../../src/shared/ui/agent-elements/FileTree.jsx', import.meta.url), 'utf8');

test('a summary-only file tree asks for stored steps on open and hover', () => {
  assert.match(row, /const requestPreviewDiff = tracePending && onLoadTaskSteps/);
  assert.match(row, /onPreviewRequest=\{requestPreviewDiff\}/);
  assert.match(element, /onPreviewRequest\?\.\(\);/);
  assert.match(element, /if \(!open\) onPreviewRequest\?\.\(\);/);
});

test('the preview tooltip follows refreshed nodes once diffs arrive', () => {
  assert.match(element, /const tipNode = tip \? rows\.find\(/);
  assert.match(element, /\}, \[tip, tipNode\]\);/);
  assert.match(element, /tipNode\?\.diffs\?\.length/);
});
