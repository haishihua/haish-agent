// Adapted from assistant-ui Elements message-queue.tsx (MIT).
// https://github.com/assistant-ui/assistant-ui/blob/main/packages/ui/src/components/react/assistant-ui/elements/message-queue.tsx
// Utility classes translated to scoped Haish styles; see LICENSE-assistant-ui.txt.
import React from 'react';
import { ArrowUpIcon, PencilIcon, XIcon } from 'lucide-react';
import { GlassLayer } from '../liquid-glass/glass-layer';

// Match Liquid Glass Input's frosted field optics, without input semantics.
const queueGlassOptics = {
  tintColor: '#f8f9fb',
  outlineColor: '#000000', outlineAlpha: 0.13, outlineWidth: 0.85,
  inner: 0.25, reflection: 0.25, caustic: 0.25, rim: 0.75,
  mirror: 0.25, saturation: 2,
  shadow: 1.74, shadowSoftness: 4.17, shadowOffset: 1.82, shadowFlush: true,
};
import { translate as t, uiFormat, useLocale } from '../../lib/locale.js';
import './message-queue.css';

export function MessageQueue({ queued, onCancel, onSteer, onEdit, className = '', ...props }) {
  useLocale();
  return (
    <div data-slot="message-queue" className={`aui-message-queue ${className}`} {...props}>
      {queued.length > 0 && <div className="aui-message-queue-heading">
        <span>{uiFormat('{count} queued', { count: queued.length })}</span>
        <span>{t('Sends when this finishes')}</span>
      </div>}
      <ul>
        {queued.map((message, index) => <li key={message.key || message.id} data-glass-host="" aria-busy={!message.id}>
          <GlassLayer material="clear" tint={0.94} blur={3.5} swell={false} optics={queueGlassOptics} />
          <span className="aui-message-queue-label">{index + 1}</span>
          <span className="aui-message-queue-text">{message.text || t('Attached images')}</span>
          {onEdit && <button type="button" disabled={!message.id || message.editing} aria-label={t('Edit')} title={t('Edit')} onClick={() => onEdit(message.id)}>
            <PencilIcon size={12} aria-hidden="true" />
          </button>}
          {onSteer && <button type="button" disabled={!message.id || message.editing} aria-label={t('Send now')} title={t('Send now')} onClick={() => onSteer(message.id)}>
            <ArrowUpIcon size={12} aria-hidden="true" />
          </button>}
          {onCancel && <button type="button" disabled={!message.id || message.editing} aria-label={t('Remove from queue')} title={t('Remove from queue')} onClick={() => onCancel(message.id)}>
            <XIcon size={14} />
          </button>}
        </li>)}
      </ul>
    </div>
  );
}
