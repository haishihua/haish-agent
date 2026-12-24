import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { appShellSource } from '../../helpers/shell-source.js';
import { annotationError, annotationRectFitsRow, createAnnotationMessageSelector, locateAnnotation, numberAnnotations, readAnnotationDraft, visibleAnnotationDrafts, withoutAcknowledgedAnnotations, writeAnnotationDraft } from '../../../src/features/chat/model/message-annotations.js';

const quote = { id: 'q1', source_message_id: 'a1', text: 'gray', comment: 'Use #282828', start: 5, end: 9, prefix: 'dark ', suffix: ' background' };

test('AppShell forwards the full composer payload and send result, including annotations', async () => {
  // Exercise the actual JSX binding: testing the deploy handler alone missed the dropped ninth argument.
  const shell = appShellSource();
  const binding = shell.match(/<ChatPanel\b[\s\S]*?\bonSend=\{([^\n]+)\}/);
  assert.ok(binding, 'ChatPanel must have an onSend binding');
  for (const payload of [
    { text: 'Please check these comments', annotations: [quote, { ...quote, id: 'q2', comment: 'Check contrast too' }] },
    { text: '', annotations: [quote] },
    { text: 'Plain message', annotations: [] },
  ]) {
    for (const accepted of [true, false]) {
      let received;
      const sendResult = Promise.resolve(accepted);
      const onSend = new Function('handleDeploy', `return (${binding[1]});`)((...args) => {
        received = args;
        return sendResult;
      });
      const args = [payload.text, null, 'model', 'high', [], 'agent', 'provider', payload.text, payload.annotations];
      const result = onSend(...args);
      assert.deepEqual(received, args, 'message and comment snapshots must reach the same send');
      assert.equal(result, sendResult, 'the composer must receive the original acknowledgement');
      assert.equal(await result, accepted);
    }
  }
});

test('anchors use rendered UTF-16 offsets, including emoji', () => {
  const text = '😀 dark gray background';
  assert.deepEqual(locateAnnotation(text, { ...quote, start: 8, end: 12 }), { start: 8, end: 12 });
  assert.deepEqual(locateAnnotation(text, quote), { start: 8, end: 12 });
});

test('repeated or missing quotes never jump to an arbitrary occurrence', () => {
  assert.equal(locateAnnotation('gray gray', { ...quote, start: 100, end: 104, prefix: '', suffix: '' }), null);
  assert.equal(locateAnnotation('blue background', quote), null);
  assert.deepEqual(locateAnnotation('gray dark gray background', { ...quote, start: 100, end: 104 }), { start: 10, end: 14 });
});

test('draft persistence is scoped, reloadable, removable and tolerates corrupt storage', () => {
  const values = new Map();
  const storage = { getItem: (key) => values.get(key), setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key) };
  writeAnnotationDraft(storage, 'chat-a', [quote]);
  assert.deepEqual(readAnnotationDraft(storage, 'chat-a'), [quote]);
  assert.deepEqual(readAnnotationDraft(storage, 'chat-b'), []);
  writeAnnotationDraft(storage, 'chat-a', []);
  assert.equal(values.size, 0);
  assert.deepEqual(readAnnotationDraft({ getItem: () => '{broken' }, 'chat-a'), []);
  assert.deepEqual(readAnnotationDraft({ getItem: () => '[{}]' }, 'chat-a'), []);
  assert.deepEqual(readAnnotationDraft({ getItem: () => { throw Error('storage blocked'); } }, 'chat-a'), []);
});

test('only server acknowledgement clears matching submitted snapshots', () => {
  const drafts = [quote];
  const pending = [{ role: 'user', annotations: [quote] }];
  assert.equal(withoutAcknowledgedAnnotations(drafts, pending), drafts);
  const confirmed = [{ ...pending[0], messageId: 'user-1' }];
  assert.deepEqual(withoutAcknowledgedAnnotations(drafts, confirmed), []);
  const added = { ...quote, id: 'q2' };
  const edited = { ...quote, comment: 'Changed while sending' };
  assert.deepEqual(withoutAcknowledgedAnnotations([quote, added], confirmed), [added]);
  assert.deepEqual(withoutAcknowledgedAnnotations([edited, added], confirmed), [edited, added]);
});

test('submitted comments leave the composer immediately but remain recoverable until confirmation', () => {
  const drafts = [quote];
  const values = new Map();
  const storage = { getItem: (key) => values.get(key), setItem: (key, value) => values.set(key, value), removeItem: (key) => values.delete(key) };
  for (const status of ['queued', 'running']) {
    const pending = [{ role: 'user', status, annotations: [quote] }];
    assert.deepEqual(visibleAnnotationDrafts(drafts, pending), []);
    const recoverable = withoutAcknowledgedAnnotations(drafts, pending);
    writeAnnotationDraft(storage, 'sending', recoverable);
    const reloaded = readAnnotationDraft(storage, 'sending');
    assert.deepEqual(reloaded, drafts);
    assert.deepEqual(visibleAnnotationDrafts(reloaded, pending), []);
    const confirmed = [{ ...pending[0], messageId: 'saved-user' }];
    assert.deepEqual(visibleAnnotationDrafts(reloaded, confirmed), []);
    assert.deepEqual(withoutAcknowledgedAnnotations(reloaded, confirmed), []);
  }
});

