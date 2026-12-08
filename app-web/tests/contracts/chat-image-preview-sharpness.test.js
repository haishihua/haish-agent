import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { imagePreviewFit } from '../../src/shared/lib/image-preview-sizing.js';

const overlaySource = fs.readFileSync(
  new URL('../../src/shared/ui/ImagePreviewOverlay.jsx', import.meta.url),
  'utf8',
);
const row = fs.readFileSync(
  new URL('../../src/features/chat/components/ChatMessageRow.jsx', import.meta.url),
  'utf8',
);
const panel = fs.readFileSync(
  new URL('../../src/features/chat/components/ChatPanel.jsx', import.meta.url),
  'utf8',
);
const css = fs.readFileSync(new URL('../../styles/chat.css', import.meta.url), 'utf8');

test('image preview fits large images without enlarging small images', () => {
  assert.equal(imagePreviewFit(200, 160, 1274, 1020), 1);
  assert.equal(imagePreviewFit(2000, 1000, 1000, 800), 0.5);
  assert.equal(imagePreviewFit(1000, 2000, 1000, 800), 0.4);
  assert.equal(imagePreviewFit(1000, 1000, 0, 800), 0);
  assert.match(overlaySource, /const fit = imagePreviewFit\(naturalWidth, naturalHeight, stageRect\.width, stageRect\.height\);/);
  // devicePixelRatio 不再参与布局：contain 与 dpr 无关。
  assert.doesNotMatch(overlaySource, /devicePixelRatio/);
  // 按实际裁剪区计算，并在容器变化时重新量；浮层不受聊天祖先裁剪。
  assert.match(overlaySource, /stageRef\.current\?\.getBoundingClientRect\(\)/);
  assert.match(overlaySource, /new ResizeObserver\(handleChange\)/);
  assert.match(overlaySource, /return createPortal\(/);
  assert.match(overlaySource, /document\.body,/);
  assert.match(overlaySource, /<div\n\s+className=\{`image-preview-stage\$\{dragging \? ' is-dragging' : ''\}`\}\n\s+ref=\{stageRef\}/);
});

test('image preview never flattens the aspect ratio when scaling', () => {
  // 只给宽度时，flex 收缩会把超大截图压扁；宽高必须一起给死。
  assert.match(overlaySource, /width: displayWidth \? `\$\{displayWidth\}px` : undefined,/);
  assert.match(overlaySource, /height: displayHeight \? `\$\{displayHeight\}px` : undefined,/);
  // 量到尺寸前先不画，避免先按原始大小铺开再缩回去闪一下。
  assert.match(overlaySource, /visibility: box \|\| loadFailed \? 'visible' : 'hidden',/);
  assert.match(css, /\.image-preview-stage img \{[^}]*flex: 0 0 auto;/);
});

test('image preview zooms at the pointer and pans by dragging', () => {
  // 滚轮缩放以指针为锚点：缩放前后指针指向的图像点保持在同一屏幕位置。
  assert.match(overlaySource, /function zoomAt\(nextScaleRaw, pointer\)/);
  assert.match(overlaySource, /const factor = nextScale \/ currentScale;/);
  assert.match(overlaySource, /onWheel=\{handleWheel\}/);
  // 拖拽平移用 Pointer Events + capture，触控板/鼠标同一套路径。
  assert.match(overlaySource, /onPointerDown=\{handleDragStart\}/);
  assert.match(overlaySource, /setPointerCapture\?\.\(event\.pointerId\)/);
  assert.match(overlaySource, /transform: `translate\(\$\{offset\.x\}px, \$\{offset\.y\}px\) scale\(\$\{scale\}\)`/);
  // 拖拽跟手：transform 不允许再挂 transition。
  assert.match(css, /\.image-preview-stage img \{[^}]*transition: none;/);
  // 溢出改为平移控制，舞台不再出滚动条；指针手势交给组件处理。
  assert.match(css, /\.image-preview-stage \{[^}]*overflow: hidden;/);
  assert.match(css, /\.image-preview-stage \{[^}]*touch-action: none;/);
  // 双击在 contain 和 2 倍 contain 之间切换。
  assert.match(overlaySource, /onDoubleClick=\{\(\) => zoomAt\(scale > 1\.001 \? 1 : 2, null\)\}/);
});

test('the chat module owns no image preview implementation of its own', () => {
  // 浮层只有 shared/ui 一份；聊天面板直接 import 它，不再经 ChatMessageRow 转发。
  assert.match(panel, /import \{ ImagePreviewOverlay \} from '\.\.\/\.\.\/\.\.\/shared\/ui\/ImagePreviewOverlay\.jsx';/);
  assert.doesNotMatch(row, /ImagePreviewOverlay/);
  assert.doesNotMatch(row, /export function ImagePreviewOverlay/);
  assert.doesNotMatch(row, /blobToDataUrl/);
});

test('image preview sizing cannot loop on re-render', () => {
  // ref 回调如果是内联箭头函数，React 每次渲染都会 detach/attach 一遍，量尺寸就又
  // 写一次 state，很容易变成渲染死循环。ref 必须稳定，且同样的尺寸不能重复写 state。
  assert.match(overlaySource, /const attachImage = React\.useCallback\(\(node\) => \{/);
  assert.match(overlaySource, /ref=\{attachImage\}/);
  assert.match(overlaySource, /setBox\(\(previous\) => \(/);
  assert.match(overlaySource, /Math\.abs\(previous\.width - width\) < 0\.01/);
});

test('image preview stage and image caps stay in sync', () => {
  // 控件浮在图上，舞台几乎占满视口（只留一圈呼吸空隙）；不再为工具条预留 160/170px。
  const stageCap = /\.image-preview-stage \{[^}]*max-width: calc\(100vw - 48px\);[^}]*max-height: calc\(100vh - 48px\);/;
  const imageCap = /\.image-preview-stage img \{[^}]*max-width: calc\(100vw - 48px\);[^}]*max-height: calc\(100vh - 48px\);/;
  assert.match(css, stageCap);
  assert.match(css, imageCap);
  // 浮在图上的控件要有暗色描边，亮图上才压得住。
  assert.match(css, /\.image-preview-action \{[^}]*outline: 0\.5px solid rgba\(0, 0, 0, 0\.45\);/);
  assert.match(css, /\.image-preview-zoom \{[^}]*outline: 0\.5px solid rgba\(0, 0, 0, 0\.45\);/);
});

test('zoom readout reports the scale relative to original pixels', () => {
  // 百分比按原图尺寸计算：小图默认 100%，大图适配后可能小于 100%。
  assert.match(overlaySource, /const readout = Math\.round\(scale \* \(box\?\.fit \?\? 1\) \* 100\);/);
  // tooltip 里给出原图像素，方便怀疑"糊"时自查。
  assert.match(overlaySource, /原图 \$\{box\.naturalWidth\} × \$\{box\.naturalHeight\} px/);
  // 点击百分比恢复默认适配大小（scale=1），提示与实际行为一致。
  assert.match(overlaySource, /点击恢复默认大小/);
  assert.match(overlaySource, /onClick=\{\(\) => zoomAt\(1, null\)\}/);
});
