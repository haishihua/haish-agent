import React from 'react';
import { GlassButton } from '../../../shared/ui/liquid-glass/glass-button';
import { useLocale } from '../../../shared/lib/locale.js';
import './chat-provider-glass.css';
import { apiFetch } from '../../../shared/api/client.js';
import { API_BASE } from '../../../shared/api/base.js';
import { LoadingState } from '../../../shared/ui/agent-elements/LoadingState.jsx';
import { AgentRunDetail, MainAgentIdContext } from './ChatTimelineNodes.jsx';
import { ChildPanelTarget, OpenChildPanel } from './nodes/shared.js';
import './child-panel.css';

function findChild(messages, target) {
  for (const row of messages) {
    if (row.role !== 'agent') continue;
    for (const entry of row.traceTimeline || []) {
      const match = tool => (target.callId && tool.callId === target.callId)
        || (target.agentId && tool.toolResponse?.data?.agent_id === target.agentId);
      const item = entry.tools ? entry.tools.find(match) : match(entry) && entry;
      if (item) return { item, row };
    }
  }
  return {};
}

function PanelDivider() {
  function resize(handle, width) {
    const workspace = handle.closest('.chat-workspace');
    const total = workspace.clientWidth;
    const limit = total > 860 ? total - 400 : total;
    const size = Math.min(limit, Math.max(300, width));
    workspace.style.setProperty('--child-width', `${size / total * 100}%`);
  }
  return <div className="child-panel-divider" role="separator" aria-orientation="vertical" tabIndex={0}
    onPointerDown={event => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={event => {
      const handle = event.currentTarget;
      if (handle.hasPointerCapture(event.pointerId)) resize(handle, handle.parentElement.getBoundingClientRect().right - event.clientX);
    }}
    onKeyDown={event => {
      if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      resize(event.currentTarget, event.currentTarget.parentElement.offsetWidth + (event.key === 'ArrowLeft' ? 24 : -24));
    }}
    onDoubleClick={event => event.currentTarget.closest('.chat-workspace').style.removeProperty('--child-width')} />;
}

function ChildPanel({ target, messages, onClose }) {
  const { t } = useLocale();
  const { item, row } = findChild(messages, target);
  const scroll = React.useRef(null);
  const following = React.useRef(true);
  const [fallbackItem, setFallbackItem] = React.useState(null);
  const [fallbackRow, setFallbackRow] = React.useState(null);
  React.useEffect(() => {
    let cancelled = false;
    if (item || !target.taskId) return undefined;
    const query = `agent_id=${encodeURIComponent(target.agentId || '')}`;
    (async () => {
      try {
        const response = await apiFetch(`${API_BASE}/api/tasks/${encodeURIComponent(target.taskId)}/sub-agent-events?${query}`);
        if (!response.ok) return;
        const result = await response.json();
        const events = (result.events || []).map(event => ({ ...event, ...event.payload, type: event.type }));
        const found = { type: 'sub_agent', callId: target.callId, toolResponse: { data: { agent_id: target.agentId }, events } };
        if (!cancelled && events.length) { setFallbackItem(found); setFallbackRow({ agentId: '' }); }
      } catch { /* Keep the panel usable while historical runtime data loads. */ }
    })();
    return () => { cancelled = true; };
  }, [item, target.taskId, target.agentId]);
  const detailItem = item || fallbackItem;
  const detailRow = row || fallbackRow;

  React.useLayoutEffect(() => {
    const el = scroll.current;
    const observer = new ResizeObserver(() => {
      if (following.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, []);
  return <aside className="child-panel" aria-label={target.name}>
    <PanelDivider />
    <header><strong>{target.name}</strong>
      <GlassButton type="button" pull={false} className="child-glass-close size-9! px-0! after:absolute after:-inset-1 [&_svg]:size-5!"
        aria-label={t('Close')} onClick={onClose}>
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round"><path d="M18 6 6 18M6 6l12 12" /></svg>
      </GlassButton>
    </header>
    <div className="child-panel-scroll" ref={scroll} onScroll={({ currentTarget: el }) => {
      following.current = el.scrollHeight - el.clientHeight - el.scrollTop < 36;
    }}>
      <div>{detailItem ? <MainAgentIdContext.Provider value={detailRow?.agentId || ''}>
        <AgentRunDetail item={detailItem} conversationId={target.conversationId} taskId={target.taskId || detailRow?.taskId} />
      </MainAgentIdContext.Provider> : <LoadingState label={t('Loading…')} />}</div>
    </div>
  </aside>;
}

export function ChildPanelHost({ conversationId, messages, children }) {
  const [target, setTarget] = React.useState(null);
  React.useEffect(() => setTarget(null), [conversationId]);
  const open = React.useCallback(next => setTarget({ ...next, conversationId }), [conversationId]);
  const visible = Boolean(target && target.conversationId === conversationId);
  return <OpenChildPanel.Provider value={open}>
    <ChildPanelTarget.Provider value={visible ? target : null}>{children}</ChildPanelTarget.Provider>
    {visible && <ChildPanel key={target.callId || target.agentId}
      messages={messages} target={target} onClose={() => setTarget(null)} />}
  </OpenChildPanel.Provider>;
}
