import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { SETTINGS_SUBTABS } from '../../../src/features/settings/model/settings-navigation.js';
import { createDefaultSettingsRecords } from '../../../src/features/settings/model/settings-records.js';
import { buildToolsSettingsPayload } from '../../../src/features/settings/model/settings-payload.js';
import { appShellSource } from '../../helpers/shell-source.js';
import { browserDependencyAction, browserStatusMeta, browserSetupHeading, browserOperationFeedback, hasBrowserImportSummary, formatBrowserSyncTime, formatBrowserCookieCount } from '../../../src/features/settings/model/browser-settings.js';

const editor = fs.readFileSync(new URL('../../../src/features/settings/components/BrowserConfigEditor.jsx', import.meta.url), 'utf8');
const tools = fs.readFileSync(new URL('../../../src/features/settings/components/ToolsConfigEditor.jsx', import.meta.url), 'utf8');

function stubBrowserAction(overrides) {
  const source = editor.slice(editor.indexOf('const action = async'), editor.indexOf('\n  const mismatch'));
  const feedback = editor.slice(editor.indexOf('const immediateFeedback ='), editor.indexOf('// Server owns installation'));
  const noop = () => {};
  const bindings = {
    API_BASE: '', uiText: key => key, consent: false, replace: false, state: null,
    actionRequest: { current: null }, trackedOperation: { current: null },
    parseResponseMessage: async (_, fallback) => fallback,
    setBusy: noop, setPendingAction: noop, setState: noop, setError: noop,
    setConsent: noop, setReplace: noop, setConfirmReplace: noop, onToast: noop,
    ...overrides,
  };
  return new Function(...Object.keys(bindings), `${feedback}\n${source}\nreturn action;`)(...Object.values(bindings));
}

test('Browser pane is independent of old Tools drafts and save payloads', () => {
  assert.ok(SETTINGS_SUBTABS.tools.some(item => item.id === 'tools-browser'));
  assert.match(tools, /selectedId === 'tools-browser'.*BrowserConfigEditor/);
  assert.deepEqual(Object.keys(buildToolsSettingsPayload(createDefaultSettingsRecords())).sort(), ['mcp', 'skills', 'web_search']);
});

test('opening Browser settings only reads state; consent and version replacement gate installation', () => {
  const effect = editor.slice(editor.indexOf('useEffect(() =>'), editor.indexOf('const action ='));
  assert.ok(effect.includes('/api/settings/tools/browser'));
  assert.ok(!effect.includes("method: 'POST'"));
  assert.match(editor, /confirmed = name === 'replace_logins' \|\| \(needsConsent && consent\)/);
  assert.match(editor, /allow_replace: needsConsent && replace/);
  assert.match(editor, /dependency.consent && \(!consent \|\| \(!state\?\.initial_import_error && mismatch && !replace\)\)/);
  assert.match(editor, /response.status === 404/);
  assert.match(editor, /controller.abort\(\)/);
});

test('Settings explains compatibility and no destructive cleanup semantics', () => {
  assert.match(editor, /<dt>\{uiText\("Runtime"\)\}<\/dt>/);
  assert.match(editor, /Cookies only · site data stays in Chrome/);
});

test('Browser uses shared Settings controls and contextual setup, not raw form controls or MCP action sizing', () => {
  for (const control of ['Button', 'Badge', 'Checkbox', 'Field', 'Item', 'Collapsible']) assert.match(editor, new RegExp(`<${control}\\b`));
  assert.ok(!editor.includes('<input'));
  assert.ok(!editor.includes('mcp-editor-actions'));
  assert.match(editor, /const showConsent = state && !running && dependency.consent/);
  assert.ok(!editor.includes('setupOpen'));
  assert.match(editor, /aria-describedby="browser-sync-consent-description"/);
  assert.match(editor, /setConsent\(false\)/);
});

