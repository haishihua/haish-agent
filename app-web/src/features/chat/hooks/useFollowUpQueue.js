import React from 'react';
import { apiFetch } from '../../../shared/api/client.js';
import { translate } from '../../../shared/lib/locale.js';
import { API_BASE } from '../../../shared/api/base.js';

const EMPTY = [];

// The server owns FIFO order. Retain the original React key and display text
// when a locally submitted item is later returned in a server snapshot.
export function reconcileFollowUps(previous, inputs) {
  if (previous.length === inputs.length && inputs.every(({ id }, index) => previous[index].id === id)) {
    return previous;
  }
  const byId = new Map(previous.map((item) => [item.id, item]));
  return inputs.map((item) => byId.get(item.id) || item);
}

export function useFollowUpQueue(taskId, onError, eventLog) {
  const [queue, setQueue] = React.useState({ taskId: null, inputs: EMPTY });
  const inputs = queue.taskId === taskId ? queue.inputs : EMPTY;
  const url = `${API_BASE}/api/tasks/${taskId}/inputs`;

  function begin(targetTaskId, { id: key, displayText: text }) {
    if (targetTaskId !== taskId) return;
    const draft = { key, text, id: null };
    setQueue((current) => ({ taskId, inputs: [...(current.taskId === taskId ? current.inputs : EMPTY), draft] }));
    return (id) => {
      setQueue((current) => {
        if (!current.inputs.includes(draft)) return current;
        return { taskId, inputs: id
          ? current.inputs.map((item) => item === draft ? { ...draft, id } : item)
          : current.inputs.filter((item) => item !== draft) };
      });
    };
  }

  React.useEffect(() => {
    // While a POST is unresolved a GET might already include its server ID.
    // Resume reconciliation after the receipt so the card never appears twice.
    if (!taskId || inputs.some((item) => !item.id)) return;
    const controller = new AbortController();
    let timer;
    function schedule() {
      timer = setTimeout(poll, inputs.length ? 1000 : 3000);
    }
    async function poll() {
      try {
        const response = await apiFetch(url, { signal: controller.signal });
        if (!response.ok && response.status !== 404) return;
        const snapshot = response.ok ? (await response.json()).inputs : EMPTY;
        if (controller.signal.aborted) return;
        setQueue((current) => {
          if (current !== queue) return current;
          const next = reconcileFollowUps(inputs, snapshot);
          return current.taskId === taskId && inputs === next ? current : { taskId, inputs: next };
        });
      } catch (error) {
        if (error.name !== 'AbortError') console.warn('Follow-up queue refresh failed', error);
      } finally {
        if (!controller.signal.aborted) schedule();
      }
    }
    if (queue.taskId === taskId) schedule();
    else poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [taskId, url, inputs, queue]);

  async function act(id, steer) {
    try {
      const response = await apiFetch(`${url}/${id}${steer ? '/steer' : ''}`, { method: steer ? 'POST' : 'DELETE' });
      if (!response.ok && response.status !== 409) {
        throw new Error(steer ? 'Failed to send queued message.' : 'Failed to remove queued message.');
      }
      setQueue((current) => current.taskId !== taskId ? current : {
        taskId, inputs: current.inputs.filter((item) => item.id !== id),
      });
    } catch (error) { onError?.('error', translate(error.message)); }
  }

  // A live consumption event can arrive before the POST receipt. Discard the
  // matching item before paint so later event-log compaction cannot revive it.
  React.useLayoutEffect(() => {
    if (!inputs.length || !eventLog?.length) return;
    const applied = new Set();
    for (const event of eventLog) {
      if (event.type !== 'task_input_applied') continue;
      for (const item of event.inputs) applied.add(item.input_id || item.inputId);
    }
    const remaining = inputs.filter((item) => !item.id || !applied.has(item.id));
    if (remaining.length !== inputs.length) setQueue({ taskId, inputs: remaining });
  }, [taskId, inputs, eventLog]);
  return { queued: inputs, begin, remove: (id) => act(id, false), steer: (id) => act(id, true) };
}
