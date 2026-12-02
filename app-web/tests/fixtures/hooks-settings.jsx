import React from 'react';
import { createRoot } from 'react-dom/client';
import { HooksConfigEditor } from '../../src/features/settings/components/HooksConfigEditor.jsx';
import { AppTooltipProvider } from '../../src/shared/ui/PortalTooltip.jsx';
import '../../styles.css';
import '../../src/features/settings/settings.css';

const params = new URLSearchParams(location.search);
let current = { workspace: '/offline/example-project', config_path: '/offline/example-project/.haish/hooks.json', hooks: params.has('empty') ? [] : [{ id: 'session-report', event: 'run.completed', argv: ['python', 'scripts/report.py'], timeout_seconds: 60, enabled: true, tool_pattern: '*' }] };
window.__hooksFixture = { writes: [], requests: [], toasts: [], failSave: false };
window.fetch = async (url, init = {}) => {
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
createRoot(document.getElementById('root')).render(<AppTooltipProvider><div data-settings-portal className="settings-theme dark" style={{ padding: 24, position: 'relative', minHeight: '100vh', '--editor-width': 'min(520px, 100vw)' }}><HooksConfigEditor conversationId="offline" onToast={(...args) => window.__hooksFixture.toasts.push(args)} /></div></AppTooltipProvider>);