test('Browser has a window icon distinct from Web Search and concise primary copy', () => {
  const icons = fs.readFileSync(new URL('../../../src/features/settings/components/settings-ui.jsx', import.meta.url), 'utf8');
  const appIcons = fs.readFileSync(new URL('../../../src/shared/ui/AppIcon.jsx', import.meta.url), 'utf8');
  assert.match(icons, /'tools-browser': 'browser'/);
  assert.match(icons, /'tools-web': 'globe'/);
  assert.match(appIcons, /browser: PanelsTopLeft/);
  assert.match(editor, /<PanelsTopLeft size=/);
  const primary = editor.slice(editor.indexOf('return <div'), editor.indexOf('<Collapsible className="browser-settings-details"'));
  assert.ok(!primary.includes('browser-page-description'));
  assert.ok(!primary.includes('Latest applied export'));
  assert.ok(!primary.includes('Setup prepares missing dependencies'));
  assert.match(primary, /Install browser-use and the browser runtime/);
  assert.match(primary, /Stable Chrome must already be installed/);
  assert.match(primary, /Import once, replace manually/);
});

test('setup headings identify the actual stage instead of blaming Chrome authorization', () => {
  assert.equal(browserSetupHeading({ step: 'first_sync', status: 'needs_repair' }), 'Initial import failed');
  assert.equal(browserSetupHeading({ step: 'verify', status: 'needs_repair' }), 'Browser verification failed');
  assert.equal(browserSetupHeading({ step: 'first_sync', setup_running: true }), 'Initial import');
  assert.equal(browserSetupHeading({ status: 'cancelled' }), 'Setup cancelled');
  assert.equal(browserSetupHeading({ step: 'unknown' }), 'Browser needs attention');
  assert.match(editor, /browserSetupHeading\(state\)/);
});

test('maintenance buttons sit on one row and replacement confirms in a second step', () => {
  const maintenance = editor.slice(editor.indexOf('<div className={`browser-action-buttons'), editor.indexOf('</section>'));
  assert.ok(maintenance.includes('<Power size={14}'));
  assert.ok(maintenance.includes('<RefreshCw size={14}'));
  assert.ok(maintenance.includes('Wrench'));
  assert.ok(!maintenance.includes('variant="ghost"'));
  // The resting Replace button only opens the confirmation dialog; one call site dispatches it.
  assert.ok(maintenance.includes('setConfirmReplace(true)'));
  assert.equal((maintenance.match(/action\('replace_logins'\)/g) || []).length, 0);
  assert.equal((editor.match(/action\('replace_logins'\)/g) || []).length, 1);
  const css = fs.readFileSync(new URL('../../../src/features/settings/settings.css', import.meta.url), 'utf8');
  assert.match(css, /\.browser-maintenance-actions \{[^}]*display: flex;[^}]*justify-content: flex-end;[^}]*gap: 8px;/);
  assert.ok(!css.includes('grid-template-columns: minmax(0, 1fr)'));
  assert.match(css, /\.browser-maintenance-actions \[data-slot="button"\] \{[^}]*height: 32px;[^}]*border: 1px solid/);
  // Confirmation is the shared animated dialog, so the row keeps no inline confirm styling.
  assert.ok(!css.includes('.browser-action-confirm'));
  assert.ok(!css.includes('browser-replace-confirm'));
  assert.match(editor, /import \{ AnimateDialog \} from/);
  assert.match(editor, /<AnimateDialog open=\{Boolean\(confirmReplace && canReplace\)\} danger/);
  assert.match(editor, /className="haish-dialog-actions"/);
});

test('Disable explains original-route selection without disabling the entire browser tool', () => {
  assert.match(editor, /import \{ PortalTooltip \} from/);
  assert.match(editor, /<PortalTooltip text=\{uiText\("Use original Chrome connection for new calls"\)\} position="above" multiline>/);
  assert.match(editor, /\{pendingAction === 'disable' \? uiText\("Disabling…"\) : uiText\("Disable"\)\}/);
  const fixture = fs.readFileSync(new URL('../../fixtures/browser-settings.jsx', import.meta.url), 'utf8');
  assert.match(fixture, /<AppTooltipProvider>/);
});

