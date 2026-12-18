import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { defaultRehypePlugins, Streamdown } from 'streamdown';

import {
  localFileHref,
  localFilePath,
  openLocalFile,
  rehypeLocalFileLinks,
  setLocalFileRoot,
} from '../../../src/shared/lib/local-file-link.js';

const read = (path) => fs.readFileSync(new URL(`../../../../${path}`, import.meta.url), 'utf8');

test('local file links resolve the shapes model answers print', () => {
  setLocalFileRoot('/Users/me/project');
  assert.equal(localFilePath('file:///Users/me/out/report.pdf'), '/Users/me/out/report.pdf');
  // Markdown keeps the percent-encoding of the href; the shell needs the real path.
  assert.equal(localFilePath('file:///Users/me/out/Quarterly%20Report.pdf'), '/Users/me/out/Quarterly Report.pdf');
  // Codex artifact links carry a sandbox: prefix.
  assert.equal(localFilePath('sandbox:/Users/me/out/report.pdf'), '/Users/me/out/report.pdf');
  assert.equal(localFilePath('/Users/me/out/report.pdf'), '/Users/me/out/report.pdf');
  assert.equal(localFilePath('C:\\out\\report.pdf'), 'C:\\out\\report.pdf');
  assert.equal(localFilePath('file:///C:/out/report.pdf'), 'C:/out/report.pdf');
  // Relative targets belong to the conversation workspace.
  assert.equal(localFilePath('out/report.pdf'), '/Users/me/project/out/report.pdf');
  assert.equal(localFilePath('./out/report.pdf'), '/Users/me/project/out/report.pdf');
  assert.equal(localFilePath('<out/report.pdf>'), '/Users/me/project/out/report.pdf');
  assert.equal(localFilePath('/Users/me/out/Quarterly%20Report.pdf:12:3'), '/Users/me/out/Quarterly Report.pdf');
  assert.equal(localFilePath('report.pdf:12'), '/Users/me/project/report.pdf');
  assert.equal(localFilePath('/Users/me/out/report%3A12'), '/Users/me/out/report:12');
  assert.equal(localFilePath('/Users/me/out/100%Complete.pdf'), '/Users/me/out/100%Complete.pdf');
});

test('web links, anchors and non-file shapes never become local paths', () => {
  setLocalFileRoot('/Users/me/project');
  assert.equal(localFilePath('https://example.com/report.pdf'), '');
  assert.equal(localFilePath('http://127.0.0.1:8765/a'), '');
  assert.equal(localFilePath('mailto:someone@example.com'), '');
  assert.equal(localFilePath('#section.md'), '');
  assert.equal(localFilePath('//example.com/report.pdf'), '');
  assert.equal(localFilePath('file:////example.com/report.pdf'), '');
  assert.equal(localFilePath('/Users/me/out/report%00.pdf'), '');
  // 分支名、裸词和没有 workspace 的相对路径都不能被当成文件。
  assert.equal(localFilePath('release/20260917'), '');
  assert.equal(localFilePath('notes'), '');
  assert.equal(localFilePath('streamdown:incomplete-link'), '');
  setLocalFileRoot('');
  assert.equal(localFilePath('out/report.pdf'), '');
  assert.equal(localFilePath('/Users/me/out/report.pdf'), '/Users/me/out/report.pdf');
});

test('local links use a canonical file URI', () => {
  setLocalFileRoot('/Users/me/project');
  assert.equal(localFileHref('out/report.pdf'), 'file:///Users/me/project/out/report.pdf');
  assert.equal(localFileHref('sandbox:/Users/me/a b.pdf'), 'file:///Users/me/a%20b.pdf');
  assert.equal(localFileHref('C:\\out\\report.pdf'), 'file:///C:/out/report.pdf');
  assert.equal(localFileHref('https://example.com'), '');
});

