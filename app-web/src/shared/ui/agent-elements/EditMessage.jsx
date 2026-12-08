// Adapted from assistant-ui Elements (MIT). See LICENSE-assistant-ui.txt.
// https://github.com/assistant-ui/assistant-ui/blob/main/packages/ui/src/components/react/assistant-ui/elements/edit-message.tsx
// Editing surface only: Haish retains its message bubble and toolbar trigger.
import React from 'react';
import { translate as uiText, useLocale } from '../../lib/locale.js';
import './edit-message.css';

export function EditMessage({ value, onValueChange, onSave, onCancel, busy, disabled }) {
  useLocale();
  const save = () => { if (value.trim() && !busy && !disabled) onSave(); };
  return <div data-slot="edit-message" className="aui-edit-message">
    <textarea value={value} rows={1} autoFocus aria-label={uiText('Edit your message')} disabled={busy}
      onChange={(event) => onValueChange(event.target.value)}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Escape' && !busy) onCancel();
        // Enter sends like the Send button; Shift+Enter keeps the newline.
        if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); save(); }
      }} />
    <div className="aui-edit-actions">
      <button type="button" onClick={onCancel} disabled={busy}>{uiText('Cancel')}</button>
      <button type="button" className="aui-edit-send" onClick={save} disabled={busy || disabled || !value.trim()}>{uiText(busy ? 'Sending…' : 'Send')}</button>
    </div>
  </div>;
}
