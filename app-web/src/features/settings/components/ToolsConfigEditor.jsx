import { translate as uiText, uiFormat, useLocale as useUiLocale } from '../../../shared/lib/locale.js';
import { AnimatePresence, MotionConfig } from 'motion/react';
import React, { useEffect, useRef, useState } from 'react';
import { FileJson2, FlaskConical, LoaderCircle, Plus, RefreshCw, Sparkles } from 'lucide-react';
import { API_BASE } from '../../../shared/api/base.js';
import { apiFetch, parseResponseMessage } from '../../../shared/api/client.js';
import { DEFAULT_MCP_CONFIG_JSON, MCP_CONFIG_TEMPLATE_JSON, WEB_SEARCH_PROVIDER_OPTIONS } from '../model/settings-records.js';
import { parseJsonSafe, isEmptyMcpConfigDraft, normalizeWebSearchDraft } from '../model/settings-payload.js';
import { activateWebSearchProvider, webSearchProviderSaveDraft, webSearchProviderState } from '../model/web-search-provider.js';
import { setMcpServerEnabled } from '../model/mcp-server-toggle.js';
import { mcpServerRows } from '../model/mcp-server-panel.js';
import { skillSourceLabel } from '../model/skill-source-label.js';
import { isSkillPage, skillScopeForPage, skillGroups } from '../model/skill-inventory.js';
import './skill-tabs.css';
import { ErrorState } from '../../../shared/ui/agent-elements/ErrorState.jsx';
import { LoadingState } from '../../../shared/ui/agent-elements/LoadingState.jsx';
import { SecretKeyField, FieldRow, SettingsRow, SettingsSearch, SettingsSheet, SettingsDeleteDialog } from './SettingsPrimitives.jsx';
import { SettingsGlassButton as Button } from './SettingsGlass.jsx';
import { GlassTabs } from '../../../shared/ui/liquid-glass/glass-tabs';
import { ItemGroup } from '../../../shared/ui/settings-elements/ui/item.tsx';
import { Textarea } from '../../../shared/ui/settings-elements/ui/textarea.tsx';
import { WebSearchProviderIcon } from './settings-ui.jsx';
import { SheetFooter } from '../../../shared/ui/settings-elements/ui/sheet.tsx';
import { SkillUpload } from './SkillUpload.jsx';
import { HooksConfigEditor } from './HooksConfigEditor.jsx';
import { BrowserConfigEditor } from './BrowserConfigEditor.jsx';
import { McpServerPanel } from './McpServerPanel.jsx';

