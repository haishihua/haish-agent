import { translate as uiText, uiFormat, useLocale as useUiLocale } from '../../../shared/lib/locale.js';
import { SettingsGlassInput as Input } from './SettingsGlass.jsx';
import { Textarea } from '../../../shared/ui/settings-elements/ui/textarea.tsx';
import { SettingsGlassCheckbox as Checkbox } from './SettingsGlass.jsx';
import { SettingsGlassSwitch as Switch } from './SettingsGlass.jsx';
import React from 'react';
import {
  DEFAULT_AGENT_TOOL_GROUPS,
  normalizeAgentSettings,
  effectiveAgentTools,
  groupPresetTools,
  toggleAgentToolGroup,
} from '../../../core/agent-settings.js';
import { FieldRow, SettingsMenuSelect, SettingsToggleRow } from './SettingsPrimitives.jsx';
import { ErrorState } from '../../../shared/ui/agent-elements/ErrorState.jsx';
import { API_BASE } from '../../../shared/api/base.js';
import { apiFetch, parseResponseMessage } from '../../../shared/api/client.js';
import { mcpToolPickerServers, mcpToolSelected, toggleMcpToolSelection } from '../model/mcp-tool-selection.js';
import { AgentAvatar } from '../../../shared/ui/AgentAvatar.jsx';
import { useAgentAvatars } from '../../../shared/lib/useAgentAvatars.js';
import { AgentAvatarPicker } from './AgentAvatarPicker.jsx';
import {
  Boxes,
  Brain,
  ChevronDown,
  ChevronUp,
  Compass,
  Eye,
  FileText,
  Globe,
  Image as ImageIcon,
  ListChecks,
  MessageCircleQuestion,
  SquarePen,
  Terminal,
  Users,
} from 'lucide-react';

// 预设 agent 只读面板：工具按运行时给的 tool_groups 归组，每组一个图标 + 计数。
// 没归到任何组的工具落到 Other，不让它们凭空消失。
const TOOL_GROUP_ICONS = {
  workspace_read: FileText,
  file_edits: SquarePen,
  terminal: Terminal,
  browser: Compass,
  user_input: MessageCircleQuestion,
  web: Globe,
  memory: Brain,
  vision: Eye,
  image: ImageIcon,
  planning: ListChecks,
  sub_agent: Users,
};

function toolGroupIcon(groupId) {
  const Icon = TOOL_GROUP_ICONS[groupId] || Boxes;
  return <Icon size={13} strokeWidth={1.7} aria-hidden="true" />;
}

// 预设面板默认只露出一小把技能名，其余收起来，避免 30+ chip 堆成一面墙。
const SKILL_PREVIEW_COUNT = 8;

