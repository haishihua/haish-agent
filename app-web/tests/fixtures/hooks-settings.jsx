import React from 'react';
import { createRoot } from 'react-dom/client';
import { HooksConfigEditor } from '../../src/features/settings/components/HooksConfigEditor.jsx';
import { AppTooltipProvider } from '../../src/shared/ui/PortalTooltip.jsx';
import { ChatMessageRow } from '../../src/features/chat/components/ChatMessageRow.jsx';
import { useChatHookRuns } from '../../src/features/hooks/useHookRuns.js';
import { setLocale } from '../../src/shared/lib/locale.js';
import '../../styles.css';
import '../../src/features/settings/settings.css';
import '../../src/features/settings/components/settings-glass.css';
import '../../src/features/settings/components/skill-tabs.css';

const params = new URLSearchParams(location.search);
let current = { workspace: '/offline/example-project', config_path: '/offline/example-project/.haish/hooks.json', hooks: params.has('empty') ? [] : [{ id: 'session-report', event: 'run.completed', argv: ['python', 'scripts/report.py'], timeout_seconds: 60, enabled: true, tool_pattern: '*' }] };
if (params.has('activity')) {
  current.projects = [{ id: current.workspace, label: 'Demo' }];
  current.hooks.push({ id: 'file-check', event: 'tool.before', agent_ids: ['custom.reviewer'], workspace: current.workspace,
    argv: ['example'], timeout_seconds: 5, enabled: true, tool_pattern: 'write*' });
}
if (params.has('locale')) setLocale(params.get('locale'));
const now = Date.now();
const sample = { event_id: 'one', hook_id: 'session-report', event_type: 'run.completed', task_id: 'first',
  conversation_id: 'offline', conversation_title: 'Review', agent_id: 'custom.reviewer',
  started_at: new Date(now - 180000).toISOString(), status: 'completed', duration_ms: 1260 };
const runs = [sample, { ...sample, event_id: 'two', hook_id: 'file-check', event_type: 'tool.before',
  tool_name: 'write_file', status: 'error', returncode: 2, duration_ms: 72 },
  { ...sample, event_id: 'three', task_id: 'previous', conversation_id: 'previous', conversation_title: 'Release',
    started_at: new Date(now - 3600000).toISOString(), status: 'timeout', duration_ms: 60000 }];
if (params.has('repeated')) {
  const start = new Date(2026, 11, 12, 19, 47, 40).getTime();
  const repeated = Array.from({ length: 8 }, (_, index) => ({ ...sample, event_id: `repeat-${index}`,
    task_id: `task-${index}`, conversation_title: '产品设计与开发需求确认',
    started_at: new Date(start - index * 600000).toISOString(), duration_ms: 46600 + index * 100,
  }));
  runs.splice(0, 1, ...repeated);
  runs.at(-1).started_at = new Date(start - 86400000).toISOString();
}
const rows = ['first', 'second'].map(taskId => ({ role: 'agent', id: taskId, taskId, agentName: 'Code Reviewer',
  conversationId: 'offline', status: 'done', text: 'OK', createdAt: now - 15000, completedAt: now,
  traceTimeline: [{ id: `trace-${taskId}`, kind: 'text', text: 'Review' }] }));
function ChatFixture() {
  const runsForRow = useChatHookRuns('offline', rows, false);
  return <main className="chat-message-list" style={{ width: 'min(720px, 100%)', padding: 20 }}>
    {rows.map(row => <ChatMessageRow key={row.id} message={row} hookRuns={runsForRow(row)} />)}
  </main>;
}
const fixture = window.__hooksFixture = { writes: [], requests: [], toasts: [], failSave: false, reads: 0,
  failHistory: params.has('historyError'), runs, setLocale };
window.fetch = async (url, init = {}) => {
  const { pathname, searchParams } = new URL(url, location.href);
  if (pathname === '/api/hooks/runs') {
    fixture.reads++;
    if (fixture.failHistory) return new Response('{}', { status: 500 });
    let result = [];
    if (params.has('activity')) {
      if (searchParams.has('conversation_id')) result = runs.filter(run => run.conversation_id === searchParams.get('conversation_id'));
      else if (searchParams.has('hook_id')) result = runs.filter(run => run.hook_id === searchParams.get('hook_id'));
      else result = runs.filter((run, i) => runs.findIndex(item => item.hook_id === run.hook_id) === i);
    }
    if (params.has('late')) result = fixture.reads < 2 ? [] : [{ ...sample, status: fixture.reads === 2 ? 'running' : 'completed' }];
    return Response.json({ runs: result });
  }
  if (String(url).endsWith('/api/settings/agents')) return new Response(JSON.stringify({ presets: [{ agent_id: 'preset.general', display_name: 'Task Assistant' }], custom: [{ agent_id: 'custom.reviewer', display_name: 'Code Reviewer' }] }), { headers: { 'Content-Type': 'application/json' } });
  if (!String(url).includes('/api/settings/tools/hooks?conversation_id=offline')) throw new Error('Unexpected request');
  window.__hooksFixture.requests.push({ url: String(url), method: init.method || 'GET' });
  if (params.has('error')) return new Response(JSON.stringify({ detail: 'Offline read failure' }), { status: 500 });
  if (init.method === 'PUT') {
    if (window.__hooksFixture.failSave) return new Response(JSON.stringify({ detail: 'Offline save failure' }), { status: 500 });
    const payload = JSON.parse(init.body);
    window.__hooksFixture.writes.push(payload);
    current = { ...current, ...payload };
  }
  return new Response(JSON.stringify(current), { headers: { 'Content-Type': 'application/json' } });
};
createRoot(document.getElementById('root')).render(<AppTooltipProvider>{params.has('chat') ? <ChatFixture /> : <div data-settings-portal className="settings-modern settings-theme dark" style={{ position: 'relative', minHeight: '100vh', '--editor-width': 'min(520px, 100vw)' }}><HooksConfigEditor conversationId="offline" onToast={(...args) => window.__hooksFixture.toasts.push(args)} /></div>}</AppTooltipProvider>);
