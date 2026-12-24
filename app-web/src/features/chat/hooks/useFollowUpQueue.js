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

// Promoted inputs are already visible as steering in the execution trace.
export function reconcileEventLog(inputs, eventLog) {
  if (!inputs.length || !eventLog?.length) return inputs;
  const delivered = new Set();
  for (const event of eventLog) {
    if (event.type === 'task_input_promoted') delivered.add(event.inputId || event.input_id || event.payload?.input_id);
    if (event.type !== 'task_input_applied') continue;
    for (const item of event.inputs) delivered.add(item.input_id || item.inputId);
  }
  const remaining = inputs.filter((item) => item.sending || !item.id || !delivered.has(item.id));
  return remaining.length === inputs.length ? inputs : remaining;
}

export function queuedDraft(input, events) {
  const queued = events?.find(event => event.type === 'task_input_queued'
    && (event.inputId || event.input_id) === input.id);
  return {
    text: input.text ?? queued?.message ?? '',
    images: queued?.imageAttachments?.length ? queued.imageAttachments : input.imageAttachments || [],
    annotations: input.annotations || queued?.annotations || [],
  };
}

export function useFollowUpQueue(taskId, onError, eventLog, onSteer) {
  const [queue, setQueue] = React.useState({ taskId: null, inputs: EMPTY });
  const inputs = queue.taskId === taskId ? queue.inputs : EMPTY;
  const url = `${API_BASE}/api/tasks/${taskId}/inputs`;

  function begin(targetTaskId, { id: key, displayText: text, annotations, imageAttachments }) {
    if (targetTaskId !== taskId) return;
    const draft = { key, text, annotations, imageAttachments, id: null };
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
    // Pause while a POST is unresolved, so stale snapshots cannot resurrect a
    // promoted card or duplicate a submission before its server ID arrives.
    if (!taskId || inputs.some((item) => !item.id || item.sending || item.editing)) return;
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

  async function act(id, steer, restore) {
    const input = inputs.find((item) => item.id === id);
    if (!input || input.sending || input.editing) return;
    const draft = restore && queuedDraft(input, eventLog);
    if (steer || restore) setQueue((current) => current.taskId !== taskId ? current : {
      taskId, inputs: current.inputs.map((item) => item.id === id ? { ...item, sending: steer, editing: Boolean(restore) } : item),
    });
    try {
      if (steer) await onSteer(taskId, input);
      else {
        const response = await apiFetch(`${url}/${id}`, { method: 'DELETE' });
        if (!response.ok && response.status !== 409) throw new Error('Failed to remove queued message.');
        if (restore && response.ok) restore(draft);
      }
      setQueue((current) => current.taskId !== taskId ? current : {
        taskId, inputs: current.inputs.filter((item) => item.id !== id),
      });
    } catch (error) {
      if (steer || restore) setQueue((current) => current.taskId !== taskId ? current : {
        taskId, inputs: current.inputs.map((item) => item.id === id ? input : item),
      });
      onError?.('error', translate(error.message));
    }
  }

  React.useLayoutEffect(() => {
    const remaining = reconcileEventLog(inputs, eventLog);
    if (remaining !== inputs) setQueue({ taskId, inputs: remaining });
  }, [taskId, inputs, eventLog]);
  return { queued: inputs.filter((item) => !item.sending), begin, edit: (id, restore) => act(id, false, restore), remove: (id) => act(id, false), steer: (id) => act(id, true) };
}
