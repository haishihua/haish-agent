// Markdown answers link to the files a task produced. The shapes models and
// CLIs actually print are `file://` URIs, Codex's `sandbox:` prefix, POSIX and
// Windows absolute paths, and paths relative to the conversation workspace.
//
// This module only resolves a link target; it never reads, uploads or rewrites
// the file, and opening one stays a user click (see MarkdownLink in Markdown.jsx).
import { fileUriPath } from './file-uri.js';

const FILE_URI = /^file:\/\//i;
const SANDBOX_PREFIX = /^sandbox:/i;
const WINDOWS_ABSOLUTE = /^[a-z]:[\\/]/i;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
// A relative target needs an explicit `./` / `../` or a file-looking tail, so a
// branch name (`release/20260917`) or a bare word never turns into a file link.
const RELATIVE_PATH = /^(?:\.{1,2}[\\/]|.*[\\/][^\\/]*\.[a-z0-9]{1,10}$|[^\\/]*\.[a-z0-9]{1,10}$)/i;

let workspaceRoot = '';

/** The absolute directory relative link targets resolve against (conversation cwd). */
export function setLocalFileRoot(root) {
  workspaceRoot = String(root || '');
}

function homePath() {
  return String(globalThis.window?.haish?.homePath || '');
}

/** Resolve a markdown href to an absolute local path, or '' when it is not one. */
export function localFilePath(value) {
  let raw = String(value || '').trim();
  if (/^<[^>]*>$/.test(raw)) raw = raw.slice(1, -1).trim();
  if (!raw || raw.startsWith('#') || raw === 'streamdown:incomplete-link') return '';
  const sandbox = SANDBOX_PREFIX.test(raw);
  if (FILE_URI.test(raw)) {
    raw = fileUriPath(raw);
  } else {
    // Remove the line/column suffix before decoding so an encoded colon in a
    // filename survives. Markdown also encodes spaces and Windows backslashes.
    raw = raw.replace(SANDBOX_PREFIX, '').replace(/:\d+(?::\d+)?$/, '');
    try {
      raw = decodeURIComponent(raw.replace(/%(?![a-f0-9]{2})/gi, '%25'));
    } catch {
      return '';
    }
  }
  if (!raw || raw.includes('\0') || /[\r\n]/.test(raw)) return '';
  if (raw.startsWith('\\') || /^[\\/]{2}/.test(raw)) return '';
  if (raw === '~' || raw.startsWith('~/')) {
    const home = homePath();
    if (!home) return '';
    raw = raw === '~' ? home : `${home.replace(/[\\/]+$/, '')}${raw.slice(1)}`;
  }
  if (WINDOWS_ABSOLUTE.test(raw) || raw.startsWith('/')) return raw;
  if (SCHEME.test(raw) || raw.includes('://')) return '';
  if (sandbox) return `/${raw}`;
  if (!workspaceRoot || !RELATIVE_PATH.test(raw)) return '';
  return `${workspaceRoot.replace(/[\\/]+$/, '')}/${raw.replace(/^\.[\\/]/, '').replace(/\\/g, '/')}`;
}

/** The canonical link for the local target. */
export function localFileHref(value) {
  const target = localFilePath(value);
  if (!target) return '';
  const windows = WINDOWS_ABSOLUTE.test(target);
  const normalized = windows ? target.replace(/\\/g, '/') : target;
  const encoded = normalized.split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/')
    // The drive colon stays readable: file:///C:/… (not C%3A).
    .replace(/^([a-z])%3A/i, '$1:');
  return `${windows ? 'file:///' : 'file://'}${encoded}`;
}

/** Normalize local links before the Markdown sanitizer filters URL protocols. */
export function rehypeLocalFileLinks() {
  function visit(node) {
    if (node.tagName === 'a' && node.properties?.href) {
      const href = localFileHref(node.properties.href);
      if (href) node.properties.href = href;
    }
    for (const child of node.children || []) visit(child);
  }
  return visit;
}

/** Ask the desktop shell to show the target in the system file manager. */
export async function openLocalFile(value) {
  const target = localFilePath(value);
  if (!target) return { ok: false, error: 'This link does not point to a local file.' };
  const api = globalThis.window?.haish;
  if (typeof api?.openLocalPath !== 'function') {
    return { ok: false, target, error: 'Showing local files in the file manager needs the Haish desktop app.' };
  }
  try {
    const result = await api.openLocalPath(target);
    if (result?.ok) return { ok: true, target };
    return { ok: false, target, error: String(result?.error || `Could not show ${target} in the file manager.`) };
  } catch (error) {
    return { ok: false, target, error: String(error?.message || error) };
  }
}
