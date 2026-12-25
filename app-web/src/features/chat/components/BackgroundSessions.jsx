import React from 'react';
import { ChevronRight, SquareTerminal } from 'lucide-react';
import { API_BASE } from '../../../shared/api/base.js';
import { apiFetch } from '../../../shared/api/client.js';
import { startPolling } from '../../../shared/lib/polling.js';
import { useLocale } from '../../../shared/lib/locale.js';
import { ToolPanel } from '../../../shared/ui/agent-elements/ToolCall.jsx';
import { TerminalDetail } from '../../../shared/ui/agent-elements/ToolDetails.jsx';

function elapsed(start) {
  const seconds = Math.max(0, Math.floor(Date.now() / 1000 - start));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

export function BackgroundSessions({ taskId, children }) {
  const { locale } = useLocale();
  const zh = locale.startsWith('zh');
  const id = React.useId();
  const [rows, setRows] = React.useState([]);
  const [open, setOpen] = React.useState(false);
  const [selected, select] = React.useState('');
  const target = open ? selected : '';
  React.useEffect(() => {
    if (!taskId) return undefined;
    const controller = new AbortController();
    const { signal } = controller;
    const url = `${API_BASE}/api/tasks/${encodeURIComponent(taskId)}/terminal-sessions`;
    const stop = startPolling(async () => {
      const response = await apiFetch(target ? `${url}?selected=${encodeURIComponent(target)}` : url, { signal });
      if (!response.ok) throw new Error('Terminal sessions unavailable');
      const { sessions } = await response.json();
      if (signal.aborted) return;
      setRows(sessions);
      if (!sessions.length) setOpen(false);
      if (!sessions.some(row => row.session_id === selected)) select('');
    }, { interval: 2000 });
    return () => { controller.abort(); stop(); };
  }, [taskId, target, selected]);
  if (!taskId || !rows.length) return children;
  const waiting = rows.some(row => row.waiting);
  const count = zh ? `${rows.length} 个终端` : `${rows.length} terminal${rows.length === 1 ? '' : 's'}`;
  return <div className="bg-terminals">
    <div className="bg-terminal-bar">{children}
      <button type="button" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>
        <SquareTerminal size={14} />{waiting ? (zh ? '等待终端 · ' : 'Waiting · ') : ''}{count}
        <ChevronRight size={14} />
      </button>
    </div>
    <ToolPanel open={open} id={id}>
      <div className="bg-terminal-list">
        <header>{zh ? '后台终端' : 'BACKGROUND TERMINALS'}<span>{zh ? `${rows.length} 个运行中` : `${rows.length} active`}</span></header>
        {rows.map(row => {
          const expanded = selected === row.session_id;
          return <div key={row.session_id}>
            <button type="button" aria-expanded={expanded} onClick={() => select(expanded ? '' : row.session_id)}>
              <SquareTerminal size={16} /><span>{row.command}</span>
              <time>{elapsed(row.started_at)}</time><ChevronRight size={14} />
            </button>
            <ToolPanel open={expanded}>
              <TerminalDetail view={{ command: row.command, stdout: row.output, running: true }} />
            </ToolPanel>
          </div>;
        })}
      </div>
    </ToolPanel>
  </div>;
}
