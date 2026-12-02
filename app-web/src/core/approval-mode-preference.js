import { buildOwnerScopedStorageKey } from '../shared/api/client.js';

export const APPROVAL_MODE_PREFERENCE_KEY = 'haish_approval_mode_v1';
export const APPROVAL_MODE_IDS = ['strict', 'smart', 'full'];

/**
 * The approval mode a brand-new chat should start with.
 *
 * A conversation's own mode lives on the server and always wins once the
 * conversation exists. A draft has no server row yet, so without this the
 * composer would fall back to the backend default and the user's last pick
 * would be forgotten between chats. Only an explicit pick is written here:
 * loading an existing conversation must not silently rewrite the default.
 */
export function approvalModePreferenceKey(ownerId) {
  return buildOwnerScopedStorageKey(APPROVAL_MODE_PREFERENCE_KEY, ownerId);
}

export function readApprovalModePreference(storage, ownerId) {
  const key = approvalModePreferenceKey(ownerId);
  if (!key || !storage) return null;
  try {
    const value = String(storage.getItem(key) || '').trim();
    return APPROVAL_MODE_IDS.includes(value) ? value : null;
  } catch (_) {
    // Private mode or a blocked storage origin: behave as if nothing was saved.
    return null;
  }
}

export function writeApprovalModePreference(storage, ownerId, mode) {
  const key = approvalModePreferenceKey(ownerId);
  if (!key || !storage || !APPROVAL_MODE_IDS.includes(mode)) return false;
  try {
    storage.setItem(key, mode);
    return true;
  } catch (_) {
    // The pick still applies to this session when storage is unavailable.
    return false;
  }
}

/**
 * The mode a freshly opened composer starts from.
 *
 * Only a chat that does not exist on the server yet inherits the remembered
 * pick. A real conversation always takes its own stored mode, so switching
 * between conversations can never rewrite what the user sees there.
 */
export function resolveDraftApprovalMode(draft, storage, ownerId) {
  return draft ? readApprovalModePreference(storage, ownerId) : null;
}
