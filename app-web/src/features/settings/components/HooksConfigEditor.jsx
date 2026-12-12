import { translate as remainingUiText, useLocale as useRemainingUiLocale } from '../../../shared/lib/locale.js';
import { translate as uiText, useLocale as useUiLocale } from '../../../shared/lib/locale.js';
import './hooks-settings.css';
import React, { useEffect, useState } from 'react';
import { Webhook, Plus, RefreshCw } from 'lucide-react';
import { API_BASE } from '../../../shared/api/base.js';
import { apiFetch, parseResponseMessage } from '../../../shared/api/client.js';
import { ErrorState } from '../../../shared/ui/agent-elements/ErrorState.jsx';
import { LoadingState } from '../../../shared/ui/agent-elements/LoadingState.jsx';
import { SettingsGlassButton as Button } from './SettingsGlass.jsx';
import { SettingsGlassInput as Input } from './SettingsGlass.jsx';
import { Textarea } from '../../../shared/ui/settings-elements/ui/textarea.tsx';
import { ItemGroup } from '../../../shared/ui/settings-elements/ui/item.tsx';
import { SheetFooter } from '../../../shared/ui/settings-elements/ui/sheet.tsx';
import { FieldRow, SettingsMenuSelect, SettingsRow, SettingsSearch, SettingsSheet, SettingsDeleteDialog } from './SettingsPrimitives.jsx';
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogAction } from '../../../shared/ui/settings-elements/ui/alert-dialog.tsx';
import { HOOK_EVENTS, hookFromDraft } from '../model/hooks-settings.js';
import { HookHistoryButton, HookHistoryList } from '../../hooks/HookActivity.jsx';
import { useHookRuns } from '../../hooks/useHookRuns.js';

function HookHistory({ hookId }) {
  const [revision, setRevision] = useState(0);
  const { runs, loading, error } = useHookRuns({ hookId, revision });
  if (loading) return <LoadingState label={uiText('Loading…')} />;
  if (error) return <ErrorState title={uiText('Hook history unavailable')} variant="inline"
    retryLabel={uiText('Retry')} retryHint={uiText('Retry')} onRetry={() => setRevision(value => value + 1)} />;
  if (!runs.length) return <div className="settings-empty">{uiText('No runs yet.')}</div>;
  return <HookHistoryList runs={runs} />;
}