test('healthy runtime does not repeat the Enabled badge with another Ready status', () => {
  const details = editor.slice(editor.indexOf('<Collapsible className="browser-settings-details"'));
  assert.ok(!details.includes('Enabled'));
  assert.ok(!details.includes('Ready'));
  assert.match(details, /<dt>\{uiText\("Runtime"\)\}<\/dt>/);
  assert.match(editor, /const dependency = browserDependencyAction\(state\)/);
  assert.match(editor, /runtimeIssue && !running/);
  assert.match(editor, /\{running && <div className="browser-setup-status"/);
  assert.match(details, /browser-diagnostic">\{uiText\(state.message\)\}/);
  assert.ok(!editor.includes('opening a browser or changing logins'));
});

test('Browser action feedback is wired to the existing app toast, not panel notices', () => {
  const shell = appShellSource();
  const settings = fs.readFileSync(new URL('../../../src/features/settings/components/SettingsPage.jsx', import.meta.url), 'utf8');
  assert.match(shell.slice(shell.indexOf('<SettingsPage'), shell.indexOf('</React.Suspense>', shell.indexOf('<SettingsPage'))), /onToast=\{showToast\}/);
  assert.match(settings.slice(settings.indexOf('<ToolsConfigEditor'), settings.indexOf("if (section === 'agent')", settings.indexOf('<ToolsConfigEditor'))), /onToast=\{onToast\}/);
  assert.match(tools, /<BrowserConfigEditor onToast=\{onToast\}/);
  assert.ok(!editor.includes('setNotice'));
  assert.ok(!editor.includes('browser-action-notice'));
  // Persistent status/read failures remain visible without polling toasts.
  const effect = editor.slice(editor.indexOf('useEffect(() =>'), editor.indexOf('const action ='));
  assert.ok(!effect.includes('onToast'));
  assert.ok(effect.includes('setError('));
  assert.match(editor, /trackedOperation.current = null;\s*const feedback = browserOperationFeedback/);
});

test('immediate feedback follows the confirmed write and failures release the busy state', async () => {
  for (const [name, ok, text] of [
    ['keep_existing_logins', true, 'Existing logins kept. Import will not resume.'],
    ['enable', true, 'Haish Browser enabled.'],
    ['disable', true, 'Disabled. Future browser calls use your original Chrome connection.'],
    ['repair', false, 'Browser configuration failed.'],
  ]) {
    const events = [];
    const action = stubBrowserAction({
      apiFetch: async () => ({ ok, json: async () => ({ enabled: name !== 'disable' }) }),
      setBusy: value => events.push(['busy', value]), setPendingAction: value => events.push(['pending', value]),
      setState: value => events.push(['state', value]), onToast: (kind, message) => events.push(['toast', kind, message]),
    });
    await action(name);
    assert.deepEqual(events.find(event => event[0] === 'toast'), ['toast', ok ? 'success' : 'error', text]);
    assert.equal(events.some(event => event[0] === 'state'), ok);
    assert.deepEqual(events.slice(-2), [['busy', false], ['pending', '']]);
  }
});

test('completion feedback distinguishes operation results from earlier failures and sync records', () => {
  const installed = { dependency_status: 'compatible', managed_dependency_status: 'compatible', step: 'check' };
  assert.equal(browserOperationFeedback('check', {}, { ...installed, setup_running: true }), null);
  assert.deepEqual(browserOperationFeedback('check', {}, installed), ['success', 'Browser dependencies verified.']);
  assert.deepEqual(browserOperationFeedback('check', {}, { ...installed, managed_dependency_status: 'missing' }), ['warn', 'Browser dependencies need repair.']);
  assert.deepEqual(browserOperationFeedback('check', {}, { ...installed, error_code: 'setup_cancelled' }), ['info', 'Browser operation cancelled.']);
  const priorFailure = { ...installed, step: 'manual_sync', error_code: 'replace_failed' };
  assert.deepEqual(browserOperationFeedback('check', priorFailure, priorFailure), ['warn', 'Browser still needs attention. See Details.']);
  const priorCancellation = { ...priorFailure, status: 'cancelled', error_code: 'setup_cancelled' };
  assert.deepEqual(browserOperationFeedback('check', priorCancellation, priorCancellation), ['warn', 'Browser still needs attention. See Details.']);
  assert.equal(browserOperationFeedback('check', { step: '', error_code: null }, { step: '', error_code: null }), null);
  assert.deepEqual(browserOperationFeedback('replace_logins', {}, priorFailure, true), ['error', 'Login replacement failed']);
  const previous = { last_operation: { mode: 'replace', at: 'before' } };
  assert.equal(browserOperationFeedback('replace_logins', previous, previous), null);
  assert.deepEqual(browserOperationFeedback('replace_logins', previous, previous, true), ['info', 'Browser operation cancelled.']);
  assert.deepEqual(browserOperationFeedback('replace_logins', previous, { last_operation: { mode: 'replace', at: 'after' } }, true), ['success', 'Browser logins replaced. Refresh any open pages.']);
});

test('initial import shows progress and cancellation without repeat sync', () => {
  assert.deepEqual(browserStatusMeta({ status: 'syncing', sync_running: true }), { label: 'Importing', tone: 'muted', loading: true });
  assert.equal(browserSetupHeading({ step: 'manual_sync', status: 'syncing', sync_running: true }), 'Initial import');
  assert.equal(browserSetupHeading({ step: 'manual_sync', status: 'needs_repair' }), 'Initial import failed');
  assert.match(editor, /const running = state\?\.setup_running \|\| syncing/);
  assert.match(editor, /Cancel import/);
  assert.ok(!editor.includes("action('sync')"));
  assert.match(editor, /Manual · Replace logins re-copies Chrome Cookies/);
  assert.equal(browserSetupHeading({ initial_import_error: true }), 'Import stopped');
});

test('runtime states have readable labels without treating unknown or failed setup as ready', () => {
  assert.equal(browserStatusMeta(null).loading, true);
  assert.equal(browserStatusMeta({ status: 'ready' }).label, 'Enabled');
  assert.equal(browserStatusMeta({ status: 'standby' }).label, 'Enabled');
  assert.ok(!browserStatusMeta({ status: 'standby' }).loading);
  assert.equal(browserStatusMeta({ status: 'needs_repair' }).tone, 'warning');
  assert.equal(browserStatusMeta({ setup_running: true, step: 'waiting_allow' }).label, 'Waiting for Chrome');
  assert.equal(browserStatusMeta({ status: 'new_unknown_state' }).label, 'Unavailable');
  assert.equal(formatBrowserSyncTime(null), '—');
  assert.equal(formatBrowserSyncTime('not-a-date'), 'Unavailable');
  assert.ok(!formatBrowserSyncTime('2026-10-04T10:00:00Z').includes('T10:00:00Z'));
});

test('dependency actions reflect installation, not the browser toggle', () => {
  const installed = { dependency_status: 'compatible', managed_dependency_status: 'compatible', initial_import_complete: true };
  for (const enabled of [true, false]) {
    for (const patch of [{ managed_dependency_status: 'missing' }, { dependency_status: 'missing' }]) {
      assert.equal(browserDependencyAction({ ...installed, enabled, ...patch }).label, 'Repair dependencies');
      assert.equal(browserDependencyAction({ ...installed, enabled, ...patch }).action, 'repair');
    }
    assert.equal(browserDependencyAction({ ...installed, enabled, managed_dependency_status: 'version_mismatch' }).label, 'Update dependencies');
    assert.equal(browserDependencyAction({ ...installed, enabled, dependency_status: 'version_mismatch' }).label, 'Update dependencies');
    assert.equal(browserDependencyAction({ ...installed, enabled, error_code: 'managed_browser_install_failed' }).label, 'Retry repair');
  }
  assert.deepEqual(browserDependencyAction({ ...installed, enabled: false }), { label: 'Enable', action: 'enable' });
  assert.equal(browserDependencyAction({ ...installed, initial_import_complete: false }).label, 'Import Chrome logins');
  assert.equal(browserDependencyAction({ ...installed, initial_import_error: true }).action, 'keep_existing_logins');
  assert.equal(browserStatusMeta({ ...installed, status: 'ready', enabled: true, managed_dependency_status: 'missing' }).label, 'Not installed');
  assert.equal(browserStatusMeta({ ...installed, setup_running: true, step: 'dependencies' }).label, 'Installing');
  assert.match(editor, /action\(dependency.action\)/);
  assert.ok(!editor.includes('Repair and verify'));
});

test('existing runtime without a completion record uses Check browser, not a missing-install claim', () => {
  const state = { dependency_status: 'compatible', managed_dependency_status: 'unverified', initial_import_complete: true, status: 'standby', enabled: true };
  assert.deepEqual(browserDependencyAction(state), {
    label: 'Check browser', action: 'check', issue: 'Verify existing browser dependencies.',
  });
  assert.deepEqual(browserStatusMeta(state), { label: 'Needs check', tone: 'warning' });
  assert.equal(browserDependencyAction({ ...state, enabled: false }).action, 'check');
  assert.equal(browserDependencyAction({ ...state, initial_import_complete: false }).action, 'check');
  assert.equal(browserDependencyAction({ ...state, managed_dependency_status: 'missing' }).label, 'Repair dependencies');
  assert.equal(browserDependencyAction({ ...state, dependency_status: 'missing' }).label, 'Repair dependencies');
  assert.ok(!editor.includes('local storage, IndexedDB, Cache Storage'));
});

test('status icons and labels have explicit centered geometry scoped to Browser', () => {
  const css = fs.readFileSync(new URL('../../../src/features/settings/settings.css', import.meta.url), 'utf8');
  assert.match(editor, /<span className="browser-status-label">\{uiText\(status.label\)\}<\/span>/);
  assert.match(css, /\.browser-status \{[^}]*align-items: center;[^}]*line-height: 16px/);
  assert.match(css, /\.browser-status > svg \{[^}]*width: 12px; height: 12px;[^}]*margin: 0/);
  assert.match(css, /\.browser-setup-status strong \{[^}]*display: block;[^}]*line-height: 20px/);
});

