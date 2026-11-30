import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
globalThis.window = {};
const { approvalStore } = await import('../../../src/core/approval-store.js');
const { createDraftApprovalModeHandoff } = await import('../../../src/core/draft-approval-mode.js');

const pickerSource = fs.readFileSync(
  new URL('../../../src/features/chat/components/ModelPickers.jsx', import.meta.url),
  'utf8',
);
const composerSource = fs.readFileSync(
  new URL('../../../src/features/chat/components/ChatComposer.jsx', import.meta.url),
  'utf8',
);

test('approval mode on an unsent draft never materialises a conversation', () => {
  const start = pickerSource.indexOf('export function ApprovalModePicker');
  const end = pickerSource.indexOf('function ApprovalModeControl', start);
  assert.ok(start >= 0 && end > start, 'ApprovalModePicker must be found');
  const picker = pickerSource.slice(start, end);
  // The product rule: a draft only becomes a real conversation when the user
  // sends. Creating one just to persist a mode surfaced empty conversations.
  assert.doesNotMatch(picker, /ensureConversation/, 'picker must not create a conversation for a draft');
  assert.match(picker, /if \(draft\) \{\s*approvalStore\.setMode\(conversationId, next\);/, 'a draft keeps its mode locally');
  assert.doesNotMatch(composerSource, /ensureConversation=/, 'composer must not wire a conversation creator into the picker');
});

test('handoff forwards the draft mode to the real conversation on first send', async () => {
  const calls = [];
  const handoff = createDraftApprovalModeHandoff({
    API_BASE: '',
    apiFetch: async (url, init) => { calls.push({ url, body: JSON.parse(init.body) }); return { ok: true }; },
    buildApiHeaders: () => ({ 'x-owner': 'o' }),
  });
  approvalStore.dispose();
  approvalStore.setMode('draft-1', 'strict');
  assert.equal(approvalStore.getMode('real-1'), null);

  await handoff('draft-1', { conversation_id: 'real-1' });
  assert.deepEqual(calls, [{ url: '/api/approvals/mode', body: { mode: 'strict', conversation_id: 'real-1' } }]);
  assert.equal(approvalStore.getMode('real-1'), 'strict', 'the composer switches to the real conversation mode immediately');
});

test('handoff is best effort: a failed write does not block the send', async () => {
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => warnings.push(args[0]);
  try {
    const handoff = createDraftApprovalModeHandoff({
      API_BASE: '',
      apiFetch: async () => ({ ok: false, status: 500 }),
      buildApiHeaders: () => ({}),
    });
    approvalStore.dispose();
    approvalStore.setMode('draft-2', 'full');
    await assert.doesNotReject(() => handoff('draft-2', { conversation_id: 'real-2' }));
    assert.deepEqual(warnings, ['draft approval mode handoff failed']);
  } finally {
    console.warn = originalWarn;
  }
});

test('handoff is a no-op without a draft mode or for the same id', async () => {
  const calls = [];
  const handoff = createDraftApprovalModeHandoff({
    API_BASE: '', apiFetch: async (url) => { calls.push(url); return { ok: true }; }, buildApiHeaders: () => ({}),
  });
  approvalStore.dispose();
  await handoff('draft-3', { conversation_id: 'real-3' });
  approvalStore.setMode('same', 'smart');
  await handoff('same', { conversation_id: 'same' });
  assert.deepEqual(calls, []);
});
