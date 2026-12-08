import { translate as uiText, uiFormat, useLocale as useUiLocale } from '../../../shared/lib/locale.js';
import React from 'react';
import {
  workflowOutputFields,
  workflowParameterEntries,
  workflowTemplateVariablePath,
  sanitizeWorkflowTemplateValue,
  workflowTokenRangeAt,
  workflowVariableTypeForValue,
} from '../../../core/workflow-catalog.js';
import { WorkflowDetailSection, WorkflowDetailFields, workflowDetailFieldIcon } from './WorkflowNodeDetails.jsx';
import { AppIcon } from '../../../shared/ui/AppIcon.jsx';
import { PortalTooltip } from '../../../shared/ui/PortalTooltip.jsx';
import { SettingsMenuSelect } from './SettingsPrimitives.jsx';

const { useRef } = React;

function WorkflowVariablePicker({ variables, onInsert, disabled = false, hint = '' }) {
  useUiLocale();
  if (disabled || !variables?.length) return null;
  const options = variables.map((item) => ({
    id: item.path,
    label: item.label || item.path,
  }));
  const tip = String(hint || '').trim();
  const labelNode = tip ? (
    <PortalTooltip text={tip} position="above" multiline>
      <span className="settings-field-label has-hint" tabIndex={0}>{uiText("use data from")}</span>
    </PortalTooltip>
  ) : (
    <span>{uiText("use data from")}</span>
  );
  return (
    <div className="settings-field workflow-variable-panel">
      {labelNode}
      <SettingsMenuSelect
        className="workflow-menu-select"
        value=""
        options={options}
        disabled={disabled}
        placeholder={uiText("insert data...")}
        onChange={(path) => {
          if (path) onInsert(path);
        }}
      />
    </div>
  );
}

export function WorkflowVariableSelect({ variables, value, onChange, disabled = false }) {
  useUiLocale();
  const selectedPath = workflowTemplateVariablePath(value);
  const hasSelected = selectedPath && variables.some((item) => item.path === selectedPath);
  const options = [
    ...(!hasSelected && selectedPath ? [{ id: selectedPath, label: selectedPath }] : []),
    ...variables.map((item) => ({
      id: item.path,
      label: item.label || item.path,
    })),
  ];
  return (
    <SettingsMenuSelect
      className="workflow-menu-select workflow-variable-menu-select"
      value={selectedPath || ''}
      options={options}
      disabled={disabled}
      placeholder={uiText("select data...")}
      onChange={(path) => {
        if (path) onChange(`{{${path}}}`);
      }}
    />
  );
}

export function WorkflowTemplateTextarea({
  value,
  onChange,
  variables,
  disabled = false,
  rows = 4,
  placeholder = '',
  showVariables = true,
  className = '',
  onFocus,
  variableHint = '',
  title = '',
  hint = '',
  embedded = false,
  unframed = false,
  compact = false,
}) {
  useUiLocale();
  const fieldId = React.useId();
  const text = String(sanitizeWorkflowTemplateValue(value ?? ''));
  const textareaRef = useRef(null);
  const insertVariable = (path) => {
    const token = `{{${path}}}`;
    const field = textareaRef.current;
    const start = Number.isFinite(field?.selectionStart) ? field.selectionStart : text.length;
    const end = Number.isFinite(field?.selectionEnd) ? field.selectionEnd : start;
    const range = workflowTokenRangeAt(text, start, end);
    const next = `${text.slice(0, range.start)}${token}${text.slice(range.end)}`;
    onChange(next);
    requestAnimationFrame(() => {
      if (!textareaRef.current) return;
      const cursor = range.start + token.length;
      textareaRef.current.focus();
      textareaRef.current.setSelectionRange(cursor, cursor);
    });
  };
  const panelTitle = String(title || '').trim();
  const panelHint = String(hint || '').trim();
  const titleNode = panelTitle
    ? (
        panelHint ? (
          <PortalTooltip text={panelHint} position="above" multiline>
            <strong className="settings-field-label has-hint" tabIndex={0}>{panelTitle}</strong>
          </PortalTooltip>
        ) : (
          <strong>{panelTitle}</strong>
        )
      )
    : null;
  const body = (
    <>
      <textarea
        id={fieldId}
        ref={textareaRef}
        aria-label={title || undefined}
        className={className}
        value={text}
        onChange={(event) => onChange(event.target.value)}
        onFocus={onFocus}
        disabled={disabled}
        rows={rows}
        placeholder={placeholder}
      />
      {showVariables ? (
        <WorkflowVariablePicker
          variables={variables}
          disabled={disabled}
          onInsert={insertVariable}
          hint={variableHint}
        />
      ) : null}
    </>
  );
  if (compact) {
    const label = <label className="workflow-control-label" htmlFor={fieldId}>{panelTitle}</label>;
    return (
      <div className="workflow-input-panel-body workflow-template-compact">
        {panelTitle ? (panelHint ? <PortalTooltip text={panelHint} position="above" multiline>{label}</PortalTooltip> : label) : null}
        {body}
      </div>
    );
  }
  if (unframed) return <div className="workflow-input-panel-body workflow-template-unframed">{body}</div>;
  if (!panelTitle) return body;
  return (
    <div className={`workflow-io-panel workflow-input-panel${embedded ? ' is-embedded' : ''}`}>
      <div className="workflow-io-panel-head">
        <div className="workflow-io-panel-copy">
          {titleNode}
        </div>
      </div>
      <div className="workflow-input-panel-body">
        {body}
      </div>
    </div>
  );
}