test('import summary is hidden until dependencies and successful import statistics are available', () => {
  const complete = { initial_import_complete: true, dependency_status: 'compatible', managed_dependency_status: 'compatible', last_sync: '2026-10-04T10:00:00Z', cookie_count: 752 };
  assert.equal(hasBrowserImportSummary(complete), true);
  assert.equal(hasBrowserImportSummary({ ...complete, cookie_count: 0 }), true);
  for (const status of ['disabled', 'standby']) assert.equal(hasBrowserImportSummary({ ...complete, status }), true);
  assert.equal(hasBrowserImportSummary(null), false);
  for (const patch of [
    { initial_import_complete: false }, { initial_import_error: true },
    { setup_running: true }, { sync_running: true }, { status: 'syncing' },
    { dependency_status: 'missing' }, { managed_dependency_status: 'version_mismatch' },
    { last_sync: null }, { last_sync: 'invalid' }, { cookie_count: undefined },
    { cookie_count: -1 }, { cookie_count: '752' }, { cookie_count: 1.5 },
  ]) assert.equal(hasBrowserImportSummary({ ...complete, ...patch }), false, JSON.stringify(patch));
  assert.match(editor, /hasBrowserImportSummary\(state\) && <><div><dt>\{uiText\("Last sync"\)\}<\/dt>/);
});

