import { translate as remainingUiText, useLocale as useRemainingUiLocale } from '../../../shared/lib/locale.js';
import { translate as uiText, uiFormat, useLocale as useUiLocale } from '../../../shared/lib/locale.js';
import { SettingsGlassInput as Input } from './SettingsGlass.jsx';
import { Button } from '../../../shared/ui/settings-elements/ui/button.tsx';
import React from 'react';
import {
  ExternalLink,
  LoaderCircle,
} from 'lucide-react';
import { API_BASE } from '../../../shared/api/base.js';
import { ErrorState } from '../../../shared/ui/agent-elements/ErrorState.jsx';
import { normalizeReasoningEffort } from '../../../core/run-catalog.js';
import { apiFetch, parseResponseMessage } from '../../../shared/api/client.js';
import { getLlmProvider, LLM_OAUTH_UI_PROVIDERS, LLM_OAUTH_CALLBACK_PROVIDERS, SETTINGS_LLM_PROVIDER_OPTIONS, CUSTOM_LLM_PROTOCOL_OPTIONS } from '../../../core/provider-catalog.js';
import { SETTINGS_REASONING_OPTIONS, IMAGE_PROVIDER_IDS, formatAuthModeLabel, nextProviderDraft, uniqueModelChoices, customModelIds, llmModelCatalogPatch } from '../model/llm-settings.js';;
import {
  getSelectedLlmConfig,
  updateSelectedLlmConfig,
  llmEditorModelChoices,
  llmProviderRequestPayload,
} from '../model/settings-payload.js';
import { FieldRow, SecretKeyField, SettingsMenuSelect } from './SettingsPrimitives.jsx';
import { ProviderBrandMark } from '../../../shared/ui/ProviderIcon.jsx';
import { GlassTabs } from '../../../shared/ui/liquid-glass/glass-tabs';
import { SettingsGlassSelect } from './SettingsGlass.jsx';

const { useState, useEffect, useCallback, useMemo, useRef } = React;

