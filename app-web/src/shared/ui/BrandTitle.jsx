import React from 'react';
import { MetalText } from 'metal-fx-text';
import haishUrl from '../../../assets/ui/brand-haish.svg';
import agentUrl from '../../../assets/ui/brand-agent.svg';
import { ErrorBoundary } from './ErrorBoundary.jsx';

let supported;
function supportsMetalText() {
  if (supported !== undefined) return supported;
  try {
    const context = document.createElement('canvas').getContext('webgl2');
    supported = Boolean(context);
    context?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    supported = false;
  }
  return supported;
}

export function BrandTitle({ reducedMotion }) {
  const mac = window.haish?.platform === 'darwin';
  const staticHaish = mac ? <span>Haish</span> : <img src={haishUrl} alt="" width="60.827" height="30" />;
  return <div className="topbar-title" role="img" aria-label="Haish Agent">
    <span className="brand-haish">{reducedMotion || !supportsMetalText() ? staticHaish : (
      <ErrorBoundary fallback={staticHaish}>
        <MetalText font="inherit" color="#f3f4f6" theme="dark" className="topbar-title-metal">Haish</MetalText>
      </ErrorBoundary>
    )}</span>
    {mac ? <span className="topbar-title-secondary">Agent</span> : <img src={agentUrl} alt="" width="64.382" height="30" />}
  </div>;
}