test('Check lives only in the maintenance actions; selection never re-enters setup consent', () => {
  const detailsStart = editor.indexOf('<Collapsible className="browser-settings-details"');
  const primary = editor.slice(editor.indexOf('return <div'), detailsStart);
  const details = editor.slice(detailsStart);
  assert.equal((primary.match(/action\('check'\)/g) || []).length, 1);
  assert.ok(!details.includes("action('check')"));
  assert.ok(!details.includes('browser-details-actions'));
  const lastSync = '<dt>{uiText("Last sync")}</dt>';
  assert.ok(!primary.includes(lastSync));
  assert.ok(details.includes(lastSync));
  assert.ok(!editor.includes('Verify and enable'));
  assert.deepEqual(browserDependencyAction({ enabled: true, initial_import_complete: true, dependency_status: 'compatible', managed_dependency_status: 'compatible' }), { label: '', action: null });
});

test('first setup labels and maintenance status do not conflate installation, selection and checking', () => {
  const first = { enabled: false, status: 'disabled', initial_import_complete: false, dependency_status: 'missing', managed_dependency_status: 'missing' };
  assert.deepEqual(browserDependencyAction(first), { label: 'Install browser', action: 'repair', consent: true });
  assert.equal(browserStatusMeta(first).label, 'Not installed');
  assert.equal(browserStatusMeta({ ...first, managed_dependency_status: 'unverified', dependency_status: 'compatible' }).label, 'Needs check');
  assert.equal(browserStatusMeta({ ...first, dependency_status: 'compatible', managed_dependency_status: 'compatible' }).label, 'Not set up');
  for (const [step, label, heading] of [['check', 'Checking', 'Dependency check'], ['repair', 'Repairing', 'Dependency repair']]) {
    assert.equal(browserStatusMeta({ setup_running: true, step }).label, label);
    assert.equal(browserSetupHeading({ setup_running: true, step }), heading);
    assert.equal(browserSetupHeading({ step }), heading);
    assert.equal(browserSetupHeading({ step, error_code: 'setup_failed' }), `${heading} failed`);
  }
});

