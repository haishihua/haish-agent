import test from 'node:test';
import assert from 'node:assert/strict';
import { scheduleHookHarness } from './hook-harness.js';

function nodes(node) {
  return node?.props ? [node, ...node.props.children.flatMap(nodes)] : [];
}

test('pause failure and retry each show one toast without a sticky error', async () => {
  const job = { id: 's', conversation_id: 'c', state: 'active' };
  const state = { dialog: { mode: 'manage', conversationId: 'c' }, items: [job], upsert() {} };
  const messages = [];
  const api = { pause: async () => { throw new Error('Task not found.'); } };
  const hook = scheduleHookHarness('../../../src/features/schedules/components/ScheduleDialog.jsx', 'ScheduleDialog', {
    api, state, onToast: (...args) => messages.push(args),
  }, { AnimateDialog: 'dialog', ScheduleCard: 'card', ErrorState: 'error', remainingUiText: (key) => key,
    useRemainingUiLocale() {}, Pencil: 'edit', Pause: 'pause', History: 'history', Trash2: 'delete' });
  const pause = () => nodes(hook.result).find((node) => node.type === 'button' && node.props.children.includes('Pause')).props.onClick();
  await pause();
  await hook.settle();
  assert.deepEqual(messages, [['error', 'Task not found.']]);
  assert.equal(nodes(hook.result).some((node) => node.type === 'error'), false);
  api.pause = async () => ({ ...job, state: 'paused' });
  await pause();
  assert.deepEqual(messages[1], ['success', 'Scheduled task paused.']);
  hook.unmount();
});
