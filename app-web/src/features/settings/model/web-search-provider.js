// Search provider rows (Settings → Tools → Web Search).
//
// core 用 `provider` 单选；列表只认服务端确认过的 key。
import { WEB_SEARCH_PROVIDER_OPTIONS } from './settings-records.js';
import { normalizeWebSearchDraft } from './settings-payload.js';

const isProvider = (id) => WEB_SEARCH_PROVIDER_OPTIONS.some((provider) => provider.id === id);

export function webSearchProviderState(web, id) {
  const draft = web?.providers?.[id] || {};
  const enabled = draft.enabled !== false;
  const configured = Boolean(draft.api_key_configured);
  return { enabled, configured, active: web?.provider === id && enabled && configured };
}

// 右侧只留一个开关：开关开着就是当前生效的 provider（与 core 的单选 `provider` 一致）。
// 已经是这家时原样返回：调用方靠「同一个对象」判断这次点击无需保存。
export function activateWebSearchProvider(web, id) {
  if (!isProvider(id)) return web;
  if (web?.provider === id && web?.providers?.[id]?.enabled !== false) return web;
  return normalizeWebSearchDraft({
    ...web,
    provider: id,
    providers: { ...web?.providers, [id]: { ...(web?.providers?.[id] || {}), enabled: true } },
  });
}

// A nonblank key activates this provider in the same request that saves it.
// A blank field keeps the saved key and leaves the active provider unchanged.
export function webSearchProviderSaveDraft(web, id, apiKey) {
  const key = String(apiKey || '').trim();
  if (!key || !isProvider(id)) return web;
  return activateWebSearchProvider(patchWebSearchProvider(web, id, { api_key: key }), id);
}

export function patchWebSearchProvider(web, id, patch) {
  if (!isProvider(id)) return web;
  return normalizeWebSearchDraft({
    ...web,
    providers: { ...web?.providers, [id]: { ...(web?.providers?.[id] || {}), ...patch } },
  });
}
