import { translate as uiText, useLocale as useUiLocale } from '../../../shared/lib/locale.js';
import { SettingsGlassInput as Input } from './SettingsGlass.jsx';
import {
  normalizeQdrantDraft,
  QDRANT_DISTANCE_OPTIONS,
} from '../model/settings-records.js';
import { FieldRow, SecretKeyField, SettingsMenuSelect, SettingsToggleRow } from './SettingsPrimitives.jsx';

export function MemoryConfigEditor({ selectedId, records, onRecordsChange, onDirty, readOnly = false }) {
  useUiLocale();
  const current = (records.memory || []).find((item) => item.id === selectedId) || null;
  if (!current) return <div className="settings-empty">{uiText("Select a memory configuration.")}</div>;
  const qdrant = normalizeQdrantDraft({ ...current.qdrant, endpoint: current.endpoint });
  const update = ({ enabled, ...patch }) => {
    onDirty?.('memory', selectedId);
    onRecordsChange((prev) => ({
      ...prev,
      memory: (prev.memory || []).map((item) => {
        if (item.id !== selectedId) return item;
        // Only the draft fields feed the connection settings; `enabled` is a
        // record-level switch and must not be swallowed by the normalization.
        const nextQdrant = normalizeQdrantDraft({
          ...qdrant,
          ...patch,
          collection: { ...qdrant.collection, ...(patch.collection || {}) },
        });
        return { ...item, enabled: enabled ?? item.enabled, endpoint: nextQdrant.url, qdrant: nextQdrant };
      }),
    }));
  };
  return (
    <div className="settings-editor-form settings-tools-form">
      <SettingsToggleRow
        label={uiText("Enable memory")}
        checked={current.enabled !== false}
        onCheckedChange={(enabled) => update({ enabled })}
        disabled={readOnly}
      />
      <FieldRow label="URL">
        <Input value={qdrant.url} onChange={(event) => update({ url: event.target.value })} disabled={readOnly} placeholder={uiText("Optional, e.g. http://localhost:6333")} />
      </FieldRow>
      <FieldRow label={uiText("API Key")}>
        <SecretKeyField
          value={qdrant.api_key}
          onChange={(event) => update({ api_key: event.target.value })}
          disabled={readOnly}
          configured={Boolean(qdrant.api_key_configured)}
          placeholder={uiText("API key")}
        />
      </FieldRow>
      <FieldRow label={uiText("Collection Name")}>
        <Input value={qdrant.collection.name} onChange={(event) => update({ collection: { name: event.target.value } })} disabled={readOnly} placeholder={uiText("Leave blank to use workspace default")} />
      </FieldRow>
      <FieldRow label={uiText("Vector Size")}>
        <Input type="number" min="1" value={qdrant.collection.vector_size} onChange={(event) => update({ collection: { vector_size: event.target.value } })} disabled={readOnly} />
      </FieldRow>
      <FieldRow label={uiText("Distance")}>
        <SettingsMenuSelect
          value={qdrant.collection.distance}
          options={QDRANT_DISTANCE_OPTIONS}
          onChange={(distance) => update({ collection: { distance } })}
          disabled={readOnly}
          header="distance"
        />
      </FieldRow>
    </div>
  );
}