export function AgentConfigEditor({ selectedId, settings, onSettingsChange, readOnly = false }) {
  useUiLocale();
  const [skillsExpanded, setSkillsExpanded] = React.useState(false);
  const [avatarPickerOpen, setAvatarPickerOpen] = React.useState(false);
  const [catalogBusy, setCatalogBusy] = React.useState('');
  const [catalogError, setCatalogError] = React.useState('');
  const { avatarIdFor, setAvatar } = useAgentAvatars();
  const normalized = normalizeAgentSettings(settings);
  const current = normalized.custom.find((item) => item.agent_id === selectedId) || null;
  if (!current) {
    const preset = normalized.presets.find((item) => item.agent_id === selectedId) || null;
    if (!preset) return <div className="settings-empty">{uiText("Select an agent.")}</div>;
    const effectiveSkills = (preset.effective_skills || [])
      .map((skill) => String(skill?.name || skill || '').trim())
      .filter(Boolean);
    const effectiveTools = (preset.effective_tools || []).map(String).filter(Boolean);
    const sections = groupPresetTools(effectiveTools, normalized.tool_groups || DEFAULT_AGENT_TOOL_GROUPS);
    const skillsOverflow = effectiveSkills.length > SKILL_PREVIEW_COUNT;
    const visibleSkills = skillsExpanded || !skillsOverflow
      ? effectiveSkills
      : effectiveSkills.slice(0, SKILL_PREVIEW_COUNT);
    return (
      <div className="settings-editor-form settings-agent-form preset-agent-form">
        <div className="agent-hero">
          <AgentAvatar
            agentId={preset.agent_id}
            size="hero"
            label={preset.display_name || uiText("this agent")}
            onChange={() => setAvatarPickerOpen(true)}
          />
          <div className="agent-hero-body">
            <div className="agent-hero-heading">
              <h2 className="agent-hero-name">{preset.display_name || uiText("Untitled preset")}</h2>
              <span className="agent-hero-badge">{uiText("Built-in")}</span>
            </div>
            <p className="agent-hero-desc">{preset.description || uiText("No description.")}</p>
          </div>
        </div>
        <section className="preset-caps" aria-label={uiText("Tools")}>
          <header className="preset-caps-head">
            <h3 className="preset-caps-title">{uiText("Tools")}</h3>
            <span className="preset-caps-count">{effectiveTools.length}</span>
          </header>
          {sections.length ? (
            <div className="preset-tool-groups">
              {sections.map((section) => (
                <div className="preset-tool-group" key={section.id}>
                  <span className="preset-tool-group-icon" aria-hidden="true">{toolGroupIcon(section.id)}</span>
                  <span className="preset-tool-group-body">
                    <span className="preset-tool-group-label">{uiText(section.id === 'vision' && uiText('Vision') !== 'Vision' ? 'Image understanding' : section.label)}</span>
                    <span className="preset-tool-group-desc">{uiText(section.description || 'Enabled for this preset.')}</span>
                  </span>
                </div>
              ))}
            </div>
          ) : <p className="preset-caps-empty">{uiText("No tools.")}</p>}
        </section>
        <section className="preset-caps" aria-label={uiText("Skills")}>
          <header className="preset-caps-head">
            <h3 className="preset-caps-title">{uiText("Skills")}</h3>
            <span className="preset-caps-count">{effectiveSkills.length}</span>
          </header>
          {effectiveSkills.length ? (
            <>
              <div className="preset-skills">
                {visibleSkills.map((skill) => (
                  <span className="preset-skill-chip" key={skill}>{skill}</span>
                ))}
              </div>
              {skillsOverflow ? (
                <button
                  type="button"
                  className="preset-skills-toggle"
                  onClick={() => setSkillsExpanded((prev) => !prev)}
                  aria-expanded={skillsExpanded}
                >
                  {skillsExpanded ? uiText("Show less") : uiFormat('Show all {count}', { count: effectiveSkills.length })}
                  {skillsExpanded
                    ? <ChevronUp size={12} strokeWidth={1.9} aria-hidden="true" />
                    : <ChevronDown size={12} strokeWidth={1.9} aria-hidden="true" />}
                </button>
              ) : null}
            </>
          ) : <p className="preset-caps-empty">{uiText("No skills.")}</p>}
        </section>
        <AgentAvatarPicker
          open={avatarPickerOpen}
          value={avatarIdFor(preset.agent_id)}
          onSelect={(avatarId) => {
            setAvatar(preset.agent_id, avatarId);
            setAvatarPickerOpen(false);
          }}
          onClose={() => setAvatarPickerOpen(false)}
        />
      </div>
    );
  }
  const update = (patch) => onSettingsChange((prev) => {
    const next = normalizeAgentSettings(prev);
    return {
      ...next,
      custom: next.custom.map((item) => (
        item.agent_id === selectedId ? { ...item, ...patch, agent_id: selectedId, profile_id: selectedId } : item
      )),
    };
  });
  const updateToolPolicy = (patch) => update({
    tool_policy: { ...(current.tool_policy || {}), ...patch },
  });
  const updateSkillPolicy = (patch) => update({
    skill_policy: { ...(current.skill_policy || {}), ...patch },
  });
  const toolGroups = normalized.tool_groups || DEFAULT_AGENT_TOOL_GROUPS;
  const inheritsAllTools = current.tool_policy?.allow === null;
  const allowedTools = new Set(effectiveAgentTools(current.tool_policy, toolGroups));
  const groupChecked = group => {
    const tools = group.tools || [];
    const count = tools.filter(tool => allowedTools.has(tool)).length;
    return count === 0 ? false : count === tools.length ? true : 'indeterminate';
  };
  const baseOptions = normalized.base_profiles.map((profile) => ({
    id: profile.agent_id,
    label: profile.display_name,
  }));
  const toggleGroup = (groupId) => {
    updateToolPolicy(toggleAgentToolGroup(current.tool_policy, groupId, toolGroups));
  };
  const skillOptions = (normalized.skills || [])
    .map((item) => ({
      id: String(item?.name || item?.id || '').trim(),
      label: String(item?.name || item?.label || item?.id || '').trim(),
      description: String(item?.description || '').trim(),
      enabled: item?.enabled !== false,
    }))
    .filter((item) => item.id);
  const inheritsAllSkills = current.skill_policy?.allow === null;
  const allowedSkills = new Set(
    inheritsAllSkills
      ? skillOptions.filter((skill) => skill.enabled).map((skill) => skill.id)
      : (Array.isArray(current.skill_policy?.allow) ? current.skill_policy.allow : []),
  );
  const mcpServers = mcpToolPickerServers(normalized.mcp_servers);
  const hasMcpTools = mcpServers.some((server) => server.tools.length > 0);
  const loadMcpCatalog = async (serverName) => {
    setCatalogBusy(serverName);
    setCatalogError('');
    try {
      const response = await apiFetch(`${API_BASE}/api/mcp/catalog/${encodeURIComponent(serverName)}`, { method: 'POST' });
      if (!response.ok) throw new Error(await parseResponseMessage(response, uiText("Could not load MCP tools.")));
      const catalog = await response.json();
      if (!catalog.loaded) throw new Error(catalog.error || 'Could not load MCP tools.');
      onSettingsChange((previous) => ({
        ...previous,
        mcp_servers: (previous.mcp_servers || []).map((server) => server.name === serverName ? catalog : server),
      }));
    } catch (error) {
      setCatalogError(String(error?.message || error));
    } finally {
      setCatalogBusy('');
    }
  };
  const toggleSkill = (skillId) => {
    const next = new Set(allowedSkills);
    if (next.has(skillId)) next.delete(skillId);
    else next.add(skillId);
    updateSkillPolicy({ allow: [...next] });
  };
  const updateMcpPolicy = (patch) => update({
    mcp_policy: { ...(current.mcp_policy || {}), ...patch },
  });
  // MCP 工具逐个勾选：服务器那行只是分组标题，没有「整台服务器」的开关。
  // 老档案里若还留着整台放行，读的时候工具照旧全亮，动一下就自动落成逐条。
  const toggleMcpTool = (server, toolName) => {
    updateMcpPolicy(toggleMcpToolSelection(current.mcp_policy, server, toolName));
  };

  return (
    <div className="settings-editor-form settings-agent-form">
      <div className="agent-hero">
        <AgentAvatar
          agentId={current.agent_id}
          size="hero"
          label={current.display_name || uiText("this agent")}
          onChange={() => setAvatarPickerOpen(true)}
        />
        <div className="agent-hero-body">
          <div className="agent-hero-heading">
            <h2 className="agent-hero-name">
              {current.display_name || (current.draft ? uiText("New Agent") : current.agent_id)}
            </h2>
            <span className="agent-hero-badge">{uiText("Custom")}</span>
          </div>
          {current.description ? <p className="agent-hero-desc">{current.description}</p> : null}
        </div>
      </div>
      <FieldRow label={uiText("Name")}>
        <Input value={current.display_name || ''} onChange={(event) => update({ display_name: event.target.value })} disabled={readOnly} placeholder={uiText("Agent name")} />
      </FieldRow>
      <FieldRow label={uiText("Description")}>
        <Textarea className="settings-glass-textarea" value={current.description || ''} onChange={(event) => update({ description: event.target.value })} disabled={readOnly} />
      </FieldRow>
      <FieldRow label={uiText("Based on")}>
        <SettingsMenuSelect
          value={current.base || 'preset.general'}
          options={baseOptions}
          onChange={(base) => update({ base })}
          disabled={readOnly}
          header="base profile"
        />
      </FieldRow>
      <SettingsToggleRow label={uiText("Enable agent")} checked={current.enabled !== false} onCheckedChange={enabled => update({ enabled })} disabled={readOnly} />
      <FieldRow label={uiText("Additional instructions")}>
        <Textarea className="settings-glass-textarea" value={current.system_prompt || ''} onChange={(event) => update({ system_prompt: event.target.value })} disabled={readOnly} />
      </FieldRow>
      <FieldRow label={uiText("Tools")}>
        <label className="settings-check-row">
          <Switch checked={inheritsAllTools} onCheckedChange={() => updateToolPolicy({ allow: inheritsAllTools ? [] : null })} disabled={readOnly} />
          <span className="settings-check-label">{uiText("Allow all tools (except denied tools)")}</span>
        </label>
        {inheritsAllTools ? <small>{uiText("Inherits all tools, including future tools. Changing a group uses an explicit selection.")}</small> : null}
        <div className="settings-check-grid">
          {toolGroups.map((group) => (
            <div className="settings-check-row" key={group.id} title={uiText(group.description)}>
              <Checkbox label={uiText(group.id === 'vision' && uiText('Vision') !== 'Vision' ? 'Image understanding' : group.label)} checked={groupChecked(group)} onCheckedChange={() => toggleGroup(group.id)} disabled={readOnly} />
            </div>
          ))}
        </div>
      </FieldRow>
      {!readOnly ? (
        <FieldRow label={uiText("MCP tools")}>
          <div className="settings-check-grid">
            {mcpServers.map((server) => {
              const tools = Array.isArray(server.tools) ? server.tools : [];
              return (
                <div key={server.name} className="settings-check-group">
                  <div className="settings-check-row">
                    <span className="settings-check-label">{server.name}</span>
                    {server.error && <ErrorState variant="inline" detail={server.error} />}
                  </div>
                  {server.loaded === false ? (
                    <div className="settings-check-row">
                      <button type="button" onClick={() => loadMcpCatalog(server.name)} disabled={Boolean(catalogBusy)}>
                        {uiText(catalogBusy === server.name ? 'Loading…' : 'Load tools')}
                      </button>
                      <small>{uiText("Starts or connects to this MCP server to discover tools.")}</small>
                    </div>
                  ) : null}
                  {tools.map((tool) => (
                    <div className="settings-check-row" key={`${server.name}.${tool.name}`} title={tool.description || undefined}>
                      <Checkbox
                        label={tool.name}
                        checked={mcpToolSelected(current.mcp_policy, server, tool.name)}
                        onCheckedChange={() => toggleMcpTool(server, tool.name)}
                        disabled={readOnly}
                      />
                    </div>
                  ))}
                </div>
              );
            })}
            {catalogError ? <ErrorState variant="inline" detail={catalogError} /> : null}
            {!hasMcpTools && !mcpServers.some((server) => server.loaded === false) ? <small>{uiText("No MCP tools available.")}</small> : null}
          </div>
        </FieldRow>
      ) : null}
      <FieldRow label={uiText("Skills")}>
        <label className="settings-check-row">
          <Switch
            checked={inheritsAllSkills}
            onCheckedChange={() => updateSkillPolicy({ allow: inheritsAllSkills ? [] : null })}
            disabled={readOnly}
          />
          <span className="settings-check-label">{uiText("Allow all enabled skills")}</span>

        </label>
        <div className="settings-check-grid">
          {skillOptions.map((skill) => (
            <div className="settings-check-row" key={skill.id}>
              <Checkbox label={skill.label} checked={allowedSkills.has(skill.id)} onCheckedChange={() => toggleSkill(skill.id)} disabled={readOnly || inheritsAllSkills || !skill.enabled} />
            </div>
          ))}
          {!skillOptions.length ? <small>{uiText("No installed skills.")}</small> : null}
        </div>
      </FieldRow>
      <AgentAvatarPicker
        open={avatarPickerOpen}
        value={avatarIdFor(current.agent_id)}
        onSelect={(avatarId) => {
          setAvatar(current.agent_id, avatarId);
          setAvatarPickerOpen(false);
        }}
        onClose={() => setAvatarPickerOpen(false)}
      />
    </div>
  );
}
