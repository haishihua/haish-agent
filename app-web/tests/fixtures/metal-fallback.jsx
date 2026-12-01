import React from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowUp } from 'lucide-react';
import { TopBar } from '../../src/features/app/components/TopBar.jsx';
import { AppTooltipProvider } from '../../src/shared/ui/PortalTooltip.jsx';
import { ErrorBoundary } from '../../src/shared/ui/ErrorBoundary.jsx';
import { MetalActionEffect, MetalFxRuntimeKeeper } from '../../src/shared/ui/MotionEffects.jsx';
import '../../styles/base.css';
import '../../styles/topbar.css';
import '../../styles/chat.css';

const mode = new URLSearchParams(location.search).get('mode');
window.haish = { platform: 'linux' };
let clicked = 0;
createRoot(document.getElementById('root')).render(
  <ErrorBoundary title="HAISH UI ERROR">
    <AppTooltipProvider>
      <MetalFxRuntimeKeeper />
      <TopBar />
      <MetalActionEffect active><button type="button" className="chat-send" onClick={() => { clicked += 1; }}><ArrowUp /></button></MetalActionEffect>
    </AppTooltipProvider>
  </ErrorBoundary>,
);

setTimeout(async () => {
  const result = document.getElementById('result');
  try {
    await document.fonts.ready;
    const title = document.querySelector('.topbar-title');
    const button = document.querySelector('.chat-send');
    const shell = document.querySelector('.chat-send-metal');
    if (!title?.textContent.includes('Haish') || !title.textContent.includes('Agent')) throw new Error('brand title missing');
    if (!document.fonts.check('800 22px "Haish Brand"', 'Haish Agent')) throw new Error('brand font not loaded');
    if (!getComputedStyle(title).fontFamily.includes('Haish Brand')) throw new Error('brand font not applied');
    if (!button || !shell || document.querySelector('.aui-error-screen')) throw new Error('application or button failed');
    const box = button.getBoundingClientRect();
    if (box.width !== 40 || box.height !== 40) throw new Error(`wrong button size ${box.width}x${box.height}`);
    button.click();
    if (clicked !== 1) throw new Error('button not interactive');
    if (mode !== 'normal') {
      if (!shell.classList.contains('chat-send-metal-static')) throw new Error('static fallback not used');
      if (getComputedStyle(shell).backgroundColor !== 'rgb(39, 39, 39)') throw new Error('incorrect static disc');
    } else if (!shell.classList.contains('metal-fx-root') || !shell.querySelector('.metal-fx-canvas')) {
      throw new Error('original metal effect not rendered');
    }
    result.textContent = `PASS: ${mode} title font, usable button and ${mode === 'normal' ? 'original effect' : 'static fallback'}`;
  } catch (error) {
    result.textContent = `FAIL: ${mode} ${error.message}`;
  }
}, 1200);
