// Pending Thinking deltas that arrived after the last React-visible task snapshot.
// The stream applies them to the runtime immediately; only the mounted Thinking
// card subscribes here, so 32ms deltas no longer force the whole AppShell tree
// to reconcile. Any root snapshot sync clears the pending suffix because that
// snapshot already contains the corresponding events.

const pendingByTaskBlock = new Map();
const syncedBlockByTask = new Map();
const listeners = new Set();

const taskKey = (conversationId, taskId) => `${conversationId || ''}\u0000${taskId || ''}`;
const blockKey = (conversationId, taskId, blockId) => (
  `${taskKey(conversationId, taskId)}\u0000${blockId || ''}`
);

function emit() {
  for (const listener of listeners) listener();
}

function currentSyncedBlock(conversationId, taskId) {
  return syncedBlockByTask.get(taskKey(conversationId, taskId));
}

function resolvedBlockId(conversationId, taskId, blockId) {
  const explicit = String(blockId || '');
  if (explicit) return explicit;
  const synced = currentSyncedBlock(conversationId, taskId);
  return synced == null ? '' : synced;
}

export function subscribeLiveThinking(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function liveThinkingPendingText(conversationId, taskId, blockId) {
  const resolved = resolvedBlockId(conversationId, taskId, blockId);
  return pendingByTaskBlock.get(blockKey(conversationId, taskId, resolved))?.text || '';
}

export function appendLiveThinkingDelta(conversationId, taskId, blockId, delta) {
  const text = String(delta || '');
  if (!conversationId || !taskId || !text) return;
  const resolved = resolvedBlockId(conversationId, taskId, blockId);
  const key = blockKey(conversationId, taskId, resolved);
  const record = pendingByTaskBlock.get(key);
  pendingByTaskBlock.set(key, {
    conversationId,
    taskId,
    blockId: resolved,
    text: (record?.text || '') + text,
  });
  emit();
}

export function clearLiveThinkingPending(conversationId) {
  if (!conversationId) return;
  const prefix = `${conversationId}\u0000`;
  let changed = false;
  for (const key of pendingByTaskBlock.keys()) {
    if (!key.startsWith(prefix)) continue;
    pendingByTaskBlock.delete(key);
    changed = true;
  }
  if (changed) emit();
}

export function markLiveThinkingSynced(conversationId, taskId, blockId) {
  if (!conversationId || !taskId) return;
  const key = taskKey(conversationId, taskId);
  const explicit = String(blockId || '');
  const block = explicit || currentSyncedBlock(conversationId, taskId) || '';
  syncedBlockByTask.set(key, block);
  if (syncedBlockByTask.size > 256) {
    syncedBlockByTask.delete(syncedBlockByTask.keys().next().value);
  }
}

export function isLiveThinkingSynced(conversationId, taskId, blockId) {
  if (!conversationId || !taskId) return false;
  const synced = currentSyncedBlock(conversationId, taskId);
  if (synced == null) return false;
  const explicit = String(blockId || '');
  return explicit ? synced === explicit : true;
}
