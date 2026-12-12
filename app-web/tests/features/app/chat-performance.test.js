import test from 'node:test';
import assert from 'node:assert/strict';
import { searchMarkers, searchMessages } from '../../../src/features/chat/model/conversation-search.js';
import { createPanelQuestSelector } from '../../../src/features/app/model/shell-derived-state.js';
import { compactWorkspaceStateForStorage } from '../../../src/features/conversations/model/workspace-state.js';

test('storage keeps selection, expansion and ordering without reading any task payloads', () => {
  const conversation = {
    id: 'a', executionMode: 'chat', userExpanded: true, tasksExpanded: true, manualOrderAt: 123,
    get tasks() { throw new Error('Unexpected history traversal'); },
  };
  const stored = compactWorkspaceStateForStorage({
    activeConversationId: 'a', activeProjectId: 'p',
    projects: [{ id: 'p', executionMode: 'chat', conversations: [conversation] }],
  });
  assert.equal(stored.activeConversationId, 'a');
  assert.deepEqual(stored.projects[0].conversations[0], {
    id: 'a', executionMode: 'chat', userExpanded: true, tasksExpanded: true, manualOrderAt: 123,
  });
});

test('a live answer keeps the sidebar projection stable until a visible change or completion', () => {
  const select = createPanelQuestSelector();
  const original = { taskId: 't', conversationId: 'c', status: 'running', stage: 'in_progress', createdAt: 1 };
  const state = (task) => ({ taskOrder: ['t'], tasksById: { t: task } });
  const first = select(state(original));
  const streamed = { ...original, answerText: 'Hello', updatedAt: 120 };
  assert.equal(select(state(streamed)), first);
  const renamed = select(state({ ...streamed, title: 'Renamed' }));
  assert.notEqual(renamed, first);
  assert.equal(renamed[0].title, 'Renamed');
  const finished = select(state({ ...streamed, title: 'Renamed', serverFinished: true }));
  assert.notEqual(finished, renamed);
  assert.equal(finished[0].serverFinished, true);
  assert.equal(finished[0].answerText, 'Hello');
  assert.equal(select({ taskOrder: [], tasksById: {} }).length, 0);
});

test('sidebar projection follows pending turns, task ordering, conversation and workflow changes', () => {
  const select = createPanelQuestSelector();
  const a = { taskId: 'a', status: 'running', conversationId: 'A' };
  const state = { tasksById: { a, b: { taskId: 'b' } }, taskOrder: ['a', 'b'] };
  const before = select(state);
  assert.equal(select({ ...state, pendingTask: { id: 'temp' } }).length, 3);
  assert.deepEqual(select({ ...state, taskOrder: ['b', 'a'] }).map((t) => t.taskId), ['b', 'a']);
  const moved = { ...state, tasksById: { ...state.tasksById, a: { ...a, conversationId: 'B' } } };
  assert.notEqual(select(moved), before);
  assert.equal(select(moved)[0].conversationId, 'B');
  const workflowRun = { status: 'waiting_input' };
  const next = { ...moved, tasksById: { ...moved.tasksById, a: { ...moved.tasksById.a, workflowRun } } };
  assert.equal(select(next)[0].workflowRun, workflowRun);
});

test('search indexes historical message bodies, ignores hidden content and distinguishes repeated hits', () => {
  const messages = [
    { id: 'a', role: 'user', text: 'A.**b** and a.b' },
    { id: 'b', role: 'agent', text: '[正文](https://a.b)', traceTimeline: [{ text: 'a.b' }] },
    { id: 'c', role: 'agent', streaming: true, text: 'a.b' },
    { id: 'd', role: 'agent', text: '```js\na.b = 2\n```' },
    { id: 'e', role: 'agent', status: 'failed', text: 'a.b' },
  ];
  assert.deepEqual(searchMessages(messages, 'a.b').map(({ id, occurrence }) => [id, occurrence]),
    [['a', 0], ['a', 1], ['d', 0]]);
  assert.equal(searchMessages(messages, '正文').length, 1);
  assert.deepEqual(searchMessages(messages, '   '), []);
});

test('search preserves literal code and indexes visible labels and entities, without Markdown metadata', () => {
  const messages = [{ id: 'rich', role: 'agent', text: [
    '## 前缀**标题**', 'See [read me][target] &amp; &#x1F680;.',
    '`foo**stuff**bar` and `[test](literal-url)`', '',
    '[target]: https://hidden.test/path', '',
    '| A | B |', '|---|---|', '| col1 | **col2** |', '',
    '```hidden-language', 'Code **here**', '```',
  ].join('\n') }];
  for (const term of ['前缀标题', 'read me', '&', '🚀', 'foo**stuff**bar', 'literal-url', 'col2', 'Code **here**']) {
    assert.equal(searchMessages(messages, term).length, 1, term);
  }
  for (const term of ['##', 'target', 'hidden.test', 'amp;', 'hidden-language']) {
    assert.equal(searchMessages(messages, term).length, 0, term);
  }
});

test('thousands of hits remain navigable with a bounded number of track markers', () => {
  const hits = searchMessages([{ id: 'a', role: 'agent', text: '的'.repeat(2000) }], '的');
  assert.equal(hits.length, 2000);
  const markers = searchMarkers(hits, 1567);
  assert.ok(markers.length <= 100);
  assert.ok(markers.includes(1567));
});