test('Check, Enable and Disable do not inherit checked installation consent', async () => {
  for (const name of ['check', 'enable', 'disable', 'repair', 'import_logins']) {
    let payload;
    const action = stubBrowserAction({
      consent: true, replace: true,
      apiFetch: async (_, options) => { payload = JSON.parse(options.body); return { ok: true, json: async () => ({}) }; },
    });
    await action(name);
    const needsConsent = ['import_logins', 'repair'].includes(name);
    assert.deepEqual(payload, { action: name, confirmed: needsConsent, allow_replace: needsConsent });
  }
});

test('Browser only has Enable/Disable selection; removed controls have no state or UI mappings', () => {
  const model = fs.readFileSync(new URL('../../../src/features/settings/model/browser-settings.js', import.meta.url), 'utf8');
  for (const removed of ['state.paused', 'state?.paused', "action('pause')", "action('resume')", '<Pause', '<Play', 'Resume automation', 'Pause automation']) {
    assert.ok(!editor.includes(removed));
    assert.ok(!model.includes(removed));
  }
  for (const removed of ['mode_switch_running', 'control_mode', 'auto_yielded', 'foreground_unknown', 'active_browser_calls', 'AlertDialog', 'Manual login']) assert.ok(!editor.includes(removed));
});

test('manual replacement confirms after the click instead of requiring a pre-checkbox', async () => {
  assert.ok(!editor.includes('browser-login-replace-consent'));
  assert.ok(!editor.includes('Replace all Haish Browser logins'));
  assert.match(editor, /const \[confirmReplace, setConfirmReplace\] = useState\(false\)/);
  assert.match(editor, /open=\{Boolean\(confirmReplace && canReplace\)\}/);
  assert.match(editor, /title=\{uiText\("Replace Haish Browser logins"\)\}/);
  assert.match(editor, /Copy the current personal Chrome Cookies over the Haish Browser profile\./);
  assert.match(editor, /onClick=\{\(\) => setConfirmReplace\(true\)\}/);
  assert.match(editor, /onClick=\{\(\) => setConfirmReplace\(false\)\}/);
  assert.equal((editor.match(/action\('replace_logins'\)/g) || []).length, 1);
  assert.equal(browserStatusMeta({ sync_running: true, sync_mode: 'replace' }).label, 'Replacing');
  assert.equal(browserSetupHeading({ sync_running: true, sync_mode: 'replace' }), 'Replacing logins');
  assert.equal(browserSetupHeading({ status: 'needs_repair', error_code: 'replace_failed' }), 'Login replacement failed');
  let payload;
  const action = stubBrowserAction({
    apiFetch: async (_, options) => { payload = JSON.parse(options.body); return { ok: true, json: async () => ({}) }; },
  });
  await action('replace_logins');
  // The click that opens the confirmation sends nothing; the confirmed click always reports confirmed.
  assert.deepEqual(payload, { action: 'replace_logins', confirmed: true, allow_replace: false });
});

test('unknown sync statistics are not displayed as an empty persisted browser', () => {
  assert.equal(formatBrowserCookieCount(null), '—');
  for (const status of ['standby', 'starting', 'needs_repair', 'disabled']) {
    assert.equal(formatBrowserCookieCount({ enabled: true, status, last_sync: null, cookie_count: 0 }), '—');
  }
  const synced = { last_sync: '2026-10-04T10:00:00Z', cookie_count: 752 };
  assert.equal(formatBrowserCookieCount(synced), (752).toLocaleString());
  assert.equal(formatBrowserCookieCount({ ...synced, cookie_count: 0 }), '0');
  // An observed last sync remains visible after a browser exits or is disabled.
  assert.equal(formatBrowserCookieCount({ ...synced, status: 'standby' }), (752).toLocaleString());
  for (const cookie_count of [undefined, null, -1, NaN, Infinity, '752', 1.5]) {
    assert.equal(formatBrowserCookieCount({ ...synced, cookie_count }), '—');
  }
  assert.equal(formatBrowserCookieCount({ ...synced, last_sync: 'bad-date' }), '—');
  assert.match(editor, /formatBrowserCookieCount\(state\)/);
  assert.ok(!editor.includes('Number(state.cookie_count || 0)'));
  assert.match(editor, /<dt>\{uiText\("Cookies"\)\}<\/dt>/);
});
