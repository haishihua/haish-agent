import { translate as uiText, uiFormat, useLocale as useUiLocale } from '../../../shared/lib/locale.js';
import React from 'react';
import { Check } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle } from '../../../shared/ui/settings-elements/ui/dialog.tsx';
import {
  AGENT_AVATARS,
  AGENT_AVATAR_CATEGORIES,
  agentAvatarsInCategory,
  agentAvatarImageSrc,
} from '../../../shared/lib/agent-avatars.js';

/**
 * 头像选择弹窗：只允许从素材库里挑，不接受自定义上传。
 * 分类页签只是过滤 54 张素材，All 永远是完整清单。
 */
export function AgentAvatarPicker({ open, value, onSelect, onClose }) {
  useUiLocale();
  const [category, setCategory] = React.useState('all');
  const options = agentAvatarsInCategory(category);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="agent-avatar-picker" showCloseButton={false} aria-describedby={undefined}>
        <DialogTitle className="agent-avatar-picker-title">{uiText("Change Avatar")}</DialogTitle>
        <div className="agent-avatar-tabs" role="tablist" aria-label={uiText("Avatar categories")}>
          {AGENT_AVATAR_CATEGORIES.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={category === item.id}
              className={`agent-avatar-tab${category === item.id ? ' is-active' : ''}`}
              onClick={() => setCategory(item.id)}
            >
              {uiText(item.label)}
            </button>
          ))}
        </div>
        <div className="agent-avatar-grid" role="listbox" aria-label={uiText("Avatars")}>
          {options.map((item) => {
            const selected = item.id === value;
            const label = uiText(item.label);
            return (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={selected}
                aria-label={label}
                title={label}
                className={`agent-avatar-option${selected ? ' is-selected' : ''}`}
                onClick={() => onSelect(item.id)}
              >
                <img src={agentAvatarImageSrc(item.id)} alt="" draggable={false} />
                {selected ? (
                  <span className="agent-avatar-option-check" aria-hidden="true">
                    <Check size={12} strokeWidth={3.2} />
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
        <p className="agent-avatar-picker-hint">
          {uiFormat('{count} of {total} avatars', { count: options.length, total: AGENT_AVATARS.length })}
        </p>
      </DialogContent>
    </Dialog>
  );
}
