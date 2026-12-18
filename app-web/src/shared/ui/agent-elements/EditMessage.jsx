// Adapted from assistant-ui Elements (MIT). See LICENSE-assistant-ui.txt.
// https://github.com/assistant-ui/assistant-ui/blob/main/packages/ui/src/components/react/assistant-ui/elements/edit-message.tsx
// Editing surface only: Haish retains its message bubble and toolbar trigger.
import React from 'react';
import { BookOpen, CornerDownLeft } from 'lucide-react';
import { translate as uiText, uiFormat, useLocale } from '../../lib/locale.js';
import { matchingAgentSkills } from '../../../core/agent-settings.js';
import { AttachmentFileChip } from '../AttachmentFileChip.jsx';
import './edit-message.css';

const EMPTY_SKILLS = [];

function promptAfterSkillToken(text) {
  return String(text || '').match(/^\s*\/[a-z0-9-]*(?:\s+([\s\S]*))?$/i)?.[1] || '';
}

export function EditMessage({
  value,
  onValueChange,
  onSave,
  onCancel,
  busy,
  disabled,
  images = [],
  onRemoveImage,
  onPreviewImage,
  pathReferences = [],
  onRemoveReference,
  onAddReferences,
  onAddImageFiles,
  annotationCount = 0,
  maxLength = 5000,
  pathLimitNotice = '',
  getTransferredLocalPaths,
  splitPathReferences,
  splitPathReferenceDraft,
  pastedImageFiles,
  onToast,
  skills = EMPTY_SKILLS,
  selectedSkillName = '',
  onSelectedSkillChange,
}) {
  useLocale();
  const textareaRef = React.useRef(null);
  const normalizedSkills = Array.isArray(skills) ? skills : EMPTY_SKILLS;
  const matchingSkills = React.useMemo(
    () => selectedSkillName ? null : matchingAgentSkills(value, normalizedSkills),
    [value, selectedSkillName, normalizedSkills],
  );
  const skillMatchCount = matchingSkills?.length || 0;
  const [skillMenuIndex, setSkillMenuIndex] = React.useState(0);
  const [skillMenuDismissed, setSkillMenuDismissed] = React.useState(false);
  const skillMenuOpen = Boolean(!busy && !disabled && !selectedSkillName && skillMatchCount > 0 && !skillMenuDismissed);
  const skillMenuRef = React.useRef(null);
  const canSend = Boolean(String(value || '').trim() || images.length > 0 || annotationCount > 0 || pathReferences.length > 0);
  const save = () => { if ((String(value || '').trim() || (Array.isArray(images) && images.length > 0) || (Number(annotationCount) > 0) || (typeof pathReferences !== 'undefined' && Array.isArray(pathReferences) && pathReferences.length > 0)) && !busy && !disabled) onSave(); };

  React.useEffect(() => {
    setSkillMenuIndex(0);
    setSkillMenuDismissed(false);
  }, [value]);
  React.useEffect(() => {
    setSkillMenuIndex((index) => (skillMatchCount > 0 && index < skillMatchCount ? index : 0));
  }, [skillMatchCount]);
  React.useEffect(() => {
    skillMenuRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [skillMenuIndex, skillMenuOpen]);

  const selectSkill = (skill, event) => {
    if (!skill || busy || disabled) return;
    event?.preventDefault?.();
    event?.stopPropagation?.();
    const prompt = promptAfterSkillToken(value);
    onSelectedSkillChange?.(skill.name);
    onValueChange?.(prompt);
    setSkillMenuIndex(0);
    setSkillMenuDismissed(false);
    requestAnimationFrame(() => {
      const node = textareaRef.current;
      if (!node) return;
      node.focus();
      node.setSelectionRange(prompt.length, prompt.length);
    });
  };

  const removeSelectedSkill = () => {
    if (busy || disabled) return;
    onSelectedSkillChange?.('');
    requestAnimationFrame(() => textareaRef.current?.focus());
  };
  const handleSkillTokenKeyDown = (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    removeSelectedSkill();
  };

  const handleInputKeyDownCapture = (event) => {
    if (event.nativeEvent?.isComposing) return;
    if (event.key === 'Backspace' && selectedSkillName && event.target === textareaRef.current) {
      const node = textareaRef.current;
      if (node && node.selectionStart === 0 && node.selectionEnd === 0) {
        event.preventDefault();
        event.stopPropagation();
        if (!busy && !disabled) onSelectedSkillChange?.('');
        return;
      }
    }
    if (!skillMenuOpen) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      event.stopPropagation();
      if (skillMatchCount > 0) {
        const delta = event.key === 'ArrowDown' ? 1 : -1;
        setSkillMenuIndex((index) => (index + delta + skillMatchCount) % skillMatchCount);
      }
      return;
    }
    if ((event.key === 'Enter' || event.key === 'Tab') && skillMatchCount > 0) {
      selectSkill(matchingSkills[skillMenuIndex] || matchingSkills[0], event);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setSkillMenuDismissed(true);
    }
  };

  const replaceValue = (nextValue, cursor) => {
    onValueChange?.(nextValue);
    if (cursor == null) return;
    requestAnimationFrame(() => {
      const node = textareaRef.current;
      if (!node) return;
      node.focus();
      node.setSelectionRange(cursor, cursor);
    });
  };

  const insertText = (raw) => {
    if (!raw || disabled || busy) return;
    const node = textareaRef.current;
    const current = String(value || '');
    const start = node?.selectionStart ?? current.length;
    const end = node?.selectionEnd ?? start;
    const insertion = splitPathReferenceDraft
      ? splitPathReferenceDraft(String(raw).replace(/\r\n?/g, '\n'))
      : { text: String(raw), references: [] };
    const next = current.slice(0, start) + insertion.text + current.slice(end);
    const allReferences = [...pathReferences.map((item) => item.text), ...insertion.references];
    const length = allReferences.join('\n').length + next.length + (allReferences.length && next ? 1 : 0);
    if (length > maxLength) {
      onToast?.('warn', pathLimitNotice);
      return;
    }
    if (insertion.references.length) onAddReferences?.(insertion.references);
    replaceValue(next, start + insertion.text.length);
  };

  const handlePaste = (event) => {
    if (disabled || busy) {
      event.preventDefault();
      return;
    }
    const clipboard = event.clipboardData;
    if (!clipboard) return;
    const imageFiles = pastedImageFiles?.(clipboard) || [];
    if (imageFiles.length > 0) {
      event.preventDefault();
      onAddImageFiles?.(imageFiles);
      const paths = getTransferredLocalPaths?.(clipboard);
      if (paths) insertText(paths);
      return;
    }
    const paths = getTransferredLocalPaths?.(clipboard);
    if (paths) {
      event.preventDefault();
      insertText(paths);
      return;
    }
    const text = clipboard.getData?.('text/plain') || '';
    if (!splitPathReferences?.(text)?.some((part) => part.reference)) return;
    event.preventDefault();
    insertText(text);
  };

  const handleDrop = (event) => {
    const files = Array.from(event.dataTransfer?.files || []);
    const paths = getTransferredLocalPaths?.(event.dataTransfer) || '';
    if (!files.length && !paths) return;
    event.preventDefault();
    event.stopPropagation();
    if (disabled || busy) return;
    const imageFiles = files.filter((file) => String(file.type || '').toLowerCase().startsWith('image/'));
    if (imageFiles.length) onAddImageFiles?.(imageFiles);
    if (paths) insertText(paths);
    else if (files.some((file) => !String(file.type || '').toLowerCase().startsWith('image/'))) {
      onToast?.('warn', 'Local path unavailable. Copy the full path and paste it instead.');
    }
  };

  const handleDragOver = (event) => {
    if (Array.from(event.dataTransfer?.items || []).some((item) => item.kind === 'file')) {
      event.preventDefault();
    }
  };

  return <div data-slot="edit-message" className="aui-edit-message"
    onDragOver={handleDragOver} onDrop={handleDrop} onKeyDownCapture={handleInputKeyDownCapture}>
    {(pathReferences.length > 0 || images.length > 0) && (
      <div className="chat-composer-attachments aui-edit-attachments" aria-label={uiText('Attachments')}>
        {pathReferences.map((item, index) => (
          <AttachmentFileChip key={`${index}:${item.text}`} attachment={item.attachment}
            pathReference disabled={busy || disabled} onClear={() => onRemoveReference?.(index)} />
        ))}
        {images.length > 0 && (
          <div className="chat-composer-images" aria-label={uiText('Attached images')}>
            {images.map((image) => (
              <div key={image.id} className="chat-composer-image-chip">
                <button type="button" className="chat-composer-image-preview-button"
                  onClick={() => onPreviewImage?.({
                    src: image.previewUrl || image.path,
                    title: image.file?.name || image.name || image.path || uiText('Attached image'),
                  })}
                  disabled={!image.previewUrl && !image.path}
                  aria-label={uiText('Preview attached image')}>
                  {image.previewUrl
                    ? <img src={image.previewUrl} alt="" draggable={false} />
                    : <span className="chat-composer-image-fallback" aria-hidden="true">!</span>}
                </button>
                {onRemoveImage && (
                  <button type="button" className="chat-composer-image-remove"
                    onClick={() => onRemoveImage(image.id)} disabled={busy}
                    aria-label={uiText('Remove image')}>×</button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    )}
    {selectedSkillName ? (
      <div className="aui-edit-skill-row">
        <span className="chat-skill-token aui-edit-skill-token"
          data-skill-token={selectedSkillName}
          role="button"
          tabIndex={0}
          aria-label={uiFormat('Remove {name} skill', { name: selectedSkillName })}
          title={uiText('Click to remove skill')}
          onMouseDown={(event) => event.preventDefault()}
          onClick={removeSelectedSkill}
          onKeyDown={handleSkillTokenKeyDown}>
          <BookOpen className="chat-skill-menu-icon" size={15} strokeWidth={1.5} aria-hidden="true" />
          <span>{selectedSkillName}</span>
        </span>
      </div>
    ) : null}
    <textarea ref={textareaRef} value={value} rows={1} autoFocus aria-label={uiText('Edit your message')}
      disabled={busy} maxLength={maxLength}
      onChange={(event) => onValueChange(event.target.value)}
      onPaste={handlePaste}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Escape' && !busy) onCancel();
        // Enter sends like the Send button; Shift+Enter keeps the newline.
        if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); save(); }
      }} />
    {skillMenuOpen ? (
      <div ref={skillMenuRef} className="chat-skill-menu aui-edit-skill-menu" role="listbox" aria-label={uiText("Skills and actions")}>
        {matchingSkills.map((skill, index) => (
          <button key={skill.name} type="button" role="option"
            aria-selected={index === skillMenuIndex}
            title={`/${skill.name}${skill.description ? ` — ${skill.description}` : ''}`}
            className={`chat-skill-menu-item${index === skillMenuIndex ? ' is-active' : ''}`}
            onMouseDown={(event) => { selectSkill(skill, event); }}
            onMouseEnter={() => setSkillMenuIndex(index)}>
            <BookOpen className="chat-skill-menu-icon" size={15} strokeWidth={1.5} aria-hidden="true" />
            <span className="chat-skill-menu-name">/{skill.name}</span>
            {skill.description ? <span className="chat-skill-menu-description">{skill.description}</span> : null}
            <span className="chat-skill-menu-enter" aria-hidden="true"><CornerDownLeft size={12} /></span>
          </button>
        ))}
      </div>
    ) : null}
    <div className="aui-edit-actions">
      <button type="button" onClick={onCancel} disabled={busy}>{uiText('Cancel')}</button>
      <button type="button" className="aui-edit-send" onClick={save} disabled={busy || disabled || !canSend}>{uiText(busy ? 'Sending…' : 'Send')}</button>
    </div>
  </div>;
}