export function HooksConfigEditor({ conversationId, onToast }) {
  useRemainingUiLocale();
  useUiLocale();
  const [state, setState] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [discard, setDiscard] = useState(false);
  const [agents, setAgents] = useState([]);
  const [agentsError, setAgentsError] = useState('');
  const [historyId, setHistoryId] = useState('');
  const latest = useHookRuns({ enabled: Boolean(state?.hooks.length && !historyId && !draft), revision: state });
  const locked = busy || Boolean(draft || historyId);
  useEffect(() => {
    const controller = new AbortController();
    apiFetch(`${API_BASE}/api/settings/agents`, { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error('Could not load Agent choices.');
      const payload = await response.json();
      if (!controller.signal.aborted) setAgents([...(payload.presets || []), ...(payload.custom || [])].map(row => ({ id: row.agent_id || row.id, label: row.display_name || row.name || row.agent_id || row.id })).filter(row => row.id));
    }).catch(failure => { if (!controller.signal.aborted) setAgentsError(failure.message); });
    return () => controller.abort();
  }, []);
  const context = conversationId?.startsWith('draft-') ? '' : conversationId || '';
  const url = `${API_BASE}/api/settings/tools/hooks?conversation_id=${encodeURIComponent(context)}&catalog=true`;
  const request = async (options = {}) => {
    const response = await apiFetch(url, options);
    if (!response.ok) throw new Error(await parseResponseMessage(response, uiText("Could not load Hook settings.")));
    return response.json();
  };
  useEffect(() => {
    const controller = new AbortController();
    apiFetch(url, { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error(await parseResponseMessage(response, uiText("Could not load Hook settings.")));
      return response.json();
    }).then(value => { if (!controller.signal.aborted) setState(value); }).catch(failure => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [url]);
  const run = async action => {
    setBusy(true); setError('');
    try { await action(); return true; }
    catch (failure) { setError(failure.message); onToast?.('error', failure.message); return false; }
    finally { setBusy(false); }
  };
  const save = async hooks => {
    setState(await request({ method: 'PUT', body: JSON.stringify({ hooks }) }));
    onToast?.('success', 'Hooks saved. Changes apply to the next run.');
  };
  const open = hook => setDraft(hook ? { ...hook, originalId: hook.id, argvText: JSON.stringify(hook.argv, null, 2) } : {
    id: '', originalId: null, event: 'run.completed', argvText: '["python", "scripts/after_run.py"]', timeout_seconds: 60, enabled: true, tool_pattern: '*',
  });
  const close = () => { if (!busy) setDiscard(true); };
  const update = patch => setDraft(value => ({ ...value, ...patch }));
  const agentChoices = [...agents, ...(draft?.agent_ids || []).filter(id => !agents.some(row => row.id === id)).map(id => ({ id, label: `${id} (unavailable)` }))];
  const filtered = (state?.hooks || []).filter(hook => `${hook.id} ${hook.event} ${hook.argv.join(' ')}`.toLowerCase().includes(query.toLowerCase()));
  return <div className={`settings-tools-modern hooks-settings ${historyId || draft ? 'with-editor' : ''}`}>
    <div className="settings-content-modern settings-skills-content">
    <div className="settings-page-heading"><h1>{uiText("Hooks")}</h1></div>
    <div className="settings-provider-toolbar">
      <SettingsSearch value={query} onChange={setQuery} label={uiText("Search Hooks")} />
      <div className="settings-toolbar-actions">
        <Button variant="ghost" size="sm" className="settings-heading-action" disabled={locked} onClick={() => run(async () => setState(await request()))}><RefreshCw size={14} aria-hidden="true" className={busy ? 'settings-spin' : undefined} />{uiText("Refresh")}</Button>
        <Button size="sm" disabled={locked || !state} onClick={() => open(null)}><Plus size={14} />{uiText("Add Hook")}</Button>
      </div>
    </div>
    {error && <ErrorState title={uiText("Hook settings error")} detail={uiText(error)} variant="inline" onRetry={!state ? () => run(async () => setState(await request())) : undefined} retrying={busy} />}
    {!state && !error && <LoadingState label={uiText("Loading Hooks…")} />}
    {state && <><ItemGroup className="settings-list-modern">
      {filtered.map(hook => <SettingsRow key={hook.id} title={hook.id} badge={hook.workspace ? (state.projects || []).find(project => project.id === hook.workspace)?.label || hook.workspace.split('/').pop() : remainingUiText("Global")} description={`${hook.event} · ${hook.agent_ids == null ? remainingUiText("All Agents") : hook.agent_ids.map(id => agents.find(agent => agent.id === id)?.label || id).join(', ')}`}
        icon={<Webhook size={22} />} enabled={hook.enabled} busy={locked} onOpen={() => { if (!locked) open(hook); }}
        actions={<HookHistoryButton name={hook.id} latest={latest.runs.find(run => run.hook_id === hook.id)}
          error={latest.error} loading={latest.loading} disabled={locked} onClick={() => setHistoryId(hook.id)} />}
        onToggle={enabled => run(() => save(state.hooks.map(row => row.id === hook.id ? { ...row, enabled } : row)))}
        onDelete={() => setDeleting({ ...hook, title: hook.id })} />)}
      {!filtered.length && <div className="settings-empty">{query ? uiText("No matching items.") : uiText("No Hooks in this scope.")}</div>}
    </ItemGroup></>}
    </div>
    <SettingsSheet open={Boolean(historyId)} onClose={() => setHistoryId('')} title={
      <span className="hook-history-title">{uiText('Run history')}<small>{historyId}</small></span>
    }>
      {historyId && <div className="settings-editor-scroll hook-history-scroll"><HookHistory hookId={historyId} /></div>}
    </SettingsSheet>
    <SettingsSheet open={Boolean(draft)} title={draft?.originalId ? uiText("Edit Hook") : uiText("Add Hook")} onClose={close}>
      {draft && <><div className="settings-editor-scroll"><div className="settings-editor-form">
        {error && <ErrorState title={uiText("Could not save Hook")} detail={uiText(error)} variant="inline" />}
        <FieldRow label={uiText("Name")}><Input value={draft.id} onChange={event => update({ id: event.target.value })} disabled={busy} /></FieldRow>
        <FieldRow label={uiText("Event")}><SettingsMenuSelect value={draft.event} options={HOOK_EVENTS.map(id => ({ id, label: id }))} onChange={event => update({ event })} disabled={busy} /></FieldRow>
        <FieldRow label={uiText("Scope")}><SettingsMenuSelect value={draft.workspace || '__global__'} options={[{ id: '__global__', label: uiText("Global") }, ...(state?.projects || [])]} onChange={value => update({ workspace: value === '__global__' ? null : value })} disabled={busy} /></FieldRow>
        <FieldRow label={uiText("Agent")}><SettingsMenuSelect value={draft.agent_ids?.length > 1 ? '__existing__' : draft.agent_ids?.[0] || '__all__'} options={[{ id: '__all__', label: uiText("All Agents") }, ...(draft.agent_ids?.length > 1 ? [{ id: '__existing__', label: draft.agent_ids.map(id => agentChoices.find(agent => agent.id === id)?.label || id).join(', ') }] : []), ...agentChoices]} onChange={value => { if (value !== '__existing__') update({ agent_ids: value === '__all__' ? null : [value] }); }} disabled={busy} /></FieldRow>
        {agentsError && <ErrorState title={uiText("Agent list unavailable")} detail={uiText(agentsError)} variant="inline" />}
        <FieldRow label={uiText("Command arguments")}><Textarea rows={5} value={draft.argvText} onChange={event => update({ argvText: event.target.value })} disabled={busy} spellCheck={false} /></FieldRow>
        {draft.event.startsWith('tool.') && <FieldRow label={uiText("Tool pattern")}><Input value={draft.tool_pattern} onChange={event => update({ tool_pattern: event.target.value })} disabled={busy} /></FieldRow>}
        <FieldRow label={uiText("Timeout (seconds)")}><Input className="hooks-timeout-input" type="number" min="0.1" step="any" value={draft.timeout_seconds} onChange={event => update({ timeout_seconds: event.target.value })} disabled={busy} /></FieldRow>
      </div></div><SheetFooter><Button variant="outline" disabled={busy} onClick={close}>{uiText("Cancel")}</Button><Button disabled={busy} onClick={() => run(async () => {
        const hook = hookFromDraft(draft);
        if (state.hooks.some(row => row.id === hook.id && row.id !== draft.originalId)) throw new Error('A Hook with this name already exists.');
        await save(draft.originalId ? state.hooks.map(row => row.id === draft.originalId ? hook : row) : [...state.hooks, hook]);
        setDraft(null);
      })}>{busy ? uiText("Saving…") : uiText("Save")}</Button></SheetFooter></>}
    </SettingsSheet>
    <AlertDialog open={discard} onOpenChange={setDiscard}><AlertDialogContent><AlertDialogHeader><AlertDialogTitle>{uiText("Discard Hook changes?")}</AlertDialogTitle><AlertDialogDescription>{uiText("Unsaved changes will be lost.")}</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>{uiText("Keep editing")}</AlertDialogCancel><AlertDialogAction onClick={() => { setDraft(null); setDiscard(false); }}>{uiText("Discard")}</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
    <SettingsDeleteDialog target={deleting} onClose={() => setDeleting(null)} onToast={onToast} onConfirm={target => run(() => save(state.hooks.filter(row => row.id !== target.id)))} />
  </div>;
}
