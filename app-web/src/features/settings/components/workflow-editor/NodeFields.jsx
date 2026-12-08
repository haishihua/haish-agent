import { translate as uiText, useLocale as useUiLocale } from '../../../../shared/lib/locale.js';
import React from 'react';
import { AppIcon } from '../../../../shared/ui/AppIcon.jsx';
import {
  reconcileWorkflowParameterTemplate,
  workflowArgumentsText,
  workflowParameterEntries,
  workflowSchemaFields,
  workflowTemplateWithParameterAliases,
} from '../../../../core/workflow-catalog.js';
import { WorkflowDetailSection, WorkflowDetailSelect } from '../WorkflowNodeDetails.jsx';
import {
  WorkflowOutputContract,
  WorkflowParameterEditor,
  WorkflowSchemaList,
  WorkflowTemplateTextarea,
} from '../WorkflowFormControls.jsx';
import { WorkflowAgentDetails } from '../WorkflowAgentDetails.jsx';
import { OutputNodeFields } from './OutputNodeFields.jsx';

export function NodeFields({ selectedNode, workflowInputSchema, agentOptions, toolOptions, availableVariables, isEditable, updateNode }) {
  useUiLocale();
  const renderNodeFields = () => {
    if (!selectedNode) return null;
    if (selectedNode.type === 'start') {
      return (
        <>
          <WorkflowSchemaList
            title={uiText("Inputs")}
            fields={workflowSchemaFields(selectedNode.input_schema || workflowInputSchema)}
          />
          <WorkflowOutputContract node={selectedNode} />
        </>
      );
    }
    const parameterEntries = workflowParameterEntries(selectedNode.parameters);
    const renderInputParameters = (templateKey, templateValue, children) => (
      <WorkflowParameterEditor
        key={selectedNode.id}
        parameters={parameterEntries}
        variables={availableVariables}
        disabled={!isEditable}
        onChange={(parameters) => updateNode(selectedNode.id, {
          parameters,
          [templateKey]: reconcileWorkflowParameterTemplate(
            templateValue,
            parameterEntries,
            parameters,
          ),
        })}
      >
        {children}
      </WorkflowParameterEditor>
    );
    if (selectedNode.type === 'agent') {
      return <WorkflowAgentDetails key={selectedNode.id} node={selectedNode} agentOptions={agentOptions}
        variables={availableVariables} disabled={!isEditable}
        onChange={(patch) => updateNode(selectedNode.id, patch)} />;
    }
    if (selectedNode.type === 'llm') {
      const prompt = selectedNode.prompt || '{{input.message}}';
      return (
        <>
          {renderInputParameters('prompt', prompt, (
            <WorkflowTemplateTextarea
              title={uiText("Prompt")}
              value={workflowArgumentsText(workflowTemplateWithParameterAliases(prompt, parameterEntries))}
              disabled={!isEditable}
              rows={6}
              showVariables={false}
              embedded
              onChange={(value) => updateNode(selectedNode.id, {
                prompt: workflowTemplateWithParameterAliases(value, parameterEntries),
              })}
            />
          ))}
          <WorkflowDetailSelect label={uiText("Response type")} icon="format"
            value={selectedNode.response_format || 'text'}
            options={[
              { id: 'text', label: uiText("Text") },
              { id: 'json_object', label: uiText("Structured JSON") },
            ]}
            onChange={(response_format) => updateNode(selectedNode.id, { response_format })}
            disabled={!isEditable}
          />
          <WorkflowOutputContract node={selectedNode} />
        </>
      );
    }
    if (selectedNode.type === 'tool') {
      const argumentsValue = selectedNode.arguments ?? { query: '{{input.message}}' };
      return (
        <>
          <WorkflowDetailSelect
            label={uiText("Tool name")}
            value={selectedNode.tool_name || ''}
            options={toolOptions}
            onChange={(tool_name) => updateNode(selectedNode.id, { tool_name })}
            disabled={!isEditable}
            placeholder={uiText("Select a tool")}
          />
          {renderInputParameters('arguments', argumentsValue, (
            <WorkflowTemplateTextarea
              title={uiText("Arguments JSON")}
              hint={uiText("Objects and arrays render variables recursively.")}
              value={workflowArgumentsText(workflowTemplateWithParameterAliases(argumentsValue, parameterEntries))}
              disabled={!isEditable}
              rows={6}
              showVariables={false}
              embedded
              onChange={(value) => updateNode(selectedNode.id, {
                arguments: workflowTemplateWithParameterAliases(value, parameterEntries),
              })}
            />
          ))}
          <WorkflowOutputContract node={selectedNode} />
        </>
      );
    }
    if (selectedNode.type === 'condition') {
      const expression = selectedNode.expression || '';
      return (
        <>
          <WorkflowDetailSection title={uiText("Condition")} icon="workflow-condition" className="workflow-control-section">
            <div className="workflow-control-fields">
              <WorkflowTemplateTextarea
                title={uiText("Expression")}
                hint={uiText("Supports equals, not equals, contains, exists, and truthiness.")}
                value={workflowTemplateWithParameterAliases(expression, parameterEntries)}
                variables={availableVariables}
                disabled={!isEditable}
                rows={3}
                compact
                placeholder="{{nodes.worker.success}} == true"
                onChange={(value) => updateNode(selectedNode.id, {
                  expression: workflowTemplateWithParameterAliases(value, parameterEntries),
                })}
              />
            </div>
          </WorkflowDetailSection>
          {parameterEntries.length ? renderInputParameters('expression', expression, null) : null}
        </>
      );
    }
    if (selectedNode.type === 'human_approval') {
      const approvalInput = selectedNode.input && typeof selectedNode.input === 'object' && !Array.isArray(selectedNode.input)
        ? selectedNode.input
        : {};
      return (
        <>
          <WorkflowDetailSection title={uiText("Approval request")} icon="workflow-approval" className="workflow-control-section">
          <div className="workflow-control-fields">
          <div className="workflow-control-field">
            <label className="workflow-control-label" htmlFor={`workflow-approval-title-${selectedNode.id}`}>{uiText("Approval title")}</label>
            <input
              id={`workflow-approval-title-${selectedNode.id}`}
              aria-label={uiText("Approval title")}
              value={approvalInput.title || ''}
              disabled={!isEditable}
              placeholder={selectedNode.label || uiText("Approval required")}
              onChange={(event) => updateNode(selectedNode.id, {
                input: { ...approvalInput, title: event.target.value },
              })}
            />
          </div>
          <WorkflowTemplateTextarea
            title={uiText("Review content")}
            hint={uiText("Content the user must approve or reject.")}
            value={approvalInput.summaryText || ''}
            variables={availableVariables}
            disabled={!isEditable}
            rows={4}
            compact
            placeholder={uiText("Select or describe the upstream result to review")}
            onChange={(summaryText) => updateNode(selectedNode.id, {
              input: { ...approvalInput, summaryText },
            })}
          />
          </div>
          </WorkflowDetailSection>
        </>
      );
    }
    if (selectedNode.type === 'loop') {
      const unlimited = selectedNode.max_loops === null;
      return (
        <>
          <WorkflowDetailSection title={uiText("Retry policy")} icon="workflow-loop">
          <div className="workflow-detail-fields workflow-retry-policy">
            <WorkflowDetailSelect label={uiText("Rerun limit")} icon="retry"
              value={unlimited ? 'unlimited' : 'limited'}
              options={[
                { id: 'limited', label: uiText("Limited") },
                { id: 'unlimited', label: uiText("Unlimited") },
              ]}
              disabled={!isEditable}
              onChange={(value) => updateNode(selectedNode.id, {
                max_loops: value === 'unlimited' ? null : 3,
              })}
            />
          {!unlimited ? (
            <div className="workflow-detail-select settings-field">
              <label className="workflow-detail-select-label" htmlFor={`workflow-max-reruns-${selectedNode.id}`}>
                <AppIcon name="database" size={16} /><span className="workflow-detail-select-text">{uiText("Maximum reruns")}</span>
              </label>
              <div className="workflow-detail-select-value">
              {!isEditable ? <span className="workflow-detail-select-static">{selectedNode.max_loops || 3}</span> : <input
                id={`workflow-max-reruns-${selectedNode.id}`}
                type="number"
                min="1"
                step="1"
                value={selectedNode.max_loops || 3}
                disabled={!isEditable}
                onChange={(event) => updateNode(selectedNode.id, {
                  max_loops: Math.max(1, Number.parseInt(event.target.value || '1', 10)),
                })}
              />
              }
              </div>
            </div>
          ) : null}
          </div>
          </WorkflowDetailSection>
        </>
      );
    }
    if (selectedNode.type === 'output') {
      return (
        <OutputNodeFields
          selectedNode={selectedNode}
          availableVariables={availableVariables}
          isEditable={isEditable}
          updateNode={updateNode}
        />
      );
    }
    return null;
  };
  return <>{renderNodeFields()}</>;
}
