import { approvalStore } from './approval-store.js';

/**
 * Hand a draft-only approval mode to the conversation it just became.
 *
 * While a conversation is still an unsent draft, the composer stores the chosen
 * approval mode on the draft id only: the server has no conversation to attach
 * it to yet, and creating one just for the mode would surface an empty
 * conversation in the sidebar before the user ever sent a message. When the
 * first send materialises the real conversation, this forwards that choice so
 * the very first tool call already runs under the mode the user picked.
 *
 * Best effort by design: a failed write must never block the send. The task then
 * runs under the server default and the composer shows the real conversation's
 * mode, which is the same thing the user would see after a refresh.
 */
export function createDraftApprovalModeHandoff({ API_BASE, apiFetch, buildApiHeaders }) {
  return async function handoffDraftApprovalMode(draftId, detail) {
    const conversationId = detail?.conversation_id;
    if (!draftId || !conversationId || draftId === conversationId) return;
    const mode = approvalStore.getMode(draftId);
    if (!mode) return;
    approvalStore.setMode(conversationId, mode);
    try {
      const response = await apiFetch(`${API_BASE}/api/approvals/mode`, {
        method: 'POST',
        headers: { ...buildApiHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode, conversation_id: conversationId }),
      });
      if (!response.ok) throw new Error(`Set approval mode failed: ${response.status}`);
    } catch (error) {
      // The send already owns the conversation; losing the preference is not
      // worth failing the turn over. Surface it in the console for diagnosis.
      console.warn('draft approval mode handoff failed', error);
    }
  };
}
