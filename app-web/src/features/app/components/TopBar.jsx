import React, { useEffect, useState } from 'react';
import { MetalText } from 'metal-fx-text';

import { PortalTooltip } from '../../../shared/ui/PortalTooltip.jsx';
import { ErrorBoundary } from '../../../shared/ui/ErrorBoundary.jsx';
import { REDUCED_MOTION_QUERY, prefersReducedMotion } from '../../../shared/lib/reduced-motion.js';
import { approvalStore } from '../../../core/approval-store.js';
import { modeNotification } from '../model/mode-notifications.js';
import { RemoteControlDialog } from '../../remote/components/RemoteControlDialog.jsx';
export function TopBar({
  viewMode = 'workflow',
  projects = [],
  notices = {},
  onToggleViewMode,
  settingsActive = false,
  settingsDisabled = false,
  onToggleSettings,
}) {
  const chatMode = viewMode === 'chat';
  const [pending, setPending] = useState({ inputs: [], approvals: [] });
  useEffect(() => {
    const stopInputs = approvalStore.subscribeInputs((inputs) => setPending((state) => ({ ...state, inputs })));
    const stopApprovals = approvalStore.subscribe((approvals) => setPending((state) => ({ ...state, approvals })));
    return () => { stopInputs(); stopApprovals(); };
  }, []);
  const notification = modeNotification(projects, notices, chatMode ? 'bot' : 'chat', pending.inputs, pending.approvals);
  const modeName = chatMode ? 'Workflow' : 'Agent';
  const modeHint = notification.count ? `${modeName}: ${notification.count} ${notification.needsAction ? 'conversations need attention' : 'conversations with unread results'}` : modeName;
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
  return (
    <>
      <div className={`app-topbar${captionOverlay ? ' app-topbar--caption-overlay' : ''}`}>
        <div className="topbar-brand">
          <img className="topbar-logo" src="assets/ui/penguin_logo_user.png" alt="" draggable={false} />
          <div className="topbar-title">
            {reducedMotion ? 'Haish' : (
              <ErrorBoundary fallback={<span>Haish</span>}>
                <MetalText font="inherit" color="#f3f4f6" theme="dark" className="topbar-title-metal">
                  Haish
                </MetalText>
              </ErrorBoundary>
            )}{' '}
            <span className="topbar-title-secondary">Agent</span>
          </div>
        </div>
        <div className="topbar-actions">
          {!captionOverlay && (
            <PortalTooltip text="Remote Control" position="below">
              <button
                type="button"
                className={`topbar-icon ${remoteControlOpen ? 'active' : ''}`}
                aria-label="Remote Control"
                aria-pressed={remoteControlOpen}
                onClick={() => setRemoteControlOpen(true)}
              >
                <span className="ico ico-tv-monitor" aria-hidden="true" />
              </button>
            </PortalTooltip>
          )}
          <PortalTooltip text={modeHint} position="below">
            <button
              type="button"
              className={`topbar-icon topbar-mode-toggle ${chatMode ? 'active' : ''}`}
              aria-label={notification.count ? `Switch to ${modeHint}` : `Switch to ${modeName}`}
              aria-pressed={chatMode}
              onClick={onToggleViewMode}
            >
              <span className={`ico ${chatMode ? 'ico-robot' : 'ico-bubble-chat'}`} aria-hidden="true" />
              {notification.count > 0 ? <span className={`mode-notification-dot${notification.needsAction ? ' needs-action' : ''}`} aria-hidden="true" /> : null}
            </button>
          </PortalTooltip>
          <PortalTooltip text={settingsActive ? 'Close settings' : 'Settings'} position="below">
            <button
              type="button"
              className={`topbar-icon ${settingsActive ? 'active' : ''}`}
              aria-label={settingsActive ? 'Close settings' : 'Settings'}
              aria-pressed={settingsActive}
              onClick={onToggleSettings}
              disabled={settingsDisabled}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
              </svg>
            </button>
          </PortalTooltip>
        </div>
      </div>
      {remoteControlOpen ? <RemoteControlDialog onClose={() => setRemoteControlOpen(false)} /> : null}
    </>
  );
}
