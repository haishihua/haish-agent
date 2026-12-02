const { app, BrowserWindow } = require('electron');
const target = new URL(process.argv[2]);
if (target.hostname !== '127.0.0.1' || target.protocol !== 'http:' || target.pathname !== '/tests/fixtures/metal-fallback.html') throw new Error('Expected local fixture');
app.commandLine.appendSwitch('use-gl', 'angle');
app.commandLine.appendSwitch('use-angle', 'swiftshader');
app.whenReady().then(async () => {
  const timeout = setTimeout(() => { console.error('FAIL: fixture timed out'); app.exit(1); }, 30000);
  try {
    const win = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } });
    for (const mode of ['normal', 'unavailable', 'offscreen', 'webgl2']) {
      target.searchParams.set('mode', mode);
      await win.loadURL(target.href);
      for (;;) {
        const result = await win.webContents.executeJavaScript("document.querySelector('#result')?.textContent || ''");
        if (/^(PASS|FAIL):/.test(result)) {
          console.log(result);
          if (!result.startsWith('PASS:')) throw new Error(result);
          if (mode === 'normal') {
            const sample = () => win.webContents.executeJavaScript("document.querySelector('.topbar-title .metal-fx-canvas')?.toDataURL() || ''");
            const first = await sample();
            await new Promise(resolve => setTimeout(resolve, 700));
            const second = await sample();
            if (!first || first === second) throw new Error('Title shader frames are frozen');
            console.log('PASS: original MetalText canvas changes across frames');
          }
          require('node:fs').writeFileSync(`/tmp/haish-brand-${mode}.png`, (await win.webContents.capturePage()).toPNG());
          break;
        }
        await new Promise(resolve => setTimeout(resolve, 50));
      }
    }
    clearTimeout(timeout);
    app.exit(0);
  } catch (error) { clearTimeout(timeout); console.error(error); app.exit(1); }
}).catch(error => { console.error(error); app.exit(1); });