test('rejection, unconfirmed failure and cancellation preserve comments for retry', () => {
  const drafts = [quote];
  assert.equal(visibleAnnotationDrafts(drafts, []), drafts, 'a rejected send has no submitted message');
  for (const status of ['failed', 'cancelled']) {
    const unconfirmed = [{ role: 'user', status, annotations: [quote] }];
    assert.equal(visibleAnnotationDrafts(drafts, unconfirmed), drafts);
    assert.equal(withoutAcknowledgedAnnotations(drafts, unconfirmed), drafts);
    const confirmed = [{ ...unconfirmed[0], messageId: 'saved-user' }];
    assert.deepEqual(visibleAnnotationDrafts(drafts, confirmed), [], 'a saved message is not an unsent draft even when execution fails');
  }
  assert.equal(visibleAnnotationDrafts(drafts, [{ role: 'agent', status: 'running', annotations: [quote] }]), drafts);
});

test('new and edited comments remain separate from the in-flight snapshot', () => {
  const pending = [{ role: 'user', status: 'running', annotations: [quote] }];
  const added = { ...quote, id: 'q2' };
  const edited = { ...quote, comment: 'Changed while sending' };
  assert.deepEqual(visibleAnnotationDrafts([quote, added], pending), [added]);
  assert.deepEqual(visibleAnnotationDrafts([edited, added], pending), [edited, added]);
  assert.deepEqual(visibleAnnotationDrafts([quote, added], []), [quote, added], 'pending state must not leak into another conversation');
});

test('bounds and duplicate IDs are checked before send', () => {
  assert.equal(annotationError([quote]), '');
  assert.equal(annotationError([{ ...quote, comment: '' }]), '');
  for (const patch of [{ id: '' }, { text: '' }, { text: 'x'.repeat(4001) }, { start: -1 }, { end: 5 }, { end: 8.5 }, { comment: 'x'.repeat(2001) }]) {
    assert.ok(annotationError([{ ...quote, ...patch }]));
  }
  assert.ok(annotationError([quote, quote]));
  assert.ok(annotationError(Array.from({ length: 21 }, (_, i) => ({ ...quote, id: `q${i}` }))));
  assert.ok(annotationError([quote], 'x'.repeat(20000)));
});

test('comment numbers keep accumulating across the conversation', () => {
  const first = { ...quote, id: 'q1' };
  const second = { ...quote, id: 'q2', source_message_id: 'a2' };
  const third = { ...quote, id: 'q3', source_message_id: 'a2' };
  const messages = [
    { role: 'user', messageId: 'u1', annotations: [first] },
    { role: 'agent', status: 'done' },
    { role: 'user', status: 'running', annotations: [second, third] },
  ];
  assert.deepEqual([...numberAnnotations(messages, [])], [['q1', 1], ['q2', 2], ['q3', 3]], 'a later message must not restart at 1');
  const draft = { ...quote, id: 'q4', source_message_id: 'a3' };
  assert.deepEqual([...numberAnnotations(messages, [draft])], [['q1', 1], ['q2', 2], ['q3', 3], ['q4', 4]], 'pending comments continue the sequence');
  // A failed send releases its comments back to the composer, so they are numbered last.
  const unsent = [{ role: 'user', status: 'failed', annotations: [third] }];
  assert.deepEqual([...numberAnnotations(unsent, visibleAnnotationDrafts([third], unsent))], [['q3', 1]]);
  assert.deepEqual([...numberAnnotations([], [])], []);
  assert.deepEqual([...numberAnnotations(undefined, undefined)], []);
});

test('markers, composer drafts and sent quotes share one conversation number', () => {
  const panel = readFileSync(new URL('../../../src/features/chat/components/ChatPanel.jsx', import.meta.url), 'utf8');
  const row = readFileSync(new URL('../../../src/features/chat/components/ChatMessageRow.jsx', import.meta.url), 'utf8');
  assert.match(panel, /numberAnnotations\(annotationMessages, annotationDrafts\)/, 'ChatPanel must number from the annotation-only projection');
  assert.doesNotMatch(panel, /index: index \+ 1/, 'markers must not number per message');
  assert.match(panel, /annotationNumbers=\{group\.annotationNumbers\}/, 'rows need the shared numbers');
  // 窗口化之后编号由行组下发：同一份共享编号，只是从组里传给行（不再每行现取）。
  assert.match(panel, /annotationNumbers,\n {4}actionsDisabled:/, 'the live row group must carry the shared numbers');
  // 搜索只覆盖消息正文：不再把步骤强制展开（定稿后正文是 Markdown、工具卡折叠即不挂载）。
  assert.doesNotMatch(panel, /forceTraceOpen: searchActive/, 'search must not force execution steps open');
  assert.match(row, /annotationNumbers\?\.get\(item\.id\)/);
  assert.match(row, /previous\.annotationNumbers === next\.annotationNumbers/, 'memo must not freeze stale numbers');
});