function nextParameterName(rows) {
  let index = rows.length + 1;
  while (rows.some((row) => row.name === `arg${index}`)) index += 1;
  return `arg${index}`;
}

function sanitizeParameterName(value) {
  return String(value || '')
    .replace(/[^A-Za-z0-9_]/g, '_')
    .replace(/^[0-9]+/, '');
}

export function WorkflowParameterEditor({
  parameters,
  variables,
  onChange,
  disabled = false,
  children = null,
}) {
  useUiLocale();
  const [expanded, setExpanded] = React.useState(true);
  const rows = workflowParameterEntries(parameters);
  const updateRow = (id, patch) => {
    onChange(rows.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  };
  return (
    <WorkflowDetailSection title={uiText("Inputs")} icon="layers" className="workflow-parameter-panel workflow-agent-inputs"
      collapsible expanded={expanded} onExpandedChange={setExpanded}
      action={!disabled ? (
          <button
            type="button"
            className="workflow-parameter-add"
            onClick={() => {
              setExpanded(true);
              onChange([
                ...rows,
                {
                  id: `parameter_${Date.now()}_${rows.length}`,
                  name: nextParameterName(rows),
                  value: '',
                },
              ]);
            }}
          >
            <AppIcon name="plus" size={14} />{uiText("Add Input")}
          </button>
        ) : null}>
      {rows.length ? (
        <div className="workflow-parameter-list">
          {rows.map((row) => (
            <div className="workflow-parameter-row" key={row.id}>
              <span className="workflow-agent-row-icon"><AppIcon name={workflowDetailFieldIcon({ type: workflowVariableTypeForValue(row.value, variables) })} size={18} /></span>
              <div className="workflow-detail-field-heading workflow-parameter-heading">
              <input
                className="workflow-parameter-name"
                value={row.name}
                disabled={disabled}
                aria-label={uiText("Parameter name")}
                placeholder="arg1"
                onChange={(event) => updateRow(row.id, {
                  name: sanitizeParameterName(event.target.value),
                })}
              />
              <span className={`workflow-io-type is-${workflowVariableTypeForValue(row.value, variables)}`}>
                {workflowVariableTypeForValue(row.value, variables)}
              </span>
              </div>
              <WorkflowVariableSelect
                value={row.value}
                variables={variables}
                disabled={disabled}
                onChange={(value) => updateRow(row.id, { value })}
              />
              {!disabled ? (
                <button
                  type="button"
                  className="workflow-parameter-delete"
                  aria-label={uiFormat('Delete parameter {name}', { name: row.name || '' }).trim()}
                  onClick={() => onChange(rows.filter((item) => item.id !== row.id))}
                >
                  <AppIcon name="delete" size={14} />
                </button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
      {children}
    </WorkflowDetailSection>
  );
}

export function WorkflowSchemaList({ title, fields }) {
  useUiLocale();
  return <WorkflowDetailFields title={title || uiText("Inputs")} fields={fields} />;
}

export function WorkflowOutputContract({ node }) {
  useUiLocale();
  const fields = workflowOutputFields(node).map((field) => ({
    ...field,
    path: `nodes.${node.id}.${field.id}`,
  }));
  if (!fields.length) return null;

  return <WorkflowDetailFields key={node.id} title={uiText("Outputs")} icon="git-branch" fields={fields} className="workflow-agent-outputs" />;
}
