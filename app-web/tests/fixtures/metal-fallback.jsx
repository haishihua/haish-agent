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
import logoUrl from '../../assets/ui/penguin_logo_user.png';

const mode = new URLSearchParams(location.search).get('mode');
window.haish = { platform: 'darwin' };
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
    const logo = document.querySelector('.topbar-logo');
    logo.src = logoUrl;
    await logo.decode();
    const title = document.querySelector('.topbar-title');
    const button = document.querySelector('.chat-send');
    const shell = document.querySelector('.chat-send-metal');
    if (title?.getAttribute('aria-label') !== 'Haish Agent') throw new Error('brand title missing');
    if (getComputedStyle(title).textTransform !== 'none') throw new Error('DOM casing differs from shader text');
    if (!title.textContent.includes('Haish') || !title.textContent.includes('Agent')) throw new Error('native title missing');
    const titleBox = title.getBoundingClientRect();
    for (const canvas of title.querySelectorAll('canvas.metal-fx-canvas')) {
      const bounds = canvas.getBoundingClientRect();
      if (bounds.left < titleBox.left - 1 || bounds.top < titleBox.top - 1) throw new Error('effect canvas escaped title');
    }
    if ((mode === 'unavailable' || mode === 'webgl2') && title.querySelector('canvas')) throw new Error('unsupported title mounted effect canvases');
    if (!button || !shell || document.querySelector('.aui-error-screen')) throw new Error('application or button failed');
    const box = button.getBoundingClientRect();
    if (box.width !== 40 || box.height !== 40) throw new Error(`wrong button size ${box.width}x${box.height}`);
    button.click();
    if (clicked !== 1) throw new Error('button not interactive');
    if (mode === 'unavailable' || mode === 'offscreen') {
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
