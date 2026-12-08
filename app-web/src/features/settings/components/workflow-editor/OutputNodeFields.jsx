import { translate as uiText, useLocale as useUiLocale } from '../../../../shared/lib/locale.js';
import React from 'react';
import { ErrorState } from '../../../../shared/ui/agent-elements/ErrorState.jsx';
import { AppIcon } from '../../../../shared/ui/AppIcon.jsx';
import {
  buildWorkflowOutputPatch,
  workflowOutputMappingEntries,
  workflowVariableTypeForValue,
} from '../../../../core/workflow-catalog.js';
import { SettingsMenuSelect } from '../SettingsPrimitives.jsx';
import { WorkflowDetailSection, WorkflowDetailSelect } from '../WorkflowNodeDetails.jsx';
import { WorkflowTemplateTextarea, WorkflowVariableSelect } from '../WorkflowFormControls.jsx';

// output 节点的属性面板：文本 / 结构化 JSON 两种回包形态，映射表按行编辑。
export function OutputNodeFields({ selectedNode, availableVariables, isEditable, updateNode }) {
  useUiLocale();
  const outputMode = selectedNode.output_mode || (selectedNode.output_mapping ? 'json_object' : 'text');
  const outputEntries = workflowOutputMappingEntries(selectedNode);
  const [fieldError, setFieldError] = React.useState('');
  const mappingDrafts = React.useRef(new Map());
  const updateOutputEntries = (entries) => {
    const keys = entries.map((entry) => String(entry.key || '').trim());
    if (keys.some((key) => !key) || new Set(keys).size !== keys.length) {
      setFieldError('Field names must be non-empty and unique. Existing mappings were preserved.');
      return;
    }
    setFieldError('');
    mappingDrafts.current.set(selectedNode.id, entries);
    updateNode(selectedNode.id, buildWorkflowOutputPatch(entries));
  };
  return (
    <>
        <WorkflowDetailSelect label={uiText("Response type")} icon="format"
          value={outputMode}
          options={[
            { id: 'text', label: uiText("Text") },
            { id: 'json_object', label: uiText("Structured JSON") },
          ]}
          onChange={(mode) => {
            if (mode === 'json_object') {
              updateNode(selectedNode.id, buildWorkflowOutputPatch(mappingDrafts.current.get(selectedNode.id) || outputEntries));
              return;
            }
            mappingDrafts.current.set(selectedNode.id, outputEntries);
            updateNode(selectedNode.id, {
              output_mode: 'text',
              output: selectedNode.output || outputEntries[0]?.value || '{{input.message}}',
              output_mapping: undefined,
            });
          }}
          disabled={!isEditable}
        />
      {outputMode === 'json_object' ? (
        <WorkflowDetailSection key={selectedNode.id} title={uiText("Outputs")} icon="git-branch" collapsible
          className="workflow-output-mapping workflow-detail-mapping"
          action={isEditable ? (
              <button
                type="button"
                className="workflow-json-add"
                onClick={() => updateOutputEntries([
                  ...outputEntries,
                  { key: (() => { let n = outputEntries.length + 1; while (outputEntries.some((entry) => entry.key === `field_${n}`)) n += 1; return `field_${n}`; })(), value: '', type: 'string' },
                ])}
              >
                <AppIcon name="plus" size={14} />{uiText("Add Field")}
              </button>
            ) : null}>
          {fieldError ? <ErrorState variant="inline" detail={uiText(fieldError)} /> : null}
          <div className="workflow-output-mapping-table" aria-label={uiText('output')}>
            <div className="workflow-output-mapping-row is-header">
              <span>{uiText("Name")}</span>
              <span>{uiText("Type")}</span>
              <span>{uiText("Value")}</span>
              <span className="workflow-output-mapping-action-col" aria-hidden="true" />
            </div>
            {outputEntries.map((entry, index) => (
              <div className="workflow-output-mapping-row" key={index}>
                <input
                  className="workflow-output-mapping-name"
                  aria-label={uiText("Output field name")}
                  value={entry.key}
                  disabled={!isEditable}
                  placeholder={uiText("field name")}
                  onChange={(event) => {
                    const key = event.target.value;
                    const next = outputEntries.map((item, itemIndex) => (
                      itemIndex === index ? { ...item, key } : item
                    ));
                    updateOutputEntries(next);
                  }}
                />
                <SettingsMenuSelect
                  className="workflow-menu-select workflow-output-mapping-type"
                  value={entry.type || 'any'}
                  options={[
                    { id: 'string', label: 'string' },
                    { id: 'number', label: 'number' },
                    { id: 'boolean', label: 'boolean' },
                    { id: 'object', label: 'object' },
                    { id: 'array', label: 'array' },
                    { id: 'any', label: 'any' },
                  ]}
                  disabled={!isEditable}
                  onChange={(type) => {
                    const next = outputEntries.map((item, itemIndex) => (
                      itemIndex === index ? { ...item, type } : item
                    ));
                    updateOutputEntries(next);
                  }}
                />
                <div className="workflow-output-mapping-value">
                  <WorkflowVariableSelect
                    value={entry.value}
                    variables={availableVariables}
                    disabled={!isEditable}
                    onChange={(value) => {
                      const nextType = workflowVariableTypeForValue(value, availableVariables);
                      const next = outputEntries.map((item, itemIndex) => (
                        itemIndex === index
                          ? { ...item, value, type: nextType === 'any' ? (item.type || 'any') : nextType }
                          : item
                      ));
                      updateOutputEntries(next);
                    }}
                  />
                </div>
                {isEditable ? (
                  <button
                    type="button"
                    className="workflow-json-delete workflow-output-mapping-delete"
                    aria-label={`${uiText('Delete')} ${entry.key || uiText('Field')}`}
                    onClick={() => updateOutputEntries(outputEntries.filter((_, itemIndex) => itemIndex !== index))}
                  >
                    <AppIcon name="delete" size={14} />
                  </button>
                ) : (
                  <span className="workflow-output-mapping-action-col" aria-hidden="true" />
                )}
              </div>
            ))}
          </div>
        </WorkflowDetailSection>
      ) : (
        <WorkflowDetailSection key={selectedNode.id} title={uiText("Outputs")} icon="git-branch" collapsible>
          <WorkflowTemplateTextarea
            title={uiText("Final text")}
            unframed
            value={selectedNode.output || '{{input.message}}'}
            variables={availableVariables}
            disabled={!isEditable}
            rows={6}
            onChange={(output) => updateNode(selectedNode.id, { output_mode: 'text', output })}
          />
        </WorkflowDetailSection>
      )}
    </>
  );
}
