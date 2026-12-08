import { translate as uiText, useLocale as useUiLocale } from '../../../shared/lib/locale.js';
import { Input } from '../../../shared/ui/settings-elements/ui/input.tsx';
import { Textarea } from '../../../shared/ui/settings-elements/ui/textarea.tsx';
import { FieldRow, SettingsMenuSelect } from './SettingsPrimitives.jsx';

export function GenericConfigEditor({ section, selectedId, records, onRecordsChange, readOnly = false }) {
  useUiLocale();
  const current = (records[section] || []).find((item) => item.id === selectedId) || null;
  if (!current) {
    return <div className="settings-empty">{uiText("Select or add a configuration.")}</div>;
  }
  const update = (patch) => onRecordsChange((prev) => ({
    ...prev,
    [section]: (prev[section] || []).map((item) => (
      item.id === selectedId ? { ...item, ...patch } : item
    )),
  }));
  return (
    <div className="settings-editor-form">
      <FieldRow label={uiText("Name")}>
        <Input value={current.name || ''} onChange={(event) => update({ name: event.target.value })} disabled={readOnly} />
      </FieldRow>
      <FieldRow label={uiText("Type")}>
        <Input value={current.kind || ''} onChange={(event) => update({ kind: event.target.value })} disabled={readOnly} />
      </FieldRow>
      <FieldRow label={uiText("Endpoint")}>
        <Input value={current.endpoint || ''} onChange={(event) => update({ endpoint: event.target.value })} disabled={readOnly} />
      </FieldRow>
      <FieldRow label={uiText("Status")}>
        <SettingsMenuSelect
          value={current.enabled ? 'enabled' : 'disabled'}
          options={[
            { id: 'enabled', label: uiText("Enabled") },
            { id: 'disabled', label: uiText("Disabled") },
          ]}
          onChange={(value) => update({ enabled: value === 'enabled' })}
          disabled={readOnly}
        />
      </FieldRow>
      <FieldRow label={uiText("Notes")}>
        <Textarea value={current.notes || ''} onChange={(event) => update({ notes: event.target.value })} disabled={readOnly} />
      </FieldRow>
    </div>
  );
}


