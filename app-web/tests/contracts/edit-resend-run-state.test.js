import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { conversationHandlerSource, taskStreamHandlerSource } from '../helpers/handler-source.js';

const streamSource = taskStreamHandlerSource();
const conversationSource = conversationHandlerSource();
// pending 那一轮的可见性判据与顶掉逻辑在 model/chat-rows.js。
const rowBuilderSource = fs.readFileSync(
  new URL('../../src/features/app/model/chat-rows.js', import.meta.url),
  'utf8',
);
const ackSource = fs.readFileSync(
  new URL('../../src/core/quest-ack.js', import.meta.url),
  'utf8',
);

function handleRetryTaskBranch() {
  const start = conversationSource.indexOf('function handleRetryTask');
  assert.ok(start >= 0, 'handleRetryTask must exist');
  return conversationSource.slice(start, conversationSource.indexOf('\n\n  return {', start));
}

test('acceptance is announced only after a task-scoped server receipt, before content deduplication', () => {
  // The editor waits for server acceptance, not full execution or a local draft.
  // Startup may be lost or already hydrated, so any task-scoped receipt confirms it.
  assert.match(streamSource, /const confirmTask = \(event\) => \{\s*if \(confirmedTaskId \|\| !event\.task_id\) return;/);
  assert.match(streamSource, /settleIdentity\(confirmedTaskId\);\s*streamRequest\?\.onAccepted\?\.\(\);/);
  assert.ok(streamSource.indexOf('confirmTask(normalized);') < streamSource.indexOf('if (!acceptRuntimeEvent(normalized,'),
    'content replay must not discard identity confirmation');
  assert.equal(streamSource.match(/streamRequest\?\.onAccepted\?\.\(\);/g)?.length, 1);
  assert.match(ackSource, /export function createQuestAck\(\) \{/);
  assert.match(ackSource, /accept\(\) \{/);
  assert.match(ackSource, /follow\(run, onLateError\) \{/);
});

test('editing and rerunning a turn keep the editor in charge, not the run', () => {
  const branch = handleRetryTaskBranch();
  assert.match(branch, /const ack = createQuestAck\(\);/);
  assert.match(branch, /onAccepted: ack\.accept,/);
  assert.match(branch, /return ack\.follow\(executeQuest\(/);
  // 老写法：把整段流的 promise 直接交给这一行（编辑框会一直顶在「Sending…」上）。
  assert.doesNotMatch(branch, /return executeQuest\(source/, 'the editor must not wait for the whole run');
  // 接下之后的失败不进编辑框：交给提示条，任务行自己回滚。
  assert.match(branch, /showToast\('error', String\(error\?\.message \|\| error\)\)/);
  // 启动前的校验照旧原样抛出：编辑框留在原地、草稿不丢。
  assert.match(branch, /throw new Error\('Conversation is still loading\. Your changes have not been sent\.'\)/);
});

test('the turn an accepted edit replaces yields at the same moment', () => {
  // 旧的取消态（连同里面那支编辑框）和新一轮的运行态不能同时占位：pendingTurn 一在
  // 时间线上渲染，被它顶掉的那一轮就让位（见 chat/model/task-attempts.js）。
  assert.match(rowBuilderSource, /const pendingTurn = taskRuntimeState\.submission\?\.payload \|\| taskRuntimeState\.pendingTask;/);
  assert.match(rowBuilderSource, /const pendingTurnVisible = Boolean\(pendingTurn/);
  assert.match(rowBuilderSource, /pendingTurnVisible \? pendingTurn : null,/);
  assert.match(rowBuilderSource, /const orderedTasks = collapseFullTaskAttempts\(\n\s*taskRuntimeState\.taskOrder\.map/);
  // 同一份可见性判据同时管「渲染 pending 那一轮」和「顶掉 source turn」，两处不会走散。
  assert.match(rowBuilderSource, /if \(pendingTurnVisible\) \{\n\s*\/\/ 服务端还没接下这一笔/);
  assert.match(rowBuilderSource, /id: `\$\{pendingTurn\.id \|\| 'pending'\}-user`/);
  assert.match(rowBuilderSource, /id: `\$\{pendingTurn\.id \|\| 'pending'\}-agent`/);
  assert.doesNotMatch(rowBuilderSource, /if \(taskRuntimeState\.pendingTask && !taskRuntimeState\.activeTaskId\) \{/,
    'the pending row gate must be shared with the collapse');
});
