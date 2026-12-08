import { translate as remainingUiText, useLocale as useRemainingUiLocale } from '../../../shared/lib/locale.js';
import { translate as uiText, uiFormat, useLocale as useUiLocale } from '../../../shared/lib/locale.js';
import React from 'react';
import { createSegmentedControl } from '../../../shared/ui/vendor/dissolve/segmented-control.core.ts';
import requestApprovalIcon from '../assets/permission-icons/request-approval.svg?raw';
import autoApprovalIcon from '../assets/permission-icons/auto-approval.svg?raw';
import fullAccessLockedIcon from '../assets/permission-icons/full-access-locked.svg?raw';
import fullAccessUnlockedIcon from '../assets/permission-icons/full-access-unlocked.svg?raw';
import { resolveApiBase } from '../../../shared/api/base.js';
import { approvalStore } from '../../../core/approval-store.js';
import { resolveDraftApprovalMode, writeApprovalModePreference } from '../../../core/approval-mode-preference.js';
import { PortalTooltip } from '../../../shared/ui/PortalTooltip.jsx';
import { ErrorState } from '../../../shared/ui/agent-elements/ErrorState.jsx';
import { LoadingState } from '../../../shared/ui/agent-elements/LoadingState.jsx';
import { REASONING_EFFORT_OPTIONS } from '../../../core/run-catalog.js';
import { reasoningGaugeRotation } from '../model/reasoning-gauge.js';
import { providerAuthBadge } from '../../../core/provider-catalog.js';
import { ProviderAuthBadge } from '../../../shared/ui/ProviderAuthBadge.jsx';
import { AgentAvatar } from '../../../shared/ui/AgentAvatar.jsx';
import { AppIcon } from '../../../shared/ui/AppIcon.jsx';
import { ProviderBrandMark } from '../../../shared/ui/ProviderIcon.jsx';
import { providerBrandForModel } from '../../../shared/lib/provider-brand.js';

/** Settings 列表里那枚 provider 品牌标识；custom 走首字母地砖，与列表一致。 */
function ProviderGlyph({ option }) {
  useUiLocale();
  if (!option?.provider) return null;
  return (
    <span className="model-picker-option-glyph" aria-hidden="true">
      <ProviderBrandMark provider={option.provider} name={option.customProvider || option.label || ''} opticalSize={16} />
    </span>
  );
}

/** 模型行：按模型名推断厂商（如 deepseek-v4-flash），认不出来就用默认图标。 */
function ModelGlyph({ modelId, className = '' }) {
  useUiLocale();
  const brand = providerBrandForModel(modelId);
  return (
    <span className={`model-picker-option-glyph ${className}`.trim()} aria-hidden="true">
      {brand
        ? <ProviderBrandMark provider={brand} opticalSize={16} />
        : <AppIcon name="box" size={15} className="model-picker-option-glyph-fallback" />}
    </span>
  );
}

export const APPROVAL_MODE_OPTIONS = [
  { id: 'strict', label: 'Request Approval', desc: 'Ask before every write or network op' },
  { id: 'smart',  label: 'Auto Approve',     desc: 'Allow safe ops, ask on risk' },
  { id: 'full',   label: 'Full Access',      desc: 'Allow everything without prompting' },
];

