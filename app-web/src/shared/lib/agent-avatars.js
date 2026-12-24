export const AGENT_AVATARS = [
  'clover', 'flower', 'star', 'ghost', 'mech', 'circle',
  'hexagon', 'square', 'triangle', 'blob', 'drop', 'droid',
  'alien', 'cat', 'cloud', 'pill', 'pebble', 'puddle',
];

const STORAGE_KEY = 'haish.agent-avatars.v1';
const listeners = new Set();
let cachedRaw = null;
let cachedMap = {};
let pendingPersistence = false;

function avatarStorage() {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

function parseAvatarMap(raw) {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter(([id, type]) => id && AGENT_AVATARS.includes(type)));
  } catch {
    return {};
  }
}

// useSyncExternalStore requires a stable snapshot until preferences change.
export function getAgentAvatarMap() {
  if (pendingPersistence) return cachedMap;
  let raw = '';
  try {
    raw = avatarStorage()?.getItem(STORAGE_KEY) || '';
  } catch {
    raw = '';
  }
  if (raw !== cachedRaw) {
    cachedMap = parseAvatarMap(raw);
    cachedRaw = raw;
  }
  return cachedMap;
}

export function agentAvatarIdFor(agentId, map = getAgentAvatarMap()) {
  const id = String(agentId || '').trim();
  if (AGENT_AVATARS.includes(map[id])) return map[id];
  if (!id || id === 'preset.general') return 'droid';
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
  return AGENT_AVATARS[hash % AGENT_AVATARS.length];
}

export function saveAgentAvatar(agentId, avatarId) {
  const id = String(agentId || '').trim();
  if (!id) return getAgentAvatarMap();
  const next = { ...getAgentAvatarMap() };
  if (AGENT_AVATARS.includes(avatarId)) next[id] = avatarId;
  else delete next[id];
  const raw = JSON.stringify(next);
  pendingPersistence = true;
  try {
    const storage = avatarStorage();
    if (storage) {
      storage.setItem(STORAGE_KEY, raw);
      pendingPersistence = false;
    }
  } catch {
    // Keep the in-memory selection if storage is unavailable.
  }
  cachedRaw = raw;
  cachedMap = next;
  listeners.forEach((listener) => listener());
  return next;
}

export function subscribeAgentAvatars(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
