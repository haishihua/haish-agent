import React from 'react';
import { GlassButton } from '../../../shared/ui/liquid-glass/glass-button';
import { AgentAvatar, roleAvatars } from '../../../shared/ui/AgentAvatar.jsx';
import { apiFetch } from '../../../shared/api/client.js';
import { API_BASE } from '../../../shared/api/base.js';
import { ChildPanelTarget, OpenChildPanel } from './nodes/shared.js';
import './child-agents.css';

const live = (row) => ['queued', 'running'].includes(row.status);
export function useChildAgents(conversationId, draft, inputRef, toast, onChoose, queuedMessageCount = 0) {
  const openPanel = React.useContext(OpenChildPanel);
  const panel = React.useContext(ChildPanelTarget);
  const [snapshot, setSnapshot] = React.useState({});
  const url = `${API_BASE}/api/conversations/${encodeURIComponent(conversationId)}/sub-agents`;
  const agents = conversationId && snapshot.conversationId === conversationId ? snapshot.agents : [];
  const available = agents.filter(live);
  const buttonsRef = React.useRef(null);
  React.useLayoutEffect(() => {
    const node = buttonsRef.current;
    if (!node) return;
    const form = node.closest('form');
    const queue = form.previousElementSibling;
    if (!queue?.matches('.aui-message-queue')) {
      node.style.removeProperty('--queue-offset');
      return;
    }
    function align() {
      const offset = form.getBoundingClientRect().top - queue.getBoundingClientRect().top;
      node.style.setProperty('--queue-offset', `${offset}px`);
    }
    align();
    const observer = new ResizeObserver(align);
    observer.observe(queue);
    return () => observer.disconnect();
  }, [available.length, queuedMessageCount]);
  const target = panel && !panel.viewOnly
    ? panel.recipient || available.find(row => row.agent_id === panel.agentId || (panel.callId && row.parent_call_id === panel.callId))
    : null;
  React.useEffect(() => {
    if (!conversationId) return undefined;
    let current;
    let rows = [];
    const changes = new Map();
    function render() {
      const agents = rows.filter(row => !changes.has(row.task_id));
      for (const [task_id, group] of changes) {
        agents.push(...group.map(row => ({ ...row, task_id })));
      }
      setSnapshot({ conversationId, agents });
    }
    async function refresh() {
      current?.abort();
      const controller = current = new AbortController();
      changes.clear();
      rows = [];
      try {
        const response = await apiFetch(url, { signal: controller.signal });
        if (response.ok) {
          const data = await response.json();
          if (!controller.signal.aborted) { rows = data.agents; render(); }
        }
      } catch { /* Reconcile on next snapshot after reconnect. */ }
    }
    function update({ detail }) {
      if (!detail) return refresh();
      if (detail.conversation_id !== conversationId) return;
      changes.set(detail.task_id, detail.agents);
      render();
    }
    window.addEventListener('haish:child-agents', update);
    refresh();
    return () => { current.abort(); window.removeEventListener('haish:child-agents', update); };
  }, [conversationId, url]);

  function choose(row) {
    openPanel?.({ taskId: row.task_id, agentId: row.agent_id, callId: row.parent_call_id, name: name(row), recipient: row });
    onChoose();
    requestAnimationFrame(() => inputRef.current?.focusAtEnd());
  }
  async function act(action, message = '') {
    if (!target) return false;
    try {
      const response = await apiFetch(`${API_BASE}/api/tasks/${encodeURIComponent(target.task_id)}/sub-agents`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, agent_ids: [target.agent_id], message }),
      });
      if (!response.ok) throw new Error('子智能体已停止或不再接收指令');
      return true;
    } catch (error) {
      toast?.('warn', error.message); return false;
    }
  }
  const name = row => row.title || `#${row.agent_id}`;
  const buttons = available.length > 0 && <div ref={buttonsRef} className="chat-provider-glass child-agents">
    {available.map(row => {
      const selected = target?.agent_id === row.agent_id;
      return <GlassButton key={row.agent_id} type="button" size="sm" material="tinted" pull={false}
        className="chat-add-provider" aria-pressed={selected} aria-label={name(row)}
        onClick={() => choose(row)}>
        <span className="child-agent-label">
          <AgentAvatar avatarId={roleAvatars[row.role] || 'ghost'} size="child" />
          <span>{name(row)}</span>
        </span>
      </GlassButton>;
    })}
  </div>;
  return { buttons, target, targeted: Boolean(target),
    clearRecipient: () => openPanel({ ...panel, recipient: null, viewOnly: true }),
    send: () => act('send', draft.trim()),
    stop: () => act('stop'),
  };
}