export function ApprovalModePicker({ conversationId, ownerId = '', draft = false, disabled = false, readOnly = false }) {
  useUiLocale();
  const [mode, setMode] = React.useState('smart');
  const [loaded, setLoaded] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const API = React.useMemo(() => resolveApiBase(), []);
  const preferenceStorage = React.useMemo(
    () => (typeof window === 'undefined' ? null : window.localStorage),
    [],
  );

  React.useEffect(() => {
    if (!conversationId) return undefined;
    const unsubscribe = approvalStore.subscribeMode(conversationId, (value) => {
      setLoaded(value !== null);
      if (value !== null) setMode(value);
    });
    if (approvalStore.getMode(conversationId) !== null) return unsubscribe;
    // A draft has no server conversation yet, so the mode it starts with is the
    // user's last explicit pick. An existing conversation always asks the
    // server: a shared default must never override a conversation's own mode.
    const remembered = resolveDraftApprovalMode(draft, preferenceStorage, ownerId);
    if (remembered) {
      approvalStore.setMode(conversationId, remembered);
      return unsubscribe;
    }
    const controller = new AbortController();
    const query = draft ? '' : `?conversation_id=${encodeURIComponent(conversationId)}`;
    fetch(`${API}/api/approvals/state${query}`, {
      signal: controller.signal,
    }).then(async (response) => {
      if (!response.ok) throw new Error(uiFormat('Load approval mode failed: {status}', { status: response.status }));
      const state = await response.json();
      if (!controller.signal.aborted && approvalStore.getMode(conversationId) === null) {
        approvalStore.setMode(conversationId, state.mode);
      }
    }).catch((err) => {
      if (!controller.signal.aborted) setError(err.message);
    });
    return () => { controller.abort(); unsubscribe(); };
  }, [API, conversationId, draft, ownerId, preferenceStorage]);

  async function changeMode(next) {
    if (!conversationId || !loaded || readOnly || disabled || next === mode || busy) return;
    // A draft has no server conversation yet, and creating one just to store a
    // mode would make the unsent draft show up in the sidebar. Keep the choice
    // on the draft id instead; the first send hands it to the real conversation
    // (see materializeDraftConversationForSend).
    if (draft) {
      approvalStore.setMode(conversationId, next);
      writeApprovalModePreference(preferenceStorage, ownerId, next);
      return;
    }
    const prev = mode;
    setError('');
    setMode(next);
    setBusy(true);
    try {
      const resp = await fetch(`${API}/api/approvals/mode`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: next, conversation_id: conversationId }),
      });
      if (!resp.ok) throw new Error(uiFormat('Set approval mode failed: {status}', { status: resp.status }));
      approvalStore.setMode(conversationId, next);
      // Remember the explicit pick for chats that do not exist yet.
      writeApprovalModePreference(preferenceStorage, ownerId, next);
    } catch (err) {
      setError(err.message);
      setMode(prev);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="approval-mode-picker">
      {loaded ? <ApprovalModeControl mode={mode} busy={busy}
        disabled={disabled || readOnly || busy || !conversationId} onChange={changeMode} />
        : <div className="approval-mode-segments" style={{ height: 30 }} aria-label={uiText("Loading approval mode")} aria-busy="true" />}
      {error ? <div className="approval-mode-error"><ErrorState variant="inline" detail={error} /></div> : null}
    </div>
  );
}

function ApprovalModeControl({ mode, disabled, busy, onChange }) {
  const { locale } = useUiLocale();
  const host = React.useRef(null);
  const instance = React.useRef(null);
  const latest = React.useRef(null);
  React.useLayoutEffect(() => {
    latest.current = { mode, disabled, onChange };
    instance.current?.update({ value: mode, disabled });
  }, [mode, disabled, onChange]);
  React.useLayoutEffect(() => {
    const control = createSegmentedControl(host.current, {
      segments: APPROVAL_MODE_OPTIONS.map(({ id, label }) => ({ value: id, label: '', ariaLabel: uiText(label) })),
      size: 'sm', value: latest.current.mode, disabled: latest.current.disabled,
      clickOnly: true, haptics: false, onChange: (next) => latest.current.onChange(next),
      trackColor: 'rgba(228, 222, 211, .12)', indicatorColor: '#eee3d5',
    });
    APPROVAL_MODE_OPTIONS.forEach(({ id }, index) => {
      for (const selected of [false, true]) {
        const icon = id === 'full' ? (selected ? 'unlocked' : 'locked') : id;
        const slot = control.icon(index, selected);
        slot.dataset.approvalIcon = icon;
        // Only bundled, reviewed SVG assets are rendered here.
        slot.innerHTML = APPROVAL_ICONS[icon];
      }
    });
    instance.current = control;
    return () => { instance.current = null; control.destroy(); };
  }, [locale]);
  return <div className="approval-mode-segments" ref={host} aria-label={uiText("Approval mode")} aria-busy={busy} />;
}

