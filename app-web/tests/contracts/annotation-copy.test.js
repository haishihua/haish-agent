import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { translate } from '../../src/shared/lib/locale.js';

test('annotation comment placeholder drops ellipses in English and Chinese', () => {
  const source = fs.readFileSync(new URL('../../src/features/chat/components/MessageAnnotations.jsx', import.meta.url), 'utf8');
  const validation = fs.readFileSync(new URL('../../src/shared/lib/locale-zh-validation.js', import.meta.url), 'utf8');
  assert.match(source, /placeholder=\{uiText\('Add an optional comment'\)\}/);
  assert.doesNotMatch(source, /Add an optional comment(?:…|\.\.\.)/);
  assert.match(validation, /'Add an optional comment': '添加批注（可选）'/);
  assert.equal(translate('Add an optional comment', 'en'), 'Add an optional comment');
  assert.equal(translate('Add an optional comment', 'zh'), '添加批注（可选）');
});
