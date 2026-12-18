// 任务记录的共用原语：id、时间戳、图片引用归一。
// conversations 与 tasks 都读这一份，谁也不再为了拿时间戳去 import 对方。
import { chatImagePreviewUrl } from '../shared/api/chat-image.js';
import { fileUriPath } from '../shared/lib/file-uri.js';

export function generateHexId() {
  if (window.crypto?.randomUUID) {
    return window.crypto.randomUUID().replace(/-/g, '');
  }
  return `${Date.now().toString(16)}${Math.random().toString(16).slice(2, 18)}`;
}

export function normalizeChatImageRefs(refs, conversationId) {
  return (Array.isArray(refs) ? refs : [])
    .filter((ref) => ref && (ref.path || ref.previewUrl))
    .map((ref, index) => ({
      image_id: ref.image_id || ref.imageId || `image-${index}`,
      path: ref.path || '',
      mime: ref.mime || null,
      previewUrl: chatImagePreviewUrl(ref, conversationId),
    }));
}

function isRestoredChatImageRef(ref) {
  return /^restored-image-\d+-/.test(ref.image_id || ref.imageId || '');
}

function chatImageLocalPath(ref) {
  let path = String(ref.path || '').trim();
  if (/^file:\/\//i.test(path)) path = fileUriPath(path);
  // URLs are not local paths, but a Windows drive letter is not a URL scheme.
  if (/^[a-z][a-z0-9+.-]*:/i.test(path) && !/^[a-z]:[\\/]/i.test(path)) return '';
  return /^(?:[a-z]:[\\/]|\\\\)/i.test(path) ? path.replace(/\\/g, '/') : path;
}

function mergeChatImageRefValue(existing = {}, incoming = {}) {
  // 正文 marker 只是兜底，不能覆盖上传接口给的真实 id、完整路径和预览。
  // 两边都是 marker 时也保留带目录的那份，避免退回裸文件名预览。
  const preferExisting = isRestoredChatImageRef(incoming) && (
    !isRestoredChatImageRef(existing)
    || (chatImageLocalPath(existing).includes('/') && !chatImageLocalPath(incoming).includes('/'))
  );
  const [fallback, preferred] = preferExisting ? [incoming, existing] : [existing, incoming];
  // A normalized filename marker already has a preview URL for the short path.
  // Do not reuse it after resolving that marker to the upload's complete path.
  const fallbackPreview = isRestoredChatImageRef(fallback)
    && chatImageLocalPath(fallback) !== chatImageLocalPath(preferred) ? '' : fallback.previewUrl;
  return {
    ...fallback,
    ...preferred,
    image_id: preferred.image_id || preferred.imageId || fallback.image_id || fallback.imageId,
    path: preferred.path || fallback.path || '',
    mime: preferred.mime || fallback.mime || null,
    previewUrl: preferred.previewUrl || fallbackPreview || '',
  };
}

export function mergeChatImageRefs(...groups) {
  // 调用方传入同一任务 / 消息的来源，不跨任务按文件名匹配。
  // 先看齐所有路径，再匹配裸文件名 marker；同名对应多个目录时不猜，
  // 也不把两个不同的完整路径按 basename 合并。
  const refs = groups.flat().filter(Boolean);
  const pathsByFilename = new Map();
  for (const ref of refs) {
    const path = chatImageLocalPath(ref);
    const separator = path.lastIndexOf('/');
    if (separator < 0) continue;
    const filename = path.slice(separator + 1);
    if (!pathsByFilename.has(filename)) pathsByFilename.set(filename, new Set());
    pathsByFilename.get(filename).add(path);
  }
  const mergedByKey = new Map();
  for (const ref of refs) {
    const localPath = chatImageLocalPath(ref);
    const candidates = isRestoredChatImageRef(ref) && !localPath.includes('/')
      ? pathsByFilename.get(localPath) : null;
    const path = candidates?.size === 1
      ? candidates.values().next().value
      : (localPath || String(ref.path || '').trim());
    // Exact paths still deduplicate references whose synthesized ids differ.
    const key = path || ref.image_id || ref.imageId || ref.previewUrl;
    if (!key) continue;
    mergedByKey.set(key, mergedByKey.has(key)
      ? mergeChatImageRefValue(mergedByKey.get(key), ref) : ref);
  }
  return [...mergedByKey.values()];
}

export function timestampValue(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

export function taskUpdatedTimestamp(task) {
  if (!task) return 0;
  return Math.max(
    timestampValue(task.updatedAt),
    timestampValue(task.updated_at),
    timestampValue(task.completedAt),
    timestampValue(task.completed_at),
    timestampValue(task.createdAt),
    timestampValue(task.created_at),
  );
}

export function taskCreatedTimestamp(task) {
  if (!task) return 0;
  return Math.max(
    timestampValue(task.createdAt),
    timestampValue(task.created_at),
  );
}
