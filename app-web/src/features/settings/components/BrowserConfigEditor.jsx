import { translate as uiText, useLocale as useUiLocale } from '../../../shared/lib/locale.js';
import React, { useEffect, useRef, useState } from 'react';
import { API_BASE } from '../../../shared/api/base.js';
import { apiFetch, parseResponseMessage } from '../../../shared/api/client.js';
import { ErrorState } from '../../../shared/ui/agent-elements/ErrorState.jsx';
import { PortalTooltip } from '../../../shared/ui/PortalTooltip.jsx';
import { AnimateDialog } from '../../../shared/ui/AnimateDialog.jsx';
import { ArrowRight, Check, ChevronRight, PanelsTopLeft, Info, LoaderCircle, Monitor, Power, RefreshCw, ShieldCheck, Wrench } from 'lucide-react';
import { Button as PlainButton } from '../../../shared/ui/settings-elements/ui/button.tsx';
import { SettingsGlassButton as Button } from './SettingsGlass.jsx';
import { Badge } from '../../../shared/ui/settings-elements/ui/badge.tsx';
import { Checkbox } from '../../../shared/ui/settings-elements/ui/checkbox.tsx';
import { Field, FieldContent, FieldLabel, FieldDescription } from '../../../shared/ui/settings-elements/ui/field.tsx';
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '../../../shared/ui/settings-elements/ui/item.tsx';
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from '../../../shared/ui/settings-elements/ui/collapsible.tsx';
import { browserDependencyAction, browserStatusMeta, browserSetupHeading, browserOperationFeedback, hasBrowserImportSummary, formatBrowserSyncTime, formatBrowserCookieCount } from '../model/browser-settings.js';

const immediateFeedback = {
  enable: 'Haish Browser enabled.',
  disable: 'Disabled. Future browser calls use your original Chrome connection.',
  keep_existing_logins: 'Existing logins kept. Import will not resume.',
};

