// 首屏渲染最近的消息。向两端翻页时保留重叠的行，超过上限便回收远端 DOM。
// 搜索、批注、↑ 历史回填和重试/编辑的判断仍然用完整的 messages。
export const CHAT_ROW_WINDOW_INITIAL = 24;
export const CHAT_ROW_WINDOW_PAGE = 12;
export const CHAT_ROW_WINDOW_LIMIT = 72;
// Only unmounted rows need a height estimate. Mounted bubbles retain their real,
// variable heights (including images and expanded execution steps).
const ESTIMATED_ROW_HEIGHT = 160;

export function messageWindow(rows, firstId, count) {
  const size = Math.min(rows.length, count, CHAT_ROW_WINDOW_LIMIT);
  const index = firstId == null ? -1 : rows.findIndex((row) => row.id === firstId);
  const start = Math.min(rows.length - size, index < 0 ? rows.length : index);
  const end = start + size;
  const estimate = rows.length > CHAT_ROW_WINDOW_LIMIT ? ESTIMATED_ROW_HEIGHT : 0;
  return { start, end, above: start * estimate, below: (rows.length - end) * estimate };
}

export function windowAround(rows, index, count = CHAT_ROW_WINDOW_INITIAL) {
  const size = Math.min(rows.length, count, CHAT_ROW_WINDOW_LIMIT);
  const start = Math.min(rows.length - size, Math.max(0, index - Math.floor(size / 2)));
  return { firstId: start + size < rows.length ? rows[start].id : null, count };
}

export function shiftMessageWindow(rows, { start, end }, direction) {
  const earlier = direction < 0;
  const nextStart = earlier ? Math.max(0, start - CHAT_ROW_WINDOW_PAGE) : start;
  const nextEnd = earlier ? end : Math.min(rows.length, end + CHAT_ROW_WINDOW_PAGE);
  const count = Math.min(nextEnd - nextStart, CHAT_ROW_WINDOW_LIMIT);
  const first = earlier ? nextStart : nextEnd - count;
  return { firstId: first + count < rows.length ? rows[first].id : null, count };
}
// 离列表顶还有这么多像素就开始补页：等滚到 0 再补，用户会先看到一片空白。
export const CHAT_ROW_WINDOW_TRIGGER_PX = 400;
// 记住最近几个会话各自的窗口大小，切回来仍定位到最新消息。
export const CHAT_ROW_WINDOW_MEMORY = 4;

// 视口里那几行「执行记录还没回拉」的任务（行上有 data-trace-pending）。
//
// 回拉要看的是这几行，而不是待补水队列里最新的一页：两者在长会话里是反的——
// 最新一页永远在视口下方。以前在会话顶部也按队列从新往旧翻，看得见的行一直补不到，
// 于是一个手势之后整条历史被一页页翻完（界面上就是一直转圈 + 内容抽搐）。
// 留在原地的上一会话行组是 display:none，没有布局盒子，自然不算可见。
export function visiblePendingTaskIdsIn(container, viewport, taskIdByRowId, lookaheadPx = CHAT_ROW_WINDOW_TRIGGER_PX) {
  if (!container || !viewport) return [];
  const lookahead = Number.isFinite(Number(lookaheadPx)) ? Number(lookaheadPx) : 0;
  const ids = [];
  for (const row of container.querySelectorAll('[data-trace-pending]')) {
    if (!row.getClientRects().length) continue;
    const rect = row.getBoundingClientRect();
    if (rect.bottom < viewport.top || rect.top > viewport.bottom + lookahead) continue;
    const taskId = taskIdByRowId?.get?.(String(row.dataset?.messageId || ''));
    if (taskId && !ids.includes(taskId)) ids.push(taskId);
  }
  return ids;
}

/** 记住某个会话渲染到第几行（超出 limit 的老会话被丢掉，内存有界）。 */
export function rememberRowWindow(memory, conversationId, count, limit = CHAT_ROW_WINDOW_MEMORY) {
  if (!memory || typeof memory.set !== 'function' || !conversationId) return memory;
  const size = Number.isFinite(Number(count)) ? Math.max(0, Math.floor(Number(count))) : CHAT_ROW_WINDOW_INITIAL;
  memory.delete(conversationId);
  memory.set(conversationId, size);
  const max = Number.isFinite(Number(limit)) ? Math.max(1, Math.floor(Number(limit))) : CHAT_ROW_WINDOW_MEMORY;
  while (memory.size > max) memory.delete(memory.keys().next().value);
  return memory;
}

export function recallRowWindow(memory, conversationId, fallback = CHAT_ROW_WINDOW_INITIAL) {
  const value = memory && typeof memory.get === 'function' ? Number(memory.get(conversationId)) : Number.NaN;
  return Number.isFinite(value) && value >= CHAT_ROW_WINDOW_INITIAL ? value : fallback;
}
