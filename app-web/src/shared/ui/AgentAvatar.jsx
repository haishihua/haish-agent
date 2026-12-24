import { memo } from 'react';
import { BotAvatar } from 'bot-avatars';
import { Pencil } from 'lucide-react';
import { uiFormat, useLocale } from '../lib/locale.js';
import { useAgentAvatars } from '../lib/useAgentAvatars.js';

export const roleAvatars = {
  'code-scout': 'clover',
  reviewer: 'flower',
  'web-researcher': 'star',
  worker: 'ghost',
};

const sizes = { child: 21, hero: 104, list: 40, meta: 28, menu: 26, preview: 'min(56px, 10vw)' };

export const AgentAvatar = memo(function AgentAvatar({ agentId, avatarId, size = 'list', working = false, sleeping = false, label = '', onChange }) {
  const { t } = useLocale();
  const { avatarIdFor } = useAgentAvatars();
  return (
    <span className={`agent-avatar agent-avatar-${size}`} style={{ display: 'inline-flex', flex: 'none', position: 'relative' }}>
      <BotAvatar type={avatarId || avatarIdFor(agentId)} size={sizes[size]} aria-hidden="true"
        state={working ? 'working' : sleeping ? 'sleeping' : 'default'} style={{ imageRendering: 'auto', pointerEvents: 'none' }} />
      {onChange && (
        <button type="button" className="agent-avatar-edit" onClick={onChange}
          aria-label={label ? uiFormat('Change avatar for {name}', { name: label }) : t('Change avatar')}
          title={t('Change avatar')}>
          <Pencil size={11} strokeWidth={2.2} aria-hidden="true" />
        </button>
      )}
    </span>
  );
});
