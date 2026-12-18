import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeChatImageRefs, normalizeChatImageRefs } from '../../../src/core/task-record.js';
import { stripChatImageAugmentation } from '../../../src/core/message-text.js';
import { taskDetailToRuntimeTask, taskSummaryToRuntimeTask } from '../../../src/core/task-runtime.js';
import { chatImageFallbacksByTaskIdFromMessages } from '../../../src/features/conversations/model/workspace-state.js';
import { buildChatRows } from '../../../src/features/app/model/chat-rows.js';

const conversationId = 'image-conversation';
const filename = 'pasted-20261215113830-c31edb57.png';
const upload = {
  image_id: 'c31edb57f6d4468690bba882c5634c50',
  path: `/tmp/Haish (Dev)/conversations/${conversationId}/images/${filename}`,
  mime: 'image/png',
};
const marker = (path) => `[user attached image #1: ${path}]`;
const restoredRefs = (path) => stripChatImageAugmentation(marker(path)).imageRefs;
const record = (overrides = {}) => ({
  task_id: 'image-task',
  conversation_id: conversationId,
  title: 'Inspect this image',
  status: 'cancelled',
  stage: 'done',
  created_at: '2026-12-15T03:38:30.000Z',
  completed_at: '2026-12-15T03:38:50.000Z',
  image_attachments: [upload],
  ...overrides,
});

for (const status of ['cancelled', 'done', 'running']) {
  test(`${status} turn restores one thumbnail from an upload plus a filename-only message marker`, () => {
    const source = record({ status });
    const fallbacks = chatImageFallbacksByTaskIdFromMessages([{
      role: 'user', task_id: source.task_id,
      content: `${source.title}\n\n${marker(filename)}`,
    }], conversationId);
    const task = taskSummaryToRuntimeTask(source, fallbacks.get(source.task_id));
    const rows = buildChatRows({
      agentOptions: [], chatMessageRowsCache: new WeakMap(), conversationId,
      currentConversation: null, settledRuntimeTaskIds: new Set(),
      taskRuntimeState: { taskOrder: [task.taskId], tasksById: { [task.taskId]: task } },
    });
    const user = rows.find((row) => row.role === 'user');

    assert.equal(source.image_attachments.length, 1);
    assert.equal(user.images.length, 1);
    assert.equal(user.images[0].image_id, upload.image_id);
    assert.equal(user.images[0].path, upload.path);
    assert.equal(user.images[0].mime, upload.mime);
    assert.equal(new URL(user.images[0].previewUrl, 'http://runtime').searchParams.get('image_path'), upload.path);
  });
}

test('title, description and message fallbacks stay deduplicated through repeated task hydration', () => {
  const source = record({
    title: `Inspect this image\n\n${marker(filename)}`,
    description: `Image task\n\n${marker(upload.path)}`,
  });
  let task = taskSummaryToRuntimeTask(source, normalizeChatImageRefs(restoredRefs(filename), conversationId));
  for (let index = 0; index < 3; index += 1) {
    task = taskDetailToRuntimeTask({ ...source, events: [] }, task);
    assert.equal(task.imageAttachments.length, 1);
    assert.equal(task.imageAttachments[0].image_id, upload.image_id);
    assert.equal(task.imageAttachments[0].path, upload.path);
  }
  assert.equal(task.title, 'Inspect this image');
  assert.equal(task.description, 'Image task');
});

test('filename markers never replace authoritative upload metadata, in either source order', () => {
  const authoritative = { ...upload, previewUrl: 'blob:uploaded-preview' };
  const fallback = normalizeChatImageRefs(restoredRefs(filename), conversationId);
  for (const groups of [[fallback, [authoritative]], [[authoritative], fallback]]) {
    assert.deepEqual(mergeChatImageRefs(...groups), [authoritative]);
  }
});

