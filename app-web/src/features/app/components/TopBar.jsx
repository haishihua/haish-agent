import React, { useEffect, useState } from 'react';
import { Settings } from 'lucide-react';
import { useLocale } from '../../../shared/lib/locale.js';
import { LanguageMenu } from './LanguageMenu.jsx';
import { BrandTitle } from '../../../shared/ui/BrandTitle.jsx';
import { GlassButtonGroup, GlassButtonGroupItem } from '../../../shared/ui/liquid-glass/glass-button-group';
import { REDUCED_MOTION_QUERY, prefersReducedMotion } from '../../../shared/lib/reduced-motion.js';
import { approvalStore } from '../../../core/approval-store.js';
import { modeNotification } from '../model/mode-notifications.js';
import { RemoteControlDialog } from '../../remote/components/RemoteControlDialog.jsx';
import './topbar-glass.css';

export function TopBar({ viewMode = 'workflow', projects = [], notices = {}, onToggleViewMode,
  settingsActive = false, settingsDisabled = false, onToggleSettings }) {
  const { t } = useLocale();
  const chatMode = viewMode === 'chat';
  const [pending, setPending] = useState({ inputs: [], approvals: [] });
  useEffect(() => {
    const stopInputs = approvalStore.subscribeInputs((inputs) => setPending((state) => ({ ...state, inputs })));
    const stopApprovals = approvalStore.subscribe((approvals) => setPending((state) => ({ ...state, approvals })));
    return () => { stopInputs(); stopApprovals(); };
  }, []);
  const notification = modeNotification(projects, notices, chatMode ? 'bot' : 'chat', pending.inputs, pending.approvals);
  const modeName = t(chatMode ? 'Workflow' : 'Agent');
  const modeHint = notification.count ? `${modeName}: ${notification.count} ${t(notification.needsAction ? 'conversations need attention' : 'conversations with unread results')}` : modeName;
  const [reducedMotion, setReducedMotion] = useState(prefersReducedMotion);
  useEffect(() => {
    const media = window.matchMedia(REDUCED_MOTION_QUERY);
    const update = () => setReducedMotion(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  const [remoteControlOpen, setRemoteControlOpen] = useState(false);
  const platform = window.haish?.platform;
  const linux = platform === 'linux';
  const captionOverlay = platform === 'win32' || linux;
  return <>
    <div className={`app-topbar${captionOverlay ? ' app-topbar--caption-overlay' : ''}`}>
      <div className="topbar-brand">
        <img className="topbar-logo" src="assets/ui/penguin_logo_user.png" alt="" draggable={false} />
        <BrandTitle reducedMotion={reducedMotion} />
      </div>
      <div className="topbar-actions">
        {!captionOverlay && <GlassButtonGroup size="sm" aria-label={t('Remote Control')} className={`topbar-glass bg-neutral-900 text-white ${remoteControlOpen ? 'is-active' : ''}`}>
          <GlassButtonGroupItem reveal={t('Remote Control')} className="topbar-glass-button" aria-pressed={remoteControlOpen} onClick={() => setRemoteControlOpen(true)}>
            <span className="ico ico-tv-monitor" aria-hidden="true" />
          </GlassButtonGroupItem>
        </GlassButtonGroup>}
        <GlassButtonGroup size="sm" aria-label={modeHint} className="topbar-glass bg-neutral-900 text-white">
          <GlassButtonGroupItem reveal={modeName} className="topbar-glass-button topbar-mode-toggle" aria-label={`${t('Switch to')} ${modeHint}`} aria-pressed={chatMode} onClick={onToggleViewMode}>
            <span className={`ico ${chatMode ? 'ico-robot' : 'ico-bubble-chat'}`} aria-hidden="true" />
            {notification.count > 0 ? <span className={`mode-notification-dot${notification.needsAction ? ' needs-action' : ''}`} aria-hidden="true" /> : null}
          </GlassButtonGroupItem>
        </GlassButtonGroup>
        <GlassButtonGroup size="sm" aria-label={t('Settings')} className={`topbar-glass bg-neutral-900 text-white ${settingsActive ? 'is-active' : ''}`}>
          <GlassButtonGroupItem reveal={t('Settings')} className="topbar-glass-button" aria-label={t(settingsActive ? 'Close settings' : 'Settings')} aria-pressed={settingsActive} onClick={onToggleSettings} disabled={settingsDisabled}>
            <Settings size={16} aria-hidden="true" />
          </GlassButtonGroupItem>
        </GlassButtonGroup>
        <LanguageMenu />
      </div>
    </div>
    {remoteControlOpen ? <RemoteControlDialog onClose={() => setRemoteControlOpen(false)} /> : null}
  </>;
}
