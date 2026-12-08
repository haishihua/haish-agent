import { translate as uiText, uiFormat } from '../shared/lib/locale.js';
import { workflowNodeRuntimeConfig } from './node-runtime-config.js';
import { migrateExecutionRoute } from './execution-identity.js';

export function executionConfigError({ executionMode = 'chat', provider, legacyProvider, modelId, workflow, nodeRuntimeConfigs = {}, providerOptions = [] }) {
  function routeError(route, label) {
    if (route.llm_config_id && route.provider && route.llm_config_id !== route.provider) return uiFormat('{label}: conflicting model configuration identities.', { label });
    route = migrateExecutionRoute(route, providerOptions);
    const selected = String(route.llm_config_id || '').trim();
    if (!selected || selected.toLowerCase() === 'auto') return uiFormat('{label}: select a saved model configuration before sending.', { label });
    if (providerOptions.filter((item) => item.id === selected).length !== 1) return uiFormat('{label}: the selected configuration is unavailable. Select a saved configuration.', { label });
    if (!String(route.model_id || '').trim() || String(route.model_id).trim().toLowerCase() === 'auto') return uiFormat('{label}: select a concrete model before sending.', { label });
    return '';
  }
  if (executionMode === 'chat') return routeError({ llm_config_id: provider, provider: legacyProvider, model_id: modelId }, uiText('Chat'));
  if (!workflow?.nodes?.length) return uiText('Select an available Workflow before sending.');
  const taskDefaults = { requestedProvider: provider, requestedModelId: modelId };
  const agentRoutes = new Map(workflow.nodes.filter((node) => node.type === 'agent').map((node) => [
    node.id, workflowNodeRuntimeConfig(node, taskDefaults, nodeRuntimeConfigs, true, providerOptions),
  ]));
  // Validate effective node routes below, not unused task-level defaults.
  let modelNodes = 0;
  for (const node of workflow.nodes) {
    if (node.type === 'agent') {
      modelNodes += 1;
      const route = agentRoutes.get(node.id);
      const error = routeError(route, uiFormat('Node {name}', { name: node.label || node.id }));
      if (error) return error;
    } else if (node.type === 'llm') {
      modelNodes += 1;
      const label = uiFormat('Node {name}', { name: node.label || node.id });
      const inherited = node.runtime_config_from ? agentRoutes.get(node.runtime_config_from) : null;
      if (node.runtime_config_from && !inherited) return uiFormat('{label}: requires the configured route of agent node {name}.', { label, name: node.runtime_config_from });
      const base = inherited || { llm_config_id: provider, model_id: modelId };
      const declared = node.llm_config_id || node.provider
        ? { llm_config_id: node.llm_config_id, provider: node.provider, model_id: node.model }
        : { ...base, ...(node.model ? { model_id: node.model } : {}) };
      const override = nodeRuntimeConfigs[node.id] || {};
      const effective = override.llm_config_id || override.provider ? override : { ...declared, ...override };
      const error = routeError(effective, label);
      if (error) return error;
    }
  }
  return modelNodes ? '' : routeError({ llm_config_id: provider, model_id: modelId }, uiText('Workflow'));
}