test('full-path markers keep the real upload id, MIME and preview, in either source order', () => {
  const authoritative = { ...upload, previewUrl: 'blob:uploaded-preview' };
  const fallback = normalizeChatImageRefs(restoredRefs(upload.path), conversationId);
  for (const groups of [[fallback, [authoritative]], [[authoritative], fallback]]) {
    assert.deepEqual(mergeChatImageRefs(...groups), [authoritative]);
  }
});

test('file URI markers and absolute paths identify the same upload', () => {
  const uri = `file://${upload.path.replaceAll(' ', '%20')}`;
  const refs = mergeChatImageRefs([upload], restoredRefs(uri));
  assert.equal(refs.length, 1);
  assert.equal(refs[0].image_id, upload.image_id);
  assert.equal(refs[0].path, upload.path);
});

test('Windows upload paths also match filename-only markers', () => {
  const windowsUpload = { ...upload, path: `C:\\Haish\\conversations\\images\\${filename}` };
  assert.deepEqual(mergeChatImageRefs([windowsUpload], restoredRefs(filename)), [{ ...windowsUpload, previewUrl: '' }]);
});

test('different full paths with the same filename stay separate and an ambiguous marker is not guessed', () => {
  const other = { ...upload, image_id: 'other-upload', path: `/tmp/other/images/${filename}` };
  const refs = mergeChatImageRefs([upload, other], restoredRefs(filename));
  assert.deepEqual(refs.map((ref) => ref.path), [upload.path, other.path, filename]);
});

test('filename reconciliation stays within each task, not the whole conversation', () => {
  const other = { ...upload, image_id: 'other-upload', path: `/tmp/other/images/${filename}` };
  const messages = ['first', 'second'].map((task_id) => ({ role: 'user', task_id, content: marker(filename) }));
  const fallbacks = chatImageFallbacksByTaskIdFromMessages(messages, conversationId);
  for (const [taskId, image] of [['first', upload], ['second', other]]) {
    const task = taskSummaryToRuntimeTask(record({ task_id: taskId, image_attachments: [image] }), fallbacks.get(taskId));
    assert.equal(task.imageAttachments.length, 1);
    assert.equal(task.imageAttachments[0].path, image.path);
    assert.equal(task.imageAttachments[0].image_id, image.image_id);
  }
});

test('distinct structured filename refs are not treated as restored markers', () => {
  const other = { image_id: 'other-upload', path: filename, mime: 'image/png' };
  assert.deepEqual(mergeChatImageRefs([upload, other]), [upload, other]);
});

test('legacy marker-only images and unmatched filename markers remain visible', () => {
  const fallbacks = restoredRefs(filename);
  assert.deepEqual(mergeChatImageRefs(fallbacks), fallbacks);
  const task = taskSummaryToRuntimeTask(record({ image_attachments: [] }), fallbacks);
  assert.equal(task.imageAttachments.length, 1);
  assert.equal(task.imageAttachments[0].path, filename);
  const unmatched = restoredRefs('another.png');
  assert.deepEqual(mergeChatImageRefs([upload], unmatched), [upload, ...unmatched]);
});

test('remote URLs are not candidates for filename-only local markers', () => {
  const remote = { image_id: 'remote', path: `https://example.com/${filename}` };
  const fallback = restoredRefs(filename);
  assert.deepEqual(mergeChatImageRefs([remote], fallback), [remote, ...fallback]);
});

test('exact path deduplication keeps distinct images in order without mutating inputs', () => {
  const other = { ...upload, image_id: 'second-upload', path: '/tmp/images/second.png' };
  const inputs = [Object.freeze({ ...upload }), Object.freeze({ ...other })];
  const markers = [...restoredRefs(upload.path), ...restoredRefs(other.path)];
  const refs = mergeChatImageRefs(Object.freeze(inputs), Object.freeze(markers));
  assert.deepEqual(refs.map(({ image_id, path }) => ({ image_id, path })), inputs.map(({ image_id, path }) => ({ image_id, path })));
  assert.equal(inputs[0].image_id, upload.image_id);
  assert.match(markers[0].image_id, /^restored-image-/);
});
