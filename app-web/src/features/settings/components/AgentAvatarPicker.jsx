import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { useLocale } from '../../../shared/lib/locale.js';
import { Dialog, DialogContent, DialogTitle } from '../../../shared/ui/settings-elements/ui/dialog.tsx';
import { AGENT_AVATARS } from '../../../shared/lib/agent-avatars.js';
import { AgentAvatar } from '../../../shared/ui/AgentAvatar.jsx';

function sampleExcept(excluded) {
  const choices = AGENT_AVATARS.filter(type => type !== excluded);
  return choices[Math.floor(Math.random() * choices.length)];
}

export function AgentAvatarPicker({ open, value, onSelect, onClose }) {
  const { t } = useLocale();
  const [hovered, setHovered] = useState(null);
  const [preview, setPreview] = useState({});
  useEffect(() => {
    if (!open) return;
    let timer;
    let active = sampleExcept();
    let sleepy = sampleExcept(active);
    let changeSleep = false;
    function rotate() {
      setPreview({ active, sleepy });
      timer = setTimeout(() => {
        if (changeSleep) sleepy = sampleExcept(active);
        else active = sampleExcept(sleepy);
        changeSleep = !changeSleep;
        rotate();
      }, 1800 + Math.random() * 1400);
    }
    rotate();
    return () => clearTimeout(timer);
  }, [open]);
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="agent-avatar-picker" aria-describedby={undefined}>
        <DialogTitle className="agent-avatar-picker-title">{t('Change Avatar')}</DialogTitle>
        <div className="agent-avatar-grid" role="group" aria-label={t('Avatars')}>
          {AGENT_AVATARS.map((type) => {
            const selected = type === value;
            const label = type[0].toUpperCase() + type.slice(1);
            return (
              <button key={type} type="button" aria-pressed={selected} aria-label={label} title={label}
                className={`agent-avatar-option${selected ? ' is-selected' : ''}`}
                onPointerEnter={() => setHovered(type)} onPointerLeave={() => setHovered(null)}
                onClick={() => { setHovered(null); onSelect(type); }}>
                <AgentAvatar avatarId={type} size="preview"
                  working={hovered === type || preview.active === type}
                  sleeping={preview.sleepy === type} />
                {selected && <span className="agent-avatar-option-check" aria-hidden="true">
                  <Check size={12} strokeWidth={3.2} />
                </span>}
              </button>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}