test('file links survive Markdown sanitization without admitting arbitrary protocols', () => {
  setLocalFileRoot('/Users/me/project');
  const [sanitize, schema] = defaultRehypePlugins.sanitize;
  const rendered = renderToStaticMarkup(createElement(Streamdown, {
    mode: 'static',
    linkSafety: { enabled: false },
    rehypePlugins: [defaultRehypePlugins.raw, rehypeLocalFileLinks, [sanitize, {
      ...schema,
      protocols: { ...schema.protocols, href: [...schema.protocols.href, 'file'] },
    }]],
    children: [
      '[artifact](sandbox:/Users/me/out/report.pdf)',
      String.raw`[windows](C:\out\report.pdf)`,
      '[line](<out/Quarterly Report.pdf:12>)',
      '[line in cwd](report.pdf:12)',
      '[web](https://example.com/report.pdf)',
      '[fragment](#section.md)',
      '[unsupported](custom:open)',
    ].join('\n'),
  }));
  assert.match(rendered, /href="file:\/\/\/Users\/me\/out\/report\.pdf"/);
  assert.match(rendered, /href="file:\/\/\/C:\/out\/report\.pdf"/);
  assert.match(rendered, /href="file:\/\/\/Users\/me\/project\/out\/Quarterly%20Report\.pdf"/);
  assert.match(rendered, /href="file:\/\/\/Users\/me\/project\/report\.pdf"/);
  assert.match(rendered, /href="https:\/\/example\.com\/report\.pdf"/);
  assert.match(rendered, /href="#section\.md"/);
  assert.doesNotMatch(rendered, /href="custom:/);
});

test('revealing goes through the desktop shell and reports why it failed', async () => {
  const previousWindow = globalThis.window;
  try {
    const calls = [];
    globalThis.window = { haish: { homePath: '/Users/me', openLocalPath: async (path) => { calls.push(path); return { ok: true }; } } };
    assert.equal((await openLocalFile('sandbox:/Users/me/out/report.pdf')).ok, true);
    assert.deepEqual(calls, ['/Users/me/out/report.pdf']);

    globalThis.window = { haish: { openLocalPath: async (path) => ({ ok: false, error: `Cannot locate ${path}` }) } };
    const failed = await openLocalFile('file:///Users/me/out/report.pdf');
    assert.equal(failed.ok, false);
    assert.match(failed.error, /Cannot locate/);

    // 浏览器预览没有桌面 API：给出明确原因，而不是静默什么都不做。
    globalThis.window = {};
    const unsupported = await openLocalFile('/Users/me/out/report.pdf');
    assert.equal(unsupported.ok, false);
    assert.match(unsupported.error, /desktop app/);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test('production markdown and desktop wiring keep local links clickable', () => {
  const markdown = read('app-web/src/shared/ui/Markdown.jsx');
  // 链接点击被拦下交给 shell，且 href 已经被换成 file:// 形式。
  assert.match(markdown, /function MarkdownLink\(/);
  assert.match(markdown, /event\.preventDefault\(\)/);
  assert.match(markdown, /openLocalFile\(value\)/);
  assert.match(markdown, /defaultRehypePlugins\.raw,\s*rehypeLocalFileLinks,\s*\[sanitizePlugin/);
  assert.match(markdown, /data-local-file="true"/);
  assert.match(markdown, /return localFileHref\(value\) \|\| null;/);
  assert.match(markdown, /a: MarkdownLink/);
  // 打开失败要有反馈，不能安静失败。
  assert.match(markdown, /notifyToast\('error', result\.error\)/);

  const shell = read('app-web/src/features/app/AppShell.jsx');
  assert.match(shell, /useLocalFileLinks\(localWorkspace\.path, showToast\);/);
  const bridge = read('app-web/src/features/app/hooks/useLocalFileLinks.js');
  assert.match(bridge, /setLocalFileRoot\(workspacePath \|\| ''\)/);
  assert.match(bridge, /onToast\(/);

  const preload = read('src/preload/preload.ts');
  assert.match(preload, /openLocalPath: \(absolutePath: string\) =>/);
  assert.match(preload, /ipcRenderer\.invoke\('fs:open-path'/);

  const main = read('src/main/main.ts');
  assert.match(main, /ipcMain\.handle\('fs:open-path'/);
  assert.match(main, /await fs\.lstat\(localPath\);\s*shell\.showItemInFolder\(localPath\)/);
  // 相对路径不能进 shell：只接受绝对路径。
  assert.match(main, /!path\.isAbsolute\(value\)/);
});

test('the toast channel carries kind and message, and stops after unsubscribe', async () => {
  const previousWindow = globalThis.window;
  globalThis.window = new EventTarget();
  try {
    const { notifyToast, onToast } = await import('../../../src/shared/lib/toast.js');
    const received = [];
    const unsubscribe = onToast((detail) => received.push(detail));
    notifyToast('error', 'cannot open that file');
    assert.deepEqual(received, [{ kind: 'error', message: 'cannot open that file' }]);
    // 缺 kind 时要落到 info，否则接收方拿到 undefined 会丢提示。
    notifyToast('', 'plain');
    assert.deepEqual(received.at(-1), { kind: 'info', message: 'plain' });
    unsubscribe();
    notifyToast('error', 'after unsubscribe');
    assert.equal(received.length, 2, 'unsubscribed listeners must stop receiving');
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});