test('annotation projection stays referentially stable through answer deltas and equivalent snapshots', () => {
  const select = createAnnotationMessageSelector();
  const user = { id: 'u1', role: 'user', status: 'queued', annotations: [quote] };
  const selected = select([user], 'chat-a');
  const STREAM_BATCH_COUNT = 100;
  for (let batch = 0; batch < STREAM_BATCH_COUNT; batch += 1) {
    assert.equal(select([
      { ...user, status: 'running', annotations: [{ ...quote }] },
      { role: 'agent', status: 'running', text: `delta ${batch}` },
    ], 'chat-a'), selected);
  }
  assert.deepEqual(visibleAnnotationDrafts([quote], selected), []);
  assert.deepEqual(withoutAcknowledgedAnnotations([quote], selected), [quote]);
  assert.notEqual(select([user], 'chat-b'), selected, 'conversation changes release the old cache');
  const empty = select([], 'chat-b');
  assert.equal(select([{ role: 'agent', text: 'plain answer' }], 'chat-b'), empty);
});

test('annotation projection invalidates on acknowledgement, rejection, edits, ordering and source changes', () => {
  const user = { id: 'u1', role: 'user', status: 'running', annotations: [quote] };
  for (const change of [
    { messageId: 'saved-user' }, { status: 'failed' }, { status: 'cancelled' },
    ...['text', 'comment', 'source_message_id', 'prefix', 'suffix'].map((key) => ({ annotations: [{ ...quote, [key]: 'changed' }] })),
    { annotations: [{ ...quote, start: 6, end: 10 }] }, { annotations: [] },
  ]) {
    const select = createAnnotationMessageSelector();
    const before = select([user]);
    const after = select([{ ...user, ...change }]);
    assert.notEqual(after, before);
    if (change.messageId) assert.deepEqual(withoutAcknowledgedAnnotations([quote], after), []);
    if (change.status) assert.deepEqual(visibleAnnotationDrafts([quote], after), [quote]);
  }
  const select = createAnnotationMessageSelector();
  const second = { ...user, id: 'u2', annotations: [{ ...quote, id: 'q2' }] };
  const before = select([user, second]);
  const after = select([second, user]);
  assert.notEqual(after, before);
  assert.deepEqual([...numberAnnotations(after, [])], [['q2', 1], ['q1', 2]]);
  assert.equal(select([{ ...second, annotations: [{ ...quote, id: 'q2' }] }, { ...user }]), after);
});

test('a marker rect is only trusted inside the row that owns the quote', () => {
  // A row skipped by content-visibility answers with its placeholder box (240px)
  // while the text inside reports the unpainted layout (thousands of pixels away).
  const row = { top: -4000, bottom: 240 };
  assert.equal(annotationRectFitsRow({ top: 100, bottom: 118 }, row), true);
  assert.equal(annotationRectFitsRow({ top: 4093.9, bottom: 4113.9 }, row), false, 'skipped-row coordinates must never place a marker');
  assert.equal(annotationRectFitsRow({ top: 222, bottom: 242 }, row), true, 'the last line of the row still fits with sub-pixel slack');
  assert.equal(annotationRectFitsRow(null, row), false);
  assert.equal(annotationRectFitsRow({ top: 0, bottom: 10 }, null), true, 'an unexpected DOM keeps the legacy behaviour instead of hiding every marker');
});

test('markers re-measure when a row resumes rendering and never draw outside their row', () => {
  const source = readFileSync(new URL('../../../src/features/chat/components/MessageAnnotations.jsx', import.meta.url), 'utf8');
  assert.match(source, /annotationRectFitsRow\(rect, rowRect\)/, 'marker placement must reject rects outside their row');
  assert.match(source, /closest\('\.chat-message-row'\)/, 'the row box is the element content-visibility skips');
  assert.match(source, /addEventListener\('contentvisibilityautostatechange', refresh, true\)/, 'a row resuming rendering must re-measure');
  assert.match(source, /removeEventListener\('contentvisibilityautostatechange', refresh, true\)/, 'the listener must be removed with the others');
});

