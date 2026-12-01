import React from 'react';
import { createRoot } from 'react-dom/client';
import { TopBar } from '../../src/features/app/components/TopBar.jsx';
import { AppTooltipProvider } from '../../src/shared/ui/PortalTooltip.jsx';
import '../../styles/base.css';
import '../../styles/topbar.css';

window.haish = { platform: 'linux' };
const errors = [];
window.addEventListener('error', (event) => errors.push(event.message));
createRoot(document.getElementById('root')).render(<AppTooltipProvider><TopBar /></AppTooltipProvider>);

setTimeout(() => {
  const checks = document.getElementById('checks');
  const title = document.querySelector('.topbar-title');
  const canvas = title?.querySelector('canvas.metal-fx-canvas');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const passed = !reducedMotion && Boolean(canvas && title.querySelector('.topbar-title-metal')) && errors.length === 0;
  checks.dataset.result = passed ? 'PASS' : 'FAIL';
  checks.textContent = `${checks.dataset.result} Linux title renders the original MetalText shader; errors: ${errors.join(', ') || 'none'}`;
}, 1200);