// Server owns installation and routing. Merely opening this pane is read-only.
export function BrowserConfigEditor({ onToast }) {
  useUiLocale();
  const [state, setState] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [consent, setConsent] = useState(false);
  const [replace, setReplace] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const replaceTriggerRef = useRef(null);
  const actionRequest = useRef(null);
  const trackedOperation = useRef(null);
  const [pendingAction, setPendingAction] = useState('');
  useEffect(() => {
    let stopped = false;
    let timer;
    const controller = new AbortController();
    const refresh = async () => {
      const actionAtStart = actionRequest.current;
      try {
        if (actionAtStart?.inFlight) return;
        const response = await apiFetch(`${API_BASE}/api/settings/tools/browser`, { signal: controller.signal });
        if (!response.ok) throw new Error(await parseResponseMessage(response, response.status === 404 ? uiText("This runtime does not support Browser settings yet. Your existing browser path is unchanged.") : uiText("Could not read Browser settings.")));
        const next = await response.json();
        if (!stopped && actionRequest.current === actionAtStart) { setState(next); setError(''); }
      } catch (failure) {
        if (!stopped && actionRequest.current === actionAtStart) setError(failure.message || 'Could not read Browser settings.');
      } finally {
        // 这里是轮询而不是退避重试：安装/导入由服务端自己在推进，成败都得接着读，直到卸载。
        if (!stopped) timer = setTimeout(refresh, 2000);
      }
    };
    refresh();
    return () => { stopped = true; controller.abort(); clearTimeout(timer); };
  }, []);
  const action = async (name) => {
    if (actionRequest.current?.inFlight) return;
    const request = { inFlight: true };
    actionRequest.current = request;
    setBusy(true); setPendingAction(name);
    try {
      const needsConsent = ['repair', 'import_logins', 'keep_existing_logins'].includes(name);
      // Replacement is confirmed in the UI right before dispatch, so it carries its own confirmation.
      const confirmed = name === 'replace_logins' || (needsConsent && consent);
      const response = await apiFetch(`${API_BASE}/api/settings/tools/browser`, {
        method: 'POST', body: JSON.stringify({ action: name, confirmed, allow_replace: needsConsent && replace }),
      });
      if (!response.ok) throw new Error(await parseResponseMessage(response, uiText("Browser configuration failed.")));
      const next = await response.json();
      const message = immediateFeedback[name];
      if (name === 'cancel') {
        trackedOperation.current = { ...(trackedOperation.current || { name, before: state }), cancelled: true };
      } else {
        trackedOperation.current = message ? null : { name, before: state };
      }
      setState(next); setError('');
      setConsent(false); setReplace(false); setConfirmReplace(false);
      if (message) onToast?.('success', uiText(message));
    } catch (failure) {
      setConfirmReplace(false);
      onToast?.('error', failure.message || uiText("Browser configuration failed."));
    } finally {
      request.inFlight = false;
      setBusy(false); setPendingAction('');
    }
  };
  const mismatch = ['version_mismatch', 'invalid'].includes(state?.dependency_status);
  const syncing = state?.sync_running || state?.status === 'syncing';
  const running = state?.setup_running || syncing;
  const maintenance = ['check', 'repair'].includes(state?.step);
  const status = browserStatusMeta(state);
  const dependency = browserDependencyAction(state);
  const showConsent = state && !running && dependency.consent;
  const canReplace = Boolean(state?.replace_available) && !running;
  const runtimeIssue = dependency.issue || (state?.error_code && state.error_code !== 'setup_cancelled'
    ? browserSetupHeading(state) : state?.status === 'needs_repair' ? 'Browser needs attention' : '');
  useEffect(() => {
    const operation = trackedOperation.current;
    if (!operation || !state || busy || running || error) return;
    trackedOperation.current = null;
    const feedback = browserOperationFeedback(operation.name, operation.before, state, operation.cancelled);
    if (feedback) onToast?.(feedback[0], uiText(feedback[1]));
  }, [busy, error, onToast, running, state]);
  // A pending confirmation never outlives the state that offered it.
  useEffect(() => { if (!canReplace) setConfirmReplace(false); }, [canReplace]);
  const blocked = busy || Boolean(error);
  const primaryDisabled = blocked || (dependency.consent && (!consent || (!state?.initial_import_error && mismatch && !replace)));
  return <div className="settings-content-modern browser-settings">
    <div className="settings-page-heading"><h1>{uiText("Browser")}</h1></div>
    <section className="browser-settings-surface" aria-labelledby="browser-sync-title">
      <Item className="browser-feature-heading">
        <ItemMedia variant="icon"><PanelsTopLeft size={18} /></ItemMedia>
        <ItemContent><ItemTitle><h2 id="browser-sync-title">{uiText("Haish Browser")}</h2></ItemTitle><ItemDescription>{uiText("Import once, replace manually, or sign in here.")}</ItemDescription></ItemContent>
        <Badge variant="secondary" className={`browser-status ${status.tone}`} role="status">{status.loading ? <LoaderCircle size={12} className="settings-spin" aria-hidden="true" /> : status.tone === 'success' ? <Check size={12} aria-hidden="true" /> : status.tone === 'warning' ? <Info size={12} aria-hidden="true" /> : null}<span className="browser-status-label">{uiText(status.label)}</span></Badge>
      </Item>
      <div className="browser-feature-body">
        <div className="browser-connection" aria-label={uiText("One-time local login import")}>
          <span><Monitor size={16} /><strong>{uiText("Personal Chrome")}</strong></span><ArrowRight size={16} aria-hidden="true" /><span><PanelsTopLeft size={16} /><strong>{uiText("Haish browser")}</strong></span>
        </div>
        {runtimeIssue && !running && <p className="browser-runtime-issue" role="status"><Info size={14} />{uiText(runtimeIssue)}</p>}
      </div>
      {running && <div className="browser-setup-status" role="status"><LoaderCircle size={16} className="settings-spin" aria-hidden="true" /><div><strong>{uiText(browserSetupHeading(state))}</strong><p>{uiText(state.message || 'Preparing dependencies and browser configuration…')}</p></div></div>}
      {showConsent && <div className="browser-setup-fields">
        <Field orientation="horizontal" className="browser-consent" data-disabled={blocked}>
          <Checkbox id="browser-sync-consent" checked={consent} onCheckedChange={value => setConsent(value === true)} disabled={blocked} aria-describedby="browser-sync-consent-description" />
          <FieldContent><FieldLabel htmlFor="browser-sync-consent">{state.initial_import_error ? uiText("Keep existing logins") : dependency.action === 'import_logins' ? uiText("Allow one-time Chrome login import") : uiText("Allow browser dependency installation")}</FieldLabel><FieldDescription id="browser-sync-consent-description">{state.initial_import_error ? uiText("Skip remaining import. Sign in manually in Haish Browser.") : dependency.action === 'import_logins' ? uiText("Copy Chrome Cookies once, after you authorize the connection in Chrome.") : uiText("Install browser-use and the browser runtime as needed. Stable Chrome must already be installed. This does not import logins.")}</FieldDescription></FieldContent>
        </Field>
        {mismatch && !state.initial_import_error && <Field orientation="horizontal" className="browser-consent browser-replace-consent" data-disabled={blocked}>
          <Checkbox id="browser-runtime-replace" checked={replace} onCheckedChange={value => setReplace(value === true)} disabled={blocked} aria-describedby="browser-runtime-replace-description" />
          <FieldContent><FieldLabel htmlFor="browser-runtime-replace">{uiText("Replace incompatible Browser Runtime")}</FieldLabel><FieldDescription id="browser-runtime-replace-description">{uiText("Install browser-use")} {state.required_version}{uiText(". Other tools may share this CLI.")}</FieldDescription></FieldContent>
        </Field>}
      </div>}
      <div className="browser-settings-actions">
        <span className="browser-action-hint"><ShieldCheck size={14} />{running ? (syncing ? (state?.sync_mode === 'replace' ? uiText("Replacing logins") : uiText("Importing logins once")) : maintenance ? uiText("Logins and browser selection stay unchanged") : state?.step === 'waiting_allow' ? uiText("Click Allow in Chrome") : uiText("Keep Haish open during setup")) : state?.enabled ? uiText("Account sessions stay on this device") : state?.initial_import_complete ? uiText("Saved logins stay in Haish Browser") : uiText("Import only after you authorize Chrome")}</span>
        <div className={`browser-action-buttons${state?.enabled && !running && !showConsent ? ' browser-maintenance-actions' : ''}`}>
          {running ? <Button variant="outline" size="sm" disabled={busy} onClick={() => action('cancel')}>{pendingAction === 'cancel' ? uiText("Cancelling…") : maintenance ? uiText("Cancel") : syncing ? (state?.sync_mode === 'replace' ? uiText("Cancel replacement") : uiText("Cancel import")) : uiText("Cancel setup")}</Button> : <>
            {state && (state.enabled || dependency.action === 'check') && <PortalTooltip text={uiText("Verify browser-use and Chrome without installing or changing logins")} position="above" multiline>
              <Button variant="outline" size="sm" disabled={blocked} onClick={() => action('check')}><Wrench size={14} />{pendingAction === 'check' ? uiText("Checking…") : uiText("Check browser")}</Button>
            </PortalTooltip>}
            {state?.enabled && <PortalTooltip text={uiText("Use original Chrome connection for new calls")} position="above" multiline>
              <Button variant="outline" size="sm" disabled={blocked} onClick={() => action('disable')}><Power size={14} />{pendingAction === 'disable' ? uiText("Disabling…") : uiText("Disable")}</Button>
            </PortalTooltip>}
            {canReplace && <PortalTooltip text={uiText("Asks for confirmation, then copies personal Chrome Cookies over Haish Browser")} position="above" multiline>
              <Button variant="outline" size="sm" disabled={blocked} onClick={() => setConfirmReplace(true)}><RefreshCw size={14} />{uiText("Replace logins")}</Button>
            </PortalTooltip>}
            {state && dependency.action && dependency.action !== 'check' && <Button size="sm" disabled={primaryDisabled} onClick={() => action(dependency.action)}>{busy && <LoaderCircle size={14} className="settings-spin" />}{busy ? uiText("Starting…") : uiText(dependency.label)}</Button>}
            {!state && <Button size="sm" disabled>{uiText("Checking…")}</Button>}
          </>}
        </div>
      </div>
    </section>
    {error && <ErrorState variant="inline" detail={uiText(error)} />}
    <AnimateDialog open={Boolean(confirmReplace && canReplace)} danger title={uiText("Replace Haish Browser logins")}
      description={uiText("Copy the current personal Chrome Cookies over the Haish Browser profile. Existing Haish logins and open pages may be lost; refresh pages afterwards.")}
      onClose={() => setConfirmReplace(false)}
      onOpenAutoFocus={() => { replaceTriggerRef.current = document.activeElement; }}
      onCloseAutoFocus={event => { event.preventDefault(); if (replaceTriggerRef.current?.isConnected) replaceTriggerRef.current.focus(); }}>
      <div className="haish-dialog-actions">
        <button type="button" onClick={() => setConfirmReplace(false)}>{uiText("Cancel")}</button>
        <button type="button" className="primary" onClick={() => { setConfirmReplace(false); action('replace_logins'); }}>{uiText("Replace logins")}</button>
      </div>
    </AnimateDialog>
    <Collapsible className="browser-settings-details">
      <CollapsibleTrigger asChild><PlainButton variant="ghost" size="sm"><Info size={14} />{uiText("Details")}<ChevronRight size={14} className="browser-details-chevron" /></PlainButton></CollapsibleTrigger>
      <CollapsibleContent><div className="browser-details-content">
        <dl className="browser-details-list">
          {state && <div><dt>{uiText("Runtime")}</dt><dd><span>browser-use {state.required_version} · Chrome</span></dd></div>}
          <div><dt>{uiText("Imported")}</dt><dd>{uiText("Cookies only · site data stays in Chrome")}</dd></div>
          <div><dt>{uiText("Updates")}</dt><dd>{uiText("Manual · Replace logins re-copies Chrome Cookies")}</dd></div>
          {!running && state?.message && <div><dt>{uiText('Diagnostic details')}</dt><dd className="browser-diagnostic">{uiText(state.message)}</dd></div>}
          {hasBrowserImportSummary(state) && <><div><dt>{uiText("Last sync")}</dt><dd>{formatBrowserSyncTime(state?.last_operation?.at || state?.last_sync)}</dd></div><div><dt>{uiText("Cookies")}</dt><dd>{formatBrowserCookieCount(state)}</dd></div></>}
        </dl>
      </div></CollapsibleContent>
    </Collapsible>
  </div>;
}