export function ToolsConfigEditor({ conversationId, selectedId, onSkillScopeChange, records, onRecordsChange, onSaveTools, onTestWebProvider, onInstallSkill, onToggleSkill, onUninstallSkill, skillActionBusy, onToast, toolsSettingsState = { status: 'ready', error: '' }, onRefreshTools }) {
  useUiLocale();
  const [query, setQuery] = useState('');
  const skillTab = skillScopeForPage(selectedId);
  const [editing, setEditing] = useState(null);
  const [apiKey, setApiKey] = useState('');
  const openEditor = id => { setApiKey(''); setError(''); setEditing(id); };
  const [installing, setInstalling] = useState(false);
  const [deleting, setDeleting] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  // MCP 折叠面板：一次只展开一台，展开态不写进记录（纯界面状态）。
  const [expandedServer, setExpandedServer] = useState('');
  const [loadingCatalog, setLoadingCatalog] = useState('');
  const notifiedSkillErrors = useRef('');
  const skillErrorKey = isSkillPage(selectedId) && toolsSettingsState.status === 'ready'
    ? JSON.stringify((records.tools || []).find(item => item.id === 'tools-skills')?.skill_errors || [])
    : '';
  useEffect(() => {
    if (!skillErrorKey) return;
    const failures = JSON.parse(skillErrorKey);
    if (!failures.length) { notifiedSkillErrors.current = ''; return; }
    if (!onToast || notifiedSkillErrors.current === skillErrorKey) return;
    notifiedSkillErrors.current = skillErrorKey;
    const details = failures.map(failure => [failure.message || failure.code, failure.origin].filter(Boolean).join(' · ')).join('\n');
    onToast('warn', `${uiFormat('{count} skills couldn’t be loaded', { count: failures.length })}\n${details}`);
  }, [skillErrorKey, onToast]);
  if (selectedId === 'tools-hooks') return <HooksConfigEditor key={conversationId || 'default'} conversationId={conversationId} onToast={onToast} />;
  if (selectedId === 'tools-browser') return <BrowserConfigEditor onToast={onToast} />;
  const current = (records.tools || []).find(item => item.id === (isSkillPage(selectedId) ? 'tools-skills' : selectedId));
  if (!current) return <div className="settings-empty">{uiText("No configuration available.")}</div>;
  const patchedRecords = patch => ({ ...records, tools: (records.tools || []).map(item => item.id === current.id ? { ...item, ...patch } : item) });
  const update = patch => onRecordsChange(prev => ({
    ...prev,
    tools: (prev.tools || []).map(item => (item.id === current.id
      ? { ...item, ...(typeof patch === 'function' ? patch(item) : patch) }
      : item)),
  }));
  // 错误走统一 toast（下面仍留一行 ErrorState 便于对着 JSON 改），不再往记录里写状态文案。
  const run = async (name, action) => {
    setBusy(name); setError('');
    try { return await action(); } catch (failure) {
      const message = String(failure?.message || failure);
      setError(message);
      onToast?.('error', message);
      return false;
    } finally { setBusy(''); }
  };

  if (selectedId === 'tools-mcp') {
    const json = current.mcp_json ?? DEFAULT_MCP_CONFIG_JSON;
    const parsed = parseJsonSafe(json);
    const servers = parsed.ok && parsed.value?.servers && typeof parsed.value.servers === 'object' && !Array.isArray(parsed.value.servers) ? Object.entries(parsed.value.servers) : [];
    // 列表行 = mcp.json 里的配置 + core 那份缓存快照（工具清单/是否加载/错误）。
    const rows = mcpServerRows(parsed.ok ? parsed.value : null, current.mcp_servers);
    // Save 会先校验再落盘，那条成功提示由 save 自己发，不重复报一次。
    const validate = async ({ quiet = false } = {}) => {
      if (!parsed.ok) throw new Error(parsed.error);
      const response = await apiFetch(`${API_BASE}/api/settings/tools/mcp/validate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ config: parsed.value }) }, { json: false });
      if (!response.ok) throw new Error(await parseResponseMessage(response, uiFormat('MCP validation failed ({status})', { status: response.status })));
      update({ mcp_error: '' });
      if (!quiet) onToast?.('success', 'MCP config is valid.');
    };
    // 开关（就是 skill 行那一颗共享 Switch）= 改这一台的 enabled 再整份保存
    // （core 会把 mcp.json 落盘并重载 hub），和下面输入框的 Save 走同一条路；
    // 读回来的配置就是服务端真正落盘的那份。
    const toggleServer = (name, enabled) => run(`server:${name}`, async () => {
      if (!parsed.ok) throw new Error(parsed.error);
      if (!onSaveTools) throw new Error('Saving MCP settings is not available from here.');
      const mcp_json = JSON.stringify(setMcpServerEnabled(parsed.value, name, enabled), null, 2);
      const saved = await onSaveTools(patchedRecords({ mcp_json, mcp_error: '', mcp_status: '' }), enabled ? uiFormat('{name} enabled', { name }) : uiFormat('{name} disabled', { name }), 'mcp');
      if (saved === false) throw new Error(uiFormat('MCP server {name} was not updated.', { name }));
    });
    // 展开区那个 Load tools：显式用户动作才去连一台 server 拿工具清单（core 的
    // POST /api/mcp/catalog/{name}），拿完重新拉一次设置让快照更新。
    const loadServerTools = async (name) => {
      setLoadingCatalog(name);
      try {
        const response = await apiFetch(`${API_BASE}/api/mcp/catalog/${encodeURIComponent(name)}`, { method: 'POST' }, { json: false });
        if (!response.ok) throw new Error(await parseResponseMessage(response, uiFormat('Could not load tools from {name} ({status})', { name, status: response.status })));
        await response.json().catch(() => null);
        await onRefreshTools?.();
      } catch (failure) {
        const message = String(failure?.message || failure);
        setError(message);
        onToast?.('error', message);
      } finally {
        setLoadingCatalog('');
      }
    };
    return <div className="settings-content-modern"><div className="settings-page-heading"><h1>{uiText("MCP servers")}</h1><Button variant="ghost" size="sm" className="settings-heading-action" disabled={Boolean(busy || toolsSettingsState.refreshing)} onClick={onRefreshTools}><RefreshCw size={14} aria-hidden="true" className={toolsSettingsState.refreshing ? 'settings-spin' : undefined} />{uiText("Refresh")}</Button></div><div className="mcp-workspace">
      {rows.length > 0 && <McpServerPanel servers={rows} expandedId={expandedServer} onToggle={name => setExpandedServer(current => (current === name ? '' : name))} onToggleServer={toggleServer} onLoadTools={loadServerTools} loadingName={loadingCatalog} busy={Boolean(busy)} />}
      <div className="mcp-code-surface"><div className="mcp-code-toolbar"><div className="mcp-file-label"><FileJson2 size={16} /><strong>mcp.json</strong><span>{servers.length} {servers.length === 1 ? 'server' : 'servers'}</span></div><div className="mcp-editor-actions">
        <Button variant="outline" size="sm" disabled={Boolean(busy)} onClick={() => { if (!isEmptyMcpConfigDraft(json)) { onToast?.('warn', 'Template can only fill an empty MCP config.'); return; } setError(''); update({ mcp_json: MCP_CONFIG_TEMPLATE_JSON, mcp_error: '', mcp_status: '' }); }}>{uiText("Template")}</Button>
        <Button variant="outline" size="sm" disabled={Boolean(busy)} onClick={() => { if (!parsed.ok) { onToast?.('error', parsed.error); return; } setError(''); update({ mcp_json: JSON.stringify(parsed.value, null, 2), mcp_error: '', mcp_status: '' }); }}>{uiText("Format")}</Button>
        <Button variant="outline" size="sm" disabled={Boolean(busy)} onClick={() => run('validate', () => validate())}>{busy === 'validate' ? uiText("Validating…") : uiText("Validate")}</Button>
        <Button size="sm" disabled={Boolean(busy)} onClick={() => run('save', async () => { await validate({ quiet: true }); const next = patchedRecords({ mcp_json: JSON.stringify(parsed.value, null, 2), mcp_error: '', mcp_status: '' }); await onSaveTools?.(next, 'MCP config saved and reloaded', 'mcp'); })}>{busy === 'save' ? uiText("Saving…") : uiText("Save")}</Button>
      </div></div><Textarea className="mcp-json" aria-label={uiText("MCP configuration JSON")} value={json} disabled={Boolean(busy)} onChange={event => { setError(''); update({ mcp_json: event.target.value, mcp_error: '', mcp_status: '' }); }} spellCheck={false} wrap="off" /></div>
      {(error || current.mcp_error) && <ErrorState variant="inline" detail={uiText(error || current.mcp_error)} />}
    </div></div>;
  }

  const skillsPane = isSkillPage(selectedId);
  const skills = Array.isArray(current.skills) ? current.skills : [];
  const web = normalizeWebSearchDraft(current.web_search);
  const groups = skillGroups(current);
  const tabSkills = groups[skillTab] || [];
  const shown = (skillsPane ? tabSkills : WEB_SEARCH_PROVIDER_OPTIONS).filter(item => `${item.name || item.label} ${item.description || ''}`.toLowerCase().includes(query.toLowerCase()));
  const selectedSkill = tabSkills.find(skill => (skill.id || skill.name) === editing);
  const provider = WEB_SEARCH_PROVIDER_OPTIONS.find(item => item.id === editing);
  const providerDraft = provider ? web.providers[provider.id] || {} : {};
  // 已保存 key 的 provider 可以直接切换，等待服务端确认后才更新开关。
  const activateProvider = async id => {
    const label = WEB_SEARCH_PROVIDER_OPTIONS.find(item => item.id === id)?.label || id;
    if (!webSearchProviderState(web, id).configured) {
      if (editing !== id) openEditor(id);
      return;
    }
    const next = activateWebSearchProvider(web, id);
    if (next === web) { onToast?.('info', uiFormat('{name} is already the active search provider.', { name: label })); return; }
    await run(`provider:${id}`, async () => {
      if (!onSaveTools) throw new Error('Saving search settings is not available from here.');
      await onSaveTools(patchedRecords({ web_search: next }), uiFormat('{name} is now the active search provider', { name: label }), 'web_search');
    });
  };
  const saveProvider = async () => {
    if (!onSaveTools) throw new Error('Saving search settings is not available from here.');
    const next = webSearchProviderSaveDraft(web, provider.id, apiKey);
    const saved = await onSaveTools(patchedRecords({ web_search: next }), 'Search provider saved', 'web_search');
    if (saved !== false) openEditor(null);
  };
  if (skillsPane && toolsSettingsState.status !== 'ready') {
    return <div className="settings-content-modern settings-skills-content"><div className="settings-page-heading"><h1>{uiText('Skills')}</h1></div>
      {toolsSettingsState.status === 'error'
        ? <><ErrorState variant="inline" detail={uiText(toolsSettingsState.error || 'Unable to load current skills.')} /><Button variant="outline" size="sm" onClick={onRefreshTools}>{uiText("Retry")}</Button></>
        : <div className="app-body-loading"><LoadingState role="status" label={uiText("Loading settings…")} /></div>}
    </div>;
  }
  return <div className={`settings-tools-modern ${editing ? 'with-editor' : ''}`}><div className={`settings-content-modern ${skillsPane ? 'settings-skills-content' : ''}`}>
    <div className={`settings-page-heading ${skillsPane ? 'settings-skills-heading' : ''}`}><h1>{skillsPane ? uiText('Skills') : uiText('Search providers')}</h1>
    {skillsPane && onSkillScopeChange && <div className="settings-glass-tabs-row"><GlassTabs aria-label={uiText('Skills')} className="settings-glass-tabs" value={skillTab} onValueChange={scope => onSkillScopeChange(`tools-skills-${scope}`)} options={[{ value: 'builtin', label: uiText('Built-in') }, { value: 'global', label: uiText('Global') }, { value: 'project', label: uiText('Project') }]} /></div>}</div>
    {skillsPane && toolsSettingsState.error && <div className="settings-skill-refresh-error"><ErrorState variant="inline" detail={uiText(toolsSettingsState.error)} /><Button variant="outline" size="sm" onClick={onRefreshTools}>{uiText("Retry")}</Button></div>}
    <div id={skillsPane ? 'skill-list-panel' : undefined}>
    <div className="settings-provider-toolbar">
    <SettingsSearch value={query} onChange={setQuery} label={skillsPane ? uiText("Search skills") : uiText("Search providers")} />
    {skillsPane && <div className="settings-toolbar-actions">{onRefreshTools && <Button variant="ghost" size="sm" className="settings-heading-action" disabled={Boolean(skillActionBusy || toolsSettingsState.refreshing)} onClick={onRefreshTools}><RefreshCw size={14} aria-hidden="true" className={toolsSettingsState.refreshing ? 'settings-spin' : undefined} />{uiText("Refresh")}</Button>}{skillTab !== 'builtin' && current.skill_can_install !== false && <Button size="sm" disabled={Boolean(skillActionBusy)} onClick={() => { setEditing(null); setInstalling(true); }}><Plus size={14} />{uiText("Install skill")}</Button>}</div>}</div>
    <ItemGroup className={`settings-list-modern${skillsPane ? ' settings-skill-list' : ''}`}><MotionConfig reducedMotion="user"><AnimatePresence key={`${skillsPane}:${skillTab}`} initial={false}>{shown.map(item => {
      const id = skillsPane ? item.id || item.name : item.id;
      const providerState = skillsPane ? undefined : webSearchProviderState(web, id);
      const isActive = Boolean(providerState?.active);
      const skillSource = skillSourceLabel(item.source);
      return <SettingsRow key={id} title={item.name || item.label} description={skillsPane && item.shadowed ? `${item.description || ''} · ${uiText('Overridden by the current project.')}` : skillsPane && skillTab === 'project' && groups.global.some(global => global.name === item.name) ? `${item.description || ''} · ${uiText('Overrides the user-level Codex version.')}` : item.description} icon={skillsPane ? <Sparkles size={22} /> : <WebSearchProviderIcon provider={id} label={item.label} />} selected={editing === id} onOpen={() => { if (!busy && editing !== id) openEditor(id); }} enabled={skillsPane ? item.enabled : isActive} onToggle={skillsPane ? (item.shadowed ? undefined : enabled => onToggleSkill(item.name, enabled)) : () => activateProvider(id)} busy={Boolean(skillActionBusy || busy)} onDelete={skillsPane && item.can_uninstall ? () => setDeleting({ title: item.name }) : undefined} deleteLabel="Uninstall skill" badge={skillsPane ? skillSource : undefined} toggleLabel={skillsPane ? undefined : uiFormat('{name} for web search', { name: item.label })} toggleTitle={skillsPane ? undefined : (isActive ? uiFormat('{name} is the active search provider', { name: item.label }) : uiFormat('Use {name} for web search', { name: item.label }))} />;
    })}</AnimatePresence></MotionConfig>{!shown.length && <div className="settings-empty">{query ? uiText("No matching items.") : skillsPane ? uiText("No skills in this scope.") : uiText("No providers available.")}</div>}</ItemGroup>
    </div>
    </div>
    <SettingsSheet open={Boolean(editing)} title={selectedSkill?.name || provider?.label || uiText("Details")} onClose={() => { if (!busy) openEditor(null); }}><div className="settings-editor-scroll">
      {selectedSkill && <div className="skill-details"><p>{selectedSkill.description}</p>{(selectedSkill.root || selectedSkill.path || selectedSkill.origin || selectedSkill.source_path) && <dl><dt>{uiText("Location")}</dt><dd>{selectedSkill.root || selectedSkill.path || selectedSkill.origin || selectedSkill.source_path}</dd></dl>}</div>}
      {provider && <FieldRow label={uiText("API key")}><SecretKeyField value={apiKey} configured={providerDraft.api_key_configured} onChange={event => setApiKey(event.target.value)} disabled={Boolean(busy)} /></FieldRow>}
      {error && <ErrorState variant="inline" detail={uiText(error)} />}
    </div><SheetFooter><div>{provider && <Button variant="outline" size="sm" disabled={Boolean(busy)} onClick={() => run('test', () => onTestWebProvider?.(provider.id, apiKey))}>{busy === 'test' ? <LoaderCircle size={15} className="settings-spin" /> : <FlaskConical size={15} />}{uiText("Test connection")}</Button>}</div><div><Button variant="ghost" size="sm" disabled={Boolean(busy)} onClick={() => openEditor(null)}>{skillsPane ? uiText("Close") : uiText("Cancel")}</Button>{provider && <Button size="sm" disabled={Boolean(busy)} onClick={() => run('save', saveProvider)}>{busy === 'save' ? uiText("Saving…") : uiText("Save")}</Button>}</div></SheetFooter></SettingsSheet>
    {installing && <SkillUpload onToast={onToast} installedSkills={skills} destination={skillTab === 'project' ? `${uiText('Project')} · ${current.skill_workspace || uiText('Current workspace')}` : uiText('Global · All projects')} onClose={() => setInstalling(false)} onInstall={(_skill, file) => onInstallSkill(file, skillTab)} />}
    <SettingsDeleteDialog onToast={onToast} target={deleting} label={uiText("Uninstall skill")} onClose={() => setDeleting(null)} onConfirm={async target => { const success = await onUninstallSkill(target.title, skillTab); if (success !== false && selectedSkill?.name === target.title) setEditing(null); return success; }} />
  </div>;
}