test('runtime projections retain annotations and genuinely empty message text', async () => {
  globalThis.window = { HAISH_API_BASE: '' };
  const { buildTaskRuntimeRecord, taskSummaryToRuntimeTask } = await import('../../../src/core/task-runtime.js');
  const live = buildTaskRuntimeRecord({ task_id: 't1', user_message_id: 'u1', annotations: [quote], display_text: '' }, null);
  assert.deepEqual(live.annotations, [quote]);
  assert.equal(live.displayText, '');
  const restored = taskSummaryToRuntimeTask({ task_id: 't1', title: 'Comments on your answer', annotations: [quote], display_text: '', user_message_id: 'u1' });
  assert.deepEqual(restored.annotations, [quote]);
  assert.equal(restored.displayText, '');
  assert.equal(restored.userMessageId, 'u1');
  assert.deepEqual(taskSummaryToRuntimeTask({ task_id: 'old' }).annotations, []);
});

test('the comment box commits on Enter and keeps Shift+Enter as a newline', () => {
  // Exercise the real JSX binding: the editor is a keyboard surface and the
  // previous Cmd/Ctrl+Enter-only shortcut was not discoverable.
  const source = readFileSync(new URL('../../../src/features/chat/components/MessageAnnotations.jsx', import.meta.url), 'utf8');
  const binding = source.match(/onKeyDown=\{([\s\S]*?\n\s*\})\}/);
  assert.ok(binding, 'the comment textarea must bind onKeyDown');
  const commits = [];
  const onKeyDown = new Function('save', `return (${binding[1]});`)(() => commits.push('save'));
  const press = (key, extra = {}) => {
    const event = {
      key, shiftKey: false, metaKey: false, ctrlKey: false, nativeEvent: { isComposing: false },
      defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...extra,
    };
    onKeyDown(event);
    return event;
  };
  assert.equal(press('Enter').defaultPrevented, true, 'plain Enter must not insert a newline');
  assert.deepEqual(commits, ['save']);
  assert.deepEqual(press('Enter', { shiftKey: true }).defaultPrevented, false, 'Shift+Enter must keep the newline');
  assert.deepEqual(commits, ['save']);
  assert.equal(press('Enter', { nativeEvent: { isComposing: true } }).defaultPrevented, false, 'IME confirmation must not commit');
  assert.equal(press('a').defaultPrevented, false, 'other keys must stay inert');
  assert.deepEqual(commits, ['save']);
  // The old modifier shortcut keeps working for muscle memory.
  assert.equal(press('Enter', { metaKey: true }).defaultPrevented, true);
  assert.equal(press('Enter', { ctrlKey: true }).defaultPrevented, true);
  assert.equal(commits.length, 3);
  assert.match(source, /onClick=\{save\}>\{uiText\(drafts\.some\(\(item\) => item\.id === editor\.id\) \? 'Save comment' : 'Add to chat'\)\}/, 'Enter must mirror the labelled button');
});

test('saving a comment hands focus back to the composer', () => {
  // The comment box is a keyboard surface: after it closes the caret belongs in
  // the composer, otherwise the user has to click the input again.
  const source = readFileSync(new URL('../../../src/features/chat/components/MessageAnnotations.jsx', import.meta.url), 'utf8');
  const save = source.match(/const save = \(\) => \{([\s\S]*?)\n {2}\};/);
  assert.ok(save, 'MessageAnnotations must keep its save handler');
  assert.match(save[1], /if \(onSave\(item\) !== false\) \{[^}]*close\(\);[^}]*onSaved\?\.\(\);/);
  assert.match(source, /onSave, onSaved, onError, onNavigate \}, ref\)/);
  const panel = readFileSync(new URL('../../../src/features/chat/components/ChatPanel.jsx', import.meta.url), 'utf8');
  assert.match(panel, /onSave=\{saveAnnotation\} onSaved=\{focusComposerInput\}/, 'ChatPanel must wire the post-save focus');
  const focus = panel.match(/const focusComposerInput = React\.useCallback\(\(\) => \{([\s\S]*?)\}, \[\]\);/);
  assert.ok(focus, 'ChatPanel must own the composer focus helper');
  // Focus synchronously (the focus manager only restores when focus did not move)
  // and once more on the next frame in case it was restored first.
  assert.match(focus[1], /composerInputRef\.current\?\.focusAtEnd\?\.\(\)/);
  assert.match(focus[1], /requestAnimationFrame\(\(\) => composerInputRef\.current\?\.focusAtEnd\?\.\(\)\)/);
  // 输入框组件自己带着外部 ref：不然重点焦只能落在细节组件里一个看不见的节点上。
  const composer = readFileSync(new URL('../../../src/features/chat/components/ChatComposer.jsx', import.meta.url), 'utf8');
  assert.match(composer, /inputRef: inputRefProp,/);
  assert.match(composer, /const inputRef = inputRefProp \|\| localInputRef;/);
});