const APPROVAL_ICONS = {
  strict: requestApprovalIcon,
  smart: autoApprovalIcon,
  locked: fullAccessLockedIcon,
  unlocked: fullAccessUnlockedIcon,
};

export function ModelPicker({
  value,
  reasoningEffort,
  options = [],
  reasoningOptions: suppliedReasoningOptions = REASONING_EFFORT_OPTIONS,
  onChange,
  onReasoningChange,
  disabled,
  readOnly = false,
  loading = false,
  providerValue,
  providerOptions = [],
  onProviderChange,
}) {
  useRemainingUiLocale();
  useUiLocale();
  const [open, setOpen] = React.useState(false);
  const [menuOpen, setMenuOpen] = React.useState(false);
  const [activeSubmenu, setActiveSubmenu] = React.useState(null);
  const rootRef = React.useRef(null);
  const current = options.find((o) => o.id === value) || (value ? { id: value, label: value } : null);
  const currentProvider = providerOptions.find((o) => o.id === providerValue) || null;
  // A restored model ID is not selectable without its configured provider.
  const needsProviderSelection = !currentProvider && providerOptions.length > 0;
  const empty = providerOptions.length === 0;
  const providerSelectionLabel = providerValue ? 'Provider unavailable — select a provider' : 'Select a provider';
  const reasoningOptions = suppliedReasoningOptions;
  const currentReasoning = reasoningOptions.find((o) => o.id === (reasoningEffort ?? null)) || { id: reasoningEffort, label: reasoningEffort };
  const currentReasoningIndex = reasoningOptions.findIndex((o) => o.id === currentReasoning?.id);
  const reasoningRatio = Math.max(0, currentReasoningIndex) / Math.max(1, reasoningOptions.length - 1);
  const reasoningProgressOffset = 12 - (24 * reasoningRatio);
  const reasoningProgress = `calc(${reasoningRatio * 100}% ${reasoningProgressOffset < 0 ? '-' : '+'} ${Math.abs(reasoningProgressOffset)}px)`;
  const gaugeRotation = empty || needsProviderSelection ? null : reasoningGaugeRotation(reasoningEffort, suppliedReasoningOptions);
  const modelLabel = !currentProvider ? uiText('No model') : current?.label || uiText(loading ? 'Loading…' : 'Unavailable');
  const runConfigLabel = empty ? uiText('No model') : needsProviderSelection ? uiText(providerSelectionLabel) : `${value || modelLabel} · ${uiText(currentReasoning?.label || 'Unspecified')}`;
  const providerLabel = currentProvider ? currentProvider.label : providerSelectionLabel;

  React.useEffect(() => {
    if (!open) return undefined;
    function handleDocMouseDown(event) {
      if (rootRef.current && !rootRef.current.contains(event.target)) {
        setOpen(false);
        setMenuOpen(false);
        setActiveSubmenu(null);
      }
    }
    function handleKey(event) {
      if (event.key === 'Escape') {
        setOpen(false);
        setMenuOpen(false);
        setActiveSubmenu(null);
      }
    }
    document.addEventListener('mousedown', handleDocMouseDown);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleDocMouseDown);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  if (empty) {
    return <span className="model-picker-empty-chip"><AppIcon name="box" size={13} />{uiText("No model")}</span>;
  }

  const triggerButton = (
    <button
      type="button"
      className={`model-picker-trigger${needsProviderSelection ? ' is-provider-recovery' : ''}`}
      onClick={() => {
        if (disabled) return;
        setOpen((o) => {
          setMenuOpen(!o && needsProviderSelection);
          setActiveSubmenu(!o && needsProviderSelection ? remainingUiText("provider") : null);
          return !o;
        });
      }}
      disabled={disabled}
      aria-disabled={disabled ? 'true' : undefined}
      aria-readonly={readOnly ? 'true' : undefined}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-label={uiFormat('Run configuration, {name}', { name: runConfigLabel })}
    >
      {needsProviderSelection ? <span>{uiText("Select provider")}</span> : <svg className={`model-picker-gauge ${gaugeRotation === null ? 'is-unspecified' : ''}`} style={{ '--gauge-rotation': gaugeRotation === null ? undefined : `${gaugeRotation}deg` }} viewBox="0 0 24 24" aria-hidden="true">
        <path className="model-picker-gauge-arc" d="M3.34 19a10 10 0 1 1 17.32 0" />
        {gaugeRotation === null ? <circle cx="12" cy="14" r="1.8" fill="currentColor" /> : (
          <g className="model-picker-gauge-needle">
            <path className="model-picker-gauge-pointer" d="M10.9 13.4 12.6 15.1 18.65 7.35Z" />
            <circle cx="12" cy="14" r="1.8" />
          </g>
        )}
      </svg>}
    </button>
  );

  return (
    <div
      className={`model-picker run-config-picker ${open ? 'is-open' : ''} ${readOnly ? 'is-readonly' : ''}`}
      ref={rootRef}
    >
      <PortalTooltip text={open ? '' : runConfigLabel} position="above">
        {triggerButton}
      </PortalTooltip>
      {open && !menuOpen && !needsProviderSelection ? (
        <div className={`model-picker-quick thinking-${currentReasoning?.id || 'unknown'}`} role="dialog" aria-label={uiText("Thinking level")}>
          <button
            type="button"
            className="model-picker-quick-summary"
            onClick={() => { setMenuOpen(true); setActiveSubmenu(null); }}
            aria-label={uiText("Open agent and model settings")}
          >
            <ModelGlyph modelId={current?.id || value} className="model-picker-quick-glyph" />
            <span className="model-picker-quick-model">{modelLabel}</span>
            <strong>{uiText(currentReasoning?.label || 'Thinking')}</strong>
            <span className="model-picker-subcaret" aria-hidden="true" />
          </button>
          <div className={`model-picker-reasoning thinking-${currentReasoning?.id || 'unknown'}`} style={{ '--reasoning-progress': reasoningProgress }}>
            <input
              type="range"
              min="0"
              max={Math.max(0, reasoningOptions.length - 1)}
              step="1"
              value={Math.max(0, currentReasoningIndex)}
              disabled={disabled || readOnly}
              aria-label={uiText("Thinking level")}
              aria-valuetext={uiText(currentReasoning?.label || 'Thinking')}
              onChange={(event) => onReasoningChange?.(reasoningOptions[Number(event.target.value)]?.id)}
            />
            <span className="model-picker-reasoning-marks" aria-hidden="true">
              {reasoningOptions.map((option, index) => <i className={index === currentReasoningIndex ? 'is-active' : ''} key={option.id ?? 'unspecified'} />)}
            </span>
          </div>
        </div>
      ) : null}
      {open && (menuOpen || needsProviderSelection) ? (
        <div className={`model-picker-menu ${activeSubmenu ? 'has-flyout' : ''}`} role="menu">
          <div className="model-picker-submenu">
            {/* Agent 选择已经拆到输入框左侧的 AgentPicker；这里只留 provider 和 model。 */}
            <button
              type="button"
              role="menuitem"
              className={`model-picker-option model-picker-provider-option model-picker-submenu-entry ${activeSubmenu === 'provider' ? 'is-active' : ''}`}
              onMouseEnter={() => setActiveSubmenu('provider')}
              onFocus={() => setActiveSubmenu('provider')}
              onClick={() => setActiveSubmenu((currentOpen) => currentOpen === 'provider' ? null : remainingUiText("provider"))}
              aria-haspopup="listbox"
              aria-expanded={activeSubmenu === 'provider'}
            >
              <ProviderGlyph option={currentProvider} />
              <span className="model-picker-option-label">{providerLabel}</span>
              <ProviderAuthBadge label={providerAuthBadge(currentProvider?.provider, currentProvider?.authMode)} />
              <span className="model-picker-subcaret" aria-hidden="true" />
            </button>
            <button
              type="button"
              role="menuitem"
              className={`model-picker-option model-picker-submenu-entry ${activeSubmenu === 'model' ? 'is-active' : ''}`}
              disabled={needsProviderSelection}
              onMouseEnter={() => { if (!needsProviderSelection) setActiveSubmenu('model'); }}
              onFocus={() => setActiveSubmenu('model')}
              onClick={() => setActiveSubmenu((currentOpen) => currentOpen === 'model' ? null : remainingUiText("model"))}
              aria-haspopup="listbox"
              aria-expanded={activeSubmenu === 'model'}
            >
              <ModelGlyph modelId={value} />
              <span className="model-picker-option-label">{modelLabel}</span>
              <span className="model-picker-subcaret" aria-hidden="true" />
            </button>
            {activeSubmenu === 'provider' ? (
              <div className="model-picker-flyout model-picker-flyout-provider" role="listbox" aria-label={uiText('provider')}>
                <div className="model-picker-header">{uiText("Provider")}</div>
                <div className="model-picker-list">
                  {providerOptions.length === 0 ? (
                    <div className="model-picker-empty">{uiText("Configure LLM in Settings")}</div>
                  ) : providerOptions.map((opt) => {
                    const active = opt.id === currentProvider?.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        role="option"
                        aria-selected={active}
                        className={`model-picker-option model-picker-provider-option ${active ? 'is-active' : ''} ${readOnly ? 'is-readonly' : ''}`}
                        disabled={disabled || readOnly}
                        aria-disabled={disabled || readOnly ? 'true' : undefined}
                        onClick={() => { if (disabled || readOnly) return; onProviderChange?.(opt.id); }}
                      >
                        <ProviderGlyph option={opt} />
                        <span className="model-picker-option-label">{opt.label || opt.id}</span>
                        <ProviderAuthBadge label={providerAuthBadge(opt.provider, opt.authMode)} />
                        {active ? (
                          <span className="model-picker-check" aria-hidden="true">
                            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor"
                                 strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                              <polyline points="3.2,8.6 6.6,12 13,4.8" />
                            </svg>
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}
            {activeSubmenu === 'model' && !needsProviderSelection ? (
              <div className="model-picker-flyout model-picker-flyout-model" role="listbox" aria-label={uiText('model')}>
                <div className="model-picker-header">{uiText("Model")}</div>
                <div className="model-picker-list">
                  {/* A failed or pending catalog refresh stays silent: the last known list keeps
                      working and the next refresh happens on provider change or reopen. */}
                  {options.length === 0 ? (
                    <div className="model-picker-empty">{uiText("No models")}</div>
                  ) : options.map((opt) => {
                    const active = opt.id === value;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        role="option"
                        aria-selected={active}
                        className={`model-picker-option model-picker-model-option ${active ? 'is-active' : ''} ${readOnly ? 'is-readonly' : ''}`}
                        disabled={disabled || readOnly || loading}
                        aria-disabled={disabled || readOnly || loading ? 'true' : undefined}
                        onClick={() => { if (disabled || readOnly || loading) return; onChange(opt.id); }}
                      >
                        <ModelGlyph modelId={opt.id} />
                        <span className="model-picker-option-label">{opt.label}</span>
                        {active ? (
                          <span className="model-picker-check" aria-hidden="true">
                            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor"
                                 strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                              <polyline points="3.2,8.6 6.6,12 13,4.8" />
                            </svg>
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/**
 * 输入框左侧的 Agent 选择器，跟在审批权限图标右边。
 * 按钮和每一行都用 Settings 里配好的头像（本地偏好，没配过就是默认企鹅）。
 */
export function AgentPicker({
  value,
  options = [],
  onChange,
  disabled = false,
  readOnly = false,
  loading = false,
  error = '',
  onRetry,
  locked = false,
  lockedReason = '',
}) {
  useUiLocale();
  const [open, setOpen] = React.useState(false);
  const rootRef = React.useRef(null);
  const resolvedOptions = Array.isArray(options) ? options : [];
  const current = resolvedOptions.find((option) => option.id === value)
    || (value ? { id: value, label: value } : null)
    || resolvedOptions[0]
    || null;
  const changeDisabled = disabled || readOnly || loading || Boolean(error) || locked;
  const lockText = uiText(lockedReason || 'Cannot change agent for this conversation.');
  const label = current?.label || uiText('Agent');

  React.useEffect(() => {
    if (!open) return undefined;
    function handleDocMouseDown(event) {
      if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false);
    }
    function handleKey(event) {
      if (event.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', handleDocMouseDown);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleDocMouseDown);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  function choose(option) {
    if (changeDisabled || option.unavailable || option.id === current?.id) {
      setOpen(false);
      return;
    }
    onChange?.(option.id);
    setOpen(false);
  }

  return (
    <div className={`agent-picker ${open ? 'is-open' : ''} ${readOnly ? 'is-readonly' : ''}`} ref={rootRef}>
      <PortalTooltip text={open ? '' : (locked ? lockText : label)} position="above">
        <button
          type="button"
          className="agent-picker-trigger"
          onClick={() => { if (!disabled) setOpen((next) => !next); }}
          disabled={disabled}
          aria-disabled={disabled ? 'true' : undefined}
          aria-readonly={readOnly ? 'true' : undefined}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-label={`Agent, ${label}`}
        >
          {current ? <AgentAvatar agentId={current.id} size="list" /> : <span className="agent-picker-fallback" aria-hidden="true" />}
        </button>
      </PortalTooltip>
      {open ? (
        <div className="agent-picker-menu" role="listbox" aria-label={uiText("Agent")}>
          <div className="agent-picker-header">{uiText("Agent")}</div>
          <div className="agent-picker-list">
            {loading ? <LoadingState label={uiText("Loading agents")} role="status" /> : error ? (
              <ErrorState variant="inline" detail={error} onRetry={onRetry} />
            ) : resolvedOptions.length === 0 ? (
              <div className="agent-picker-empty">{uiText("No agents")}</div>
            ) : resolvedOptions.map((option) => {
              const active = option.id === current?.id;
              const blocked = changeDisabled || option.unavailable;
              return (
                <PortalTooltip key={option.id} text={locked ? lockText : ''} position="above">
                  <button
                    type="button"
                    role="option"
                    aria-selected={active}
                    aria-disabled={blocked ? 'true' : undefined}
                    disabled={blocked}
                    className={`agent-picker-option ${active ? 'is-active' : ''} ${blocked ? 'is-disabled' : ''}`}
                    onClick={() => choose(option)}
                  >
                    <AgentAvatar agentId={option.id} size="list" />
                    <span className="agent-picker-option-copy">
                      <span className="agent-picker-option-label">{option.label || option.id}</span>
                      {option.description ? <span className="agent-picker-option-desc">{option.description}</span> : null}
                    </span>
                    {active ? (
                      <span className="agent-picker-check" aria-hidden="true">
                        <svg viewBox="0 0 16 16" fill="none" stroke="currentColor"
                             strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                          <polyline points="3.2,8.6 6.6,12 13,4.8" />
                        </svg>
                      </span>
                    ) : null}
                  </button>
                </PortalTooltip>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}
