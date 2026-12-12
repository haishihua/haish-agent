import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserConfigEditor } from '../../src/features/settings/components/BrowserConfigEditor.jsx';
import { AppToastStack } from '../../src/features/app/components/AppToast.jsx';
import { setLocale } from '../../src/shared/lib/locale.js';
import { AppTooltipProvider } from '../../src/shared/ui/PortalTooltip.jsx';
import '../../styles.css';
import '../../src/features/settings/settings.css';

const installed = { enabled: true, status: 'ready', dependency_status: 'compatible', managed_dependency_status: 'compatible', initial_import_complete: true, required_version: '0.13.11', managed_browser_version: '1.63.0' };
const cases = {
  first: { ...installed, enabled: false, status: 'disabled', initial_import_complete: false, dependency_status: 'missing', managed_dependency_status: 'missing' },
  prepared: { ...installed, enabled: false, status: 'disabled', initial_import_complete: false },
  unverified: { ...installed, managed_dependency_status: 'unverified' },
  checking: { ...installed, setup_running: true, status: 'checking', step: 'check', message: 'Checking browser dependencies…' },
  repairing: { ...installed, setup_running: true, status: 'repairing', step: 'repair', message: 'Repairing browser dependencies…' },
  stopped: { ...installed, initial_import_complete: false, initial_import_error: true },
  mismatch: { ...installed, dependency_status: 'version_mismatch' },
  checkFailed: { ...installed, error_code: 'managed_browser_check_failed', step: 'check', message: 'Browser dependency check failed. No tools were installed.' },
  checkMissing: { ...installed, managed_dependency_status: 'unverified' },
  checkSlow: { ...installed, replace_available: true },
  checkRequestFailed: { ...installed, replace_available: true },
  checked: { ...installed, replace_available: true, step: 'check', message: 'Browser dependencies verified.' },
  setup: { ...installed, setup_running: true, step: 'verify', message: 'Verifying browser connection…' },
  install: { ...installed, setup_running: true, step: 'dependencies', message: 'Installing browser dependencies…' },
  ready: { ...installed, replace_available: true },
  imported: { ...installed, replace_available: true, last_sync: '2026-10-09T08:00:00Z', cookie_count: 752 },
  empty: { ...installed, replace_available: true, last_sync: '2026-10-09T08:00:00Z', cookie_count: 0 },
  importing: { ...installed, initial_import_complete: false, sync_running: true, status: 'syncing', sync_mode: 'import' },
  replacing: { ...installed, replace_available: false, sync_running: true, status: 'syncing', step: 'manual_sync', sync_mode: 'replace', message: 'Replacing Haish browser Cookies…' },
  replaced: { ...installed, replace_available: true, last_sync: '2026-10-09T08:00:00Z', cookie_count: 752, last_operation: { mode: 'replace', at: '2026-10-09T08:00:00Z', cookie_count: 752 } },
  replaceFailed: { ...installed, replace_available: true, status: 'needs_repair', error_code: 'replace_failed', message: 'Login replacement did not finish.' },
  missing: { ...installed, managed_dependency_status: 'missing' },
  update: { ...installed, managed_dependency_status: 'version_mismatch' },
  retry: { ...installed, error_code: 'managed_browser_install_failed' },
  disabled: { ...installed, enabled: false, status: 'disabled' },
};
const params = new URLSearchParams(location.search);
const key = params.get('state') || 'setup';
if (params.has('lang')) setLocale(params.get('lang'));
let current = { ...cases[key] };
window.__browserFixture = {
  writes: [], toasts: [],
  complete: next => { current = { ...current, ...next }; },
};
window.fetch = async (url, init = {}) => {
  if (!String(url).endsWith('/api/settings/tools/browser')) throw new Error('Unexpected request');
  if (init.method === 'POST') {
    const request = JSON.parse(init.body);
    window.__browserFixture.writes.push(request);
    const action = request.action;
    if (action === 'check') {
      if (key === 'checkRequestFailed') return Response.json({ detail: 'Could not start dependency check.' }, { status: 503 });
      if (key === 'checkMissing' || key === 'checkSlow') {
        current = { ...current, setup_running: true, step: 'check', message: 'Checking browser dependencies…' };
      } else {
        current = { ...current, setup_running: false, managed_dependency_status: 'compatible', error_code: null, step: 'check', message: 'Browser dependencies verified.' };
      }
    }
    if (action === 'enable' || action === 'disable') current = { ...current, enabled: action === 'enable', status: action === 'enable' ? 'standby' : 'disabled' };
    if (action === 'repair') current = { ...current, setup_running: true, step: 'repair', message: 'Repairing browser dependencies…' };
    if (action === 'import_logins') current = { ...current, setup_running: true, step: 'first_sync', message: 'Importing Chrome logins…' };
    if (action === 'cancel') {
      current = { ...current, setup_running: false, sync_running: false, status: 'cancelled', error_code: 'setup_cancelled', message: 'Browser operation cancelled.' };
    }
    if (action === 'install') current = { ...current, setup_running: true, step: 'dependencies', message: 'Preparing browser setup…' };
    if (action === 'keep_existing_logins') current = { ...current, initial_import_complete: true, initial_import_error: false };
    if (action === 'replace_logins') current = { ...current, replace_available: false, sync_running: true, status: 'syncing', step: 'manual_sync', sync_mode: 'replace', message: 'Waiting for a fresh Cookie export…' };
  }
  return new Response(JSON.stringify(current), { headers: { 'Content-Type': 'application/json' } });
};
function BrowserSettingsFixture() {
  const [toasts, setToasts] = React.useState([]);
  function showToast(kind, message) {
    const toast = { id: String(window.__browserFixture.toasts.length + 1), kind, message };
    window.__browserFixture.toasts.push(toast);
    setToasts(items => [...items, toast]);
  }
  return <AppTooltipProvider><div className="settings-theme dark" style={{ padding: 24 }}>
    <BrowserConfigEditor onToast={showToast} />
    <AppToastStack toasts={toasts} onDismiss={id => setToasts(items => items.filter(item => item.id !== id))} />
  </div></AppTooltipProvider>;
}

createRoot(document.getElementById('root')).render(<BrowserSettingsFixture />);
