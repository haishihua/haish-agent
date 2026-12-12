// Use logical event IDs so a completed log can be repacked between pages.
export async function earlierEvents(apiFetch, base, conversationId, taskId, cursor, { all, signal } = {}) {
  const pages = [];
  do {
    const response = await apiFetch(
      `${base}/api/tasks/${encodeURIComponent(taskId)}/events/page?before_event_id=${encodeURIComponent(cursor)}`,
      { method: 'GET', signal }, { json: false },
    );
    if (!response.ok) throw new Error(`earlier events failed: ${response.status}`);
    const page = await response.json();
    if (page.task_id !== taskId || page.conversation_id !== conversationId
      || !Array.isArray(page.events) || page.earlier_cursor === cursor) {
      throw new Error('Invalid earlier event page');
    }
    pages.push(page.events);
    cursor = page.earlier_cursor;
  } while (all && cursor);
  return { events: pages.reverse().flat(), cursor };
}