export function LlmConfigEditor({ selectedId, draft, onDraftChange, readOnly = false, refreshModels = false, onToast }) {
  useRemainingUiLocale();
  useUiLocale();
  const config = getSelectedLlmConfig(draft, selectedId);
  const provider = getLlmProvider(config.provider);
  // Vision 是多条 provider 列表：每条都可独立编辑，启用状态由同一套开关控制。
  const isVisionProvider = (draft?.vision?.providers || []).some((item) => item.id === selectedId);
  const isImageProvider = (draft?.image?.providers || []).some((item) => item.id === selectedId);
  const isCompactProvider = (draft?.compact?.providers || []).some(item => item.id === selectedId);
  const effortOptions = SETTINGS_REASONING_OPTIONS;
  const showEffort = !isVisionProvider && !isImageProvider && selectedId !== 'embedding';
  const [modelChoices, setModelChoices] = useState(() => llmEditorModelChoices(config));
  const [oauthStartError, setOauthStartError] = useState('');
  const [oauthStartPending, setOauthStartPending] = useState(false);
  const [oauthFlowId, setOauthFlowId] = useState('');
  const [oauthFlowStatus, setOauthFlowStatus] = useState('idle');
  const [oauthFlowMessage, setOauthFlowMessage] = useState('');
  const [modelCatalogError, setModelCatalogError] = useState('');
  const disabled = readOnly || (selectedId === 'embedding' && !draft.embedding?.enabled);
  const showProviderNameField = config.provider === 'custom';
  const providerAuthModes = isImageProvider
    ? provider.authModes.filter((mode) => mode !== 'oauth')
    : provider.authModes;
  const showAuthModeField = providerAuthModes.length > 1;
  const showApiKeyField = config.auth_mode === 'api_key';
  const showOAuthFields = !isImageProvider && config.auth_mode === 'oauth' && LLM_OAUTH_UI_PROVIDERS.has(config.provider);
  const showOAuthCallbackLogin = showOAuthFields && LLM_OAUTH_CALLBACK_PROVIDERS.has(config.provider);
  const oauthFlowPending = oauthStartPending || oauthFlowStatus === 'pending' || oauthFlowStatus === 'exchanging';
  const oauthModelCatalogReady = Boolean(config.oauth_configured);
  const showBaseUrlField = config.provider === 'custom';
  const update = useCallback(
    (patch) => updateSelectedLlmConfig(onDraftChange, selectedId, patch),
    [onDraftChange, selectedId],
  );
  const configRef = useRef(config);
  const oauthStartInFlightRef = useRef(false);
  configRef.current = config;
  const configuredModel = config.model;
  const configuredModelOptions = config.model_options;
  const configuredCustomModelIds = config.custom_model_ids;
  const configuredCustomModelIdsKey = JSON.stringify(customModelIds(config));
  const configuredProvider = config.provider;
  const localModelChoices = useMemo(
    () => llmEditorModelChoices({
      model: configuredModel,
      model_options: configuredModelOptions,
      custom_model_ids: configuredCustomModelIds,
      provider: configuredProvider,
    }),
    [configuredModel, configuredModelOptions, configuredCustomModelIds, configuredProvider],
  );
  const changeProvider = (providerId) => {
    const next = nextProviderDraft(providerId, config);
    setOauthStartError('');
    setOauthFlowId('');
    setOauthFlowStatus('idle');
    setOauthFlowMessage('');
    setModelCatalogError('');
    update({
      ...next,
      enabled: config.enabled,
      mode: config.mode || 'auto',
      reasoning_effort: normalizeReasoningEffort(config.reasoning_effort),
      ...(isCompactProvider ? { thinking: 'auto' } : {}),
    });
  };
  const startOAuthLogin = async () => {
    if (disabled || readOnly || !showOAuthFields || oauthStartInFlightRef.current) {
      return;
    }
    oauthStartInFlightRef.current = true;
    setOauthStartPending(true);
    setOauthStartError('');
    try {
      const response = await apiFetch(`${API_BASE}/api/llm/oauth/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: config.provider }),
      }, { json: false });
      if (!response.ok) {
        throw new Error(await parseResponseMessage(response, uiFormat('OAuth start failed ({status})', { status: response.status })));
      }
      const payload = await response.json();
      if (!payload?.auth_url) {
        throw new Error('OAuth start response did not include auth_url.');
      }
      if (!payload.flow_id) {
        throw new Error(uiFormat('{name} OAuth did not start an automatic callback session.', { name: provider.label }));
      }
      setOauthFlowId(payload.flow_id);
      setOauthFlowStatus(payload.status || 'pending');
      setOauthFlowMessage('Complete sign-in in your browser. This page will update automatically.');
      update({
        oauth_auth_url: '',
        oauth_code: '',
        oauth_verifier: '',
        oauth_state: '',
      });
      if ((payload.status || 'pending') === 'pending') {
        window.open(payload.auth_url, '_blank', 'noopener,noreferrer');
      }
    } catch (error) {
      setOauthStartError(String(error?.message || error));
      onToast?.('error', String(error?.message || error));
    } finally {
      oauthStartInFlightRef.current = false;
      setOauthStartPending(false);
    }
  };

  useEffect(() => {
    setModelChoices(localModelChoices);
  }, [localModelChoices]);

  useEffect(() => {
    if (!showOAuthCallbackLogin || !oauthFlowId || !['pending', 'exchanging'].includes(oauthFlowStatus)) {
      return undefined;
    }
    let cancelled = false;
    let timer = 0;
    const poll = async () => {
      try {
        const response = await apiFetch(`${API_BASE}/api/llm/oauth/status/${encodeURIComponent(oauthFlowId)}`, {
          method: 'GET',
        }, { json: false });
        if (!response.ok) {
          throw new Error(await parseResponseMessage(response, uiFormat('OAuth status failed ({status})', { status: response.status })));
        }
        const payload = await response.json();
        if (cancelled) return;
        const status = String(payload?.status || 'pending');
        setOauthFlowStatus(status);
        setOauthFlowMessage(String(payload?.message || ''));
        if (status === 'success') {
          setOauthStartError('');
          onToast?.('success', uiFormat('Connected to {name}', { name: provider.label }));
          updateSelectedLlmConfig(onDraftChange, selectedId, {
            oauth_configured: true,
            oauth_auth_url: '',
            oauth_code: '',
            oauth_verifier: '',
            oauth_state: '',
          });
          return;
        }
        if (status === 'error') {
          setOauthStartError(String(payload?.message || 'OAuth login failed. Start again.'));
          onToast?.('error', String(payload?.message || 'OAuth login failed. Start again.'));
          return;
        }
        timer = window.setTimeout(poll, 800);
      } catch (error) {
        if (cancelled) return;
        setOauthFlowStatus('error');
        setOauthStartError(String(error?.message || error));
        onToast?.('error', String(error?.message || error));
      }
    };
    timer = window.setTimeout(poll, 500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [showOAuthCallbackLogin, oauthFlowId, oauthFlowStatus, onDraftChange, selectedId, onToast, provider.label]);

  useEffect(() => {
    if (!refreshModels || disabled) return undefined;
    if (config.auth_mode === 'oauth' && !oauthModelCatalogReady) return undefined;
    if (config.auth_mode === 'api_key' && config.provider !== 'ollama' && !config.api_key && !config.api_key_configured) return undefined;
    if (config.provider === 'custom' && !config.base_url) return undefined;
    let cancelled = false;
    const currentConfig = configRef.current;
    const timer = window.setTimeout(() => {
      setModelCatalogError('');
      const payload = llmProviderRequestPayload(currentConfig, { includeSecret: true, includeOAuth: true, refresh: true });
      apiFetch(`${API_BASE}/api/llm/models`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }, { json: false })
        .then(async (response) => {
          if (response.ok) return response.json();
          throw new Error(await parseResponseMessage(response, uiFormat('Model catalog request failed ({status})', { status: response.status })));
        })
        .then((catalog) => {
          if (cancelled || !catalog) return;
          const remoteChoices = Array.isArray(catalog.models) ? catalog.models : [];
          const oauthPatch = catalog.oauth_saved ? {
            oauth_configured: true,
            oauth_code: '',
          } : {};
          // Refresh discovery only; the latest draft owns manual additions and
          // the default selection (including edits made while fetching).
          const latestConfig = configRef.current;
          if (remoteChoices.length) {
            const { choices, ...patch } = llmModelCatalogPatch(latestConfig, catalog);
            setModelCatalogError('');
            setModelChoices(choices);
            update(patch);
            return;
          }
          setModelChoices(llmEditorModelChoices(latestConfig));
          if (catalog.oauth_saved) update(oauthPatch);
        })
        .catch((error) => {
          if (!cancelled) {
            setModelChoices(llmEditorModelChoices(configRef.current));
            setModelCatalogError(String(error?.message || error));
          }
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    config.provider,
    config.auth_mode,
    config.custom_provider,
    config.name,
    config.base_url,
    config.protocol,
    config.api_key,
    config.api_key_configured,
    oauthModelCatalogReady,
    configuredCustomModelIdsKey,
    disabled,
    refreshModels,
    update,
  ]);

  return (
    <div className="settings-editor-form settings-llm-form">
      <FieldRow label={uiText("Provider")}>
        <SettingsMenuSelect
          value={config.provider}
          options={(isImageProvider
            ? SETTINGS_LLM_PROVIDER_OPTIONS.filter((item) => IMAGE_PROVIDER_IDS.includes(item.id))
            : SETTINGS_LLM_PROVIDER_OPTIONS).map((item) => ({ id: item.id, label: item.label }))}
          onChange={changeProvider}
          disabled={disabled}
          label={uiText('Provider')}
        />
      </FieldRow>
      {showProviderNameField && (
        <FieldRow label={uiText("Provider Name")}>
          <Input
            value={config.name || config.custom_provider || ''}
            onChange={(event) => update({ name: event.target.value, custom_provider: event.target.value })}
            disabled={readOnly}
            placeholder={uiText("Custom provider name")}
          />
        </FieldRow>
      )}
      {config.provider === 'custom' && !isImageProvider && selectedId !== 'embedding' && (
        <FieldRow label={uiText("API Protocol")}>
          <SettingsMenuSelect
            value={config.protocol || 'openai'}
            options={CUSTOM_LLM_PROTOCOL_OPTIONS}
            onChange={(protocol) => {
              setModelCatalogError('');
              update({ protocol, model_options: [] });
            }}
            disabled={disabled}
          />
        </FieldRow>
      )}
      {showAuthModeField && (
      <FieldRow label={uiText("Auth Mode")}>
        <SettingsMenuSelect
          value={config.auth_mode}
          options={providerAuthModes.map((mode) => ({ id: mode, label: formatAuthModeLabel(mode) }))}
          onChange={(authMode) => {
            setOauthStartError('');
            setOauthFlowId('');
            setOauthFlowStatus('idle');
            setOauthFlowMessage('');
            setModelCatalogError('');
            update({
              auth_mode: authMode,
              oauth_auth_url: '',
              oauth_code: '',
              oauth_state: '',
              oauth_verifier: '',
              oauth_configured: false,
              model_options: [],
            });
          }}
          disabled={disabled}
          label={uiText('Auth Mode')}
          header="auth mode"
        />
      </FieldRow>
      )}
      {showApiKeyField && (
        <FieldRow label={uiText("API Key")}>
          <SecretKeyField
            value={config.api_key || ''}
            onChange={(event) => update({ api_key: event.target.value })}
            disabled={disabled}
            configured={Boolean(config.api_key_configured)}
            placeholder={config.provider === 'custom' ? uiText("API key") : `${provider.label} ${uiText('API key')}`}
          />
        </FieldRow>
      )}
      {showOAuthCallbackLogin && (
        <FieldRow
          label="OAuth"

        >
          <div className="settings-oauth-connect">
            <Button
              type="button"
              variant="outline"
              className="settings-oauth-connect-button"
              disabled={disabled || oauthFlowPending}
              onClick={() => { void startOAuthLogin(); }}
            >
              {oauthFlowPending
                ? <LoaderCircle size={15} className="settings-oauth-spinner" aria-hidden="true" />
                : <ExternalLink size={15} aria-hidden="true" />}
              {oauthFlowPending
                ? uiText("Waiting for sign-in...")
                : (config.oauth_configured ? uiFormat('Reconnect {name}', { name: provider.label }) : uiFormat('Connect {name}', { name: provider.label }))}
            </Button>
            {!oauthStartError && oauthFlowPending ? (
              <div className="settings-oauth-message" role="status" aria-live="polite">
                {uiText(oauthFlowMessage || 'Waiting for browser authorization.')}
              </div>
            ) : null}
            {!oauthStartError && !oauthFlowPending ? (
              <div className="settings-oauth-message" role="status" aria-live="polite">
                {config.oauth_configured ? uiFormat('Connected to {name}', { name: provider.label }) : uiFormat('Not connected to {name}', { name: provider.label })}
              </div>
            ) : null}
          </div>
        </FieldRow>
      )}
      {showBaseUrlField && (
      <FieldRow label={uiText("Base URL")}>
        <Input
          value={config.base_url || ''}
          onChange={(event) => update({ base_url: event.target.value })}
          disabled={disabled}
          placeholder={provider.baseUrl || 'https://example.com/v1'}
        />
      </FieldRow>
      )}
      <FieldRow label={uiText('Default model')}>
        <SettingsGlassSelect label={uiText('Default model')} placeholder={uiText('Select')} value={config.model || ''} disabled={disabled} searchable searchLabel={uiText('Search models')}
          icon={<ProviderBrandMark provider={config.provider} name={config.name || provider.label} modelId={config.model} />}
          options={uniqueModelChoices(modelChoices, config.model).map(model => ({ id: model.id, label: model.label }))}
          onChange={model => { if (!disabled) update({ model }); }} />
      </FieldRow>
        <FieldRow label={uiText("Model ID")}>
          <Input
            value={config.model || ''}
            onChange={event => update({ model: event.target.value })}
            disabled={disabled}
            placeholder={provider.defaultModel || uiText("Enter a model ID")}
          />
        </FieldRow>
        {modelCatalogError && <ErrorState variant="inline" detail={uiText(modelCatalogError)} />}
        {showEffort && <div className="settings-reasoning-glass"><span className="settings-field-label">{uiText('Reasoning effort')}</span><fieldset disabled={disabled} className="settings-reasoning-fieldset"><GlassTabs aria-label={uiText('Reasoning effort')} className="settings-glass-tabs" value={normalizeReasoningEffort(config.reasoning_effort)} options={effortOptions.map(item => ({ value: item.id, label: item.id === 'medium' ? remainingUiText('Med') : item.id === 'xhigh' ? remainingUiText('XHigh') : uiText(`${item.id[0].toUpperCase()}${item.id.slice(1)}`) }))} onValueChange={reasoning_effort => { if (!disabled) update({ reasoning_effort, ...(isCompactProvider ? { thinking: 'auto' } : {}) }); }} /></fieldset></div>}
    </div>
  );
}
