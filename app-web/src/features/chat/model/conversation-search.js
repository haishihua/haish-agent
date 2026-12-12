import { Lexer } from 'marked';
import { decodeString } from 'micromark-util-decode-string';
import { stripInjectedSkillInstruction } from '../../../core/message-text.js';
import { markdownPlainText } from '../../../shared/lib/markdown-text.js';
import { splitPathReferenceDraft } from './path-references.js';

const plainBodies = new WeakMap();

// Streamdown also uses Marked to split Markdown. Read the visible text of its
// tokens without creating HTML, highlighting code, or mounting message rows.
function tokenText(token) {
  switch (token.type) {
    case 'image': case 'def': case 'checkbox': return '';
    case 'code': case 'codespan': case 'escape': return token.text;
    case 'space': case 'br': return '\n';
    case 'list': return token.items.map(tokenText).join('\n');
    case 'table': return [token.header, ...token.rows]
      .map((row) => row.map(tokenText).join('\t')).join('\n');
    case 'html': return token.block ? decodeString(token.text.replace(/<[^>]*>/g, '')) : '';
    default: return token.tokens ? token.tokens.map(tokenText).join('') : decodeString(token.text || '');
  }
}

function markdownBody(source) {
  try {
    return Lexer.lex(source).map(tokenText).join('\n');
  } catch {
    // A malformed or deeply nested message must not prevent searching the rest.
    return markdownPlainText(source);
  }
}

function searchBody(message) {
  if (message.role === 'agent' && (message.streaming || message.status === 'failed')) return '';
  if (plainBodies.has(message)) return plainBodies.get(message);
  const source = message.role === 'user'
    ? splitPathReferenceDraft(stripInjectedSkillInstruction(message.text)).text
    : String(message.text || '');
  const text = message.role === 'user' || message.role === 'agent' || message.markdown
    ? markdownBody(source) : source;
  plainBodies.set(message, text);
  return text;
}

function literalPattern(query) {
  return new RegExp(query.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
}

export function searchMessages(messages, query) {
  if (!query.trim()) return [];
  const pattern = literalPattern(query);
  const hits = [];
  for (const [index, message] of messages.entries()) {
    const text = searchBody(message);
    let occurrence = 0;
    for (const match of text.matchAll(pattern)) {
      const end = match.index + match[0].length;
      hits.push({
        id: message.id, occurrence: occurrence++,
        position: (index + match.index / text.length) * 100 / messages.length,
        before: text.slice(Math.max(0, match.index - 28), match.index),
        match: match[0], after: text.slice(end, end + 40),
      });
    }
  }
  return hits;
}

// The overview is only a few hundred pixels tall. Keep all keyboard results
// but group overlapping markers and always expose the selected one.
export function searchMarkers(hits, selected) {
  const markers = new Map();
  hits.forEach((hit, index) => {
    const slot = Math.floor(hit.position);
    if (index === selected || !markers.has(slot)) markers.set(slot, index);
  });
  return [...markers.values()];
}

// Only mounted rows need DOM Ranges, for highlights and exact positioning.
// 只搜消息正文（`.chat-bubble-text`）：执行步骤/工具输出不进搜索——定稿后的步骤正文渲染成
// Markdown（`.haish-markdown`），工具卡片折叠时甚至不挂载，两者都不属于“会话正文”。
export function collectConversationMatches(container, query) {
  const needle = query.trim();
  if (!container || !needle) return [];
  const matches = [];
  const pattern = literalPattern(needle);
  for (const block of container.querySelectorAll('.chat-bubble-text')) {
    if (block.closest('[hidden]')) continue;
    const id = block.closest('[data-message-id]')?.dataset.messageId;
    let occurrence = 0;
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    const nodes = [];
    let text = '';
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (node.parentElement.closest('button, [aria-hidden="true"], [data-streamdown="code-block-header"], script, style')) continue;
      nodes.push({ node, start: text.length, end: text.length + node.length });
      text += node.data;
    }
    let cursor = 0;
    for (const match of text.matchAll(pattern)) {
      const start = match.index;
      const end = start + match[0].length;
      while (nodes[cursor].end <= start) cursor++;
      const first = nodes[cursor];
      while (nodes[cursor].end < end) cursor++;
      const last = nodes[cursor];
      const range = document.createRange();
      range.setStart(first.node, start - first.start);
      range.setEnd(last.node, end - last.start);
      matches.push({ id, occurrence: occurrence++, range, before: text.slice(Math.max(0, start - 28), start), match: match[0], after: text.slice(end, end + 40) });
    }
  }
  return matches;
}

export function scrollToConversationMatch(container, range) {
  if (!container || !range?.startContainer.isConnected) return;
  // A long fenced block has its own viewport inside the chat list.
  const code = range.startContainer.parentElement?.closest('[data-streamdown="code-block-body"]');
  if (code) {
    const target = range.getBoundingClientRect();
    const bounds = code.getBoundingClientRect();
    if (target.top < bounds.top || target.bottom > bounds.bottom) code.scrollTop += target.top - bounds.top - bounds.height / 2;
    if (target.left < bounds.left || target.right > bounds.right) code.scrollLeft += target.left - bounds.left - bounds.width / 2;
  }
  const rect = range.getBoundingClientRect();
  const viewport = container.getBoundingClientRect();
  container.scrollBy({ top: rect.top - viewport.top - viewport.height / 2 + rect.height / 2, behavior: 'instant' });
}

// Content-relative coordinates stay fixed while the viewport scrolls.
export function conversationMatchPositions(container, hits) {
  if (!container || !container.scrollHeight) return [];
  const viewportTop = container.getBoundingClientRect().top + container.clientTop;
  const { scrollTop, scrollHeight } = container;
  return hits.map(({ range }) => {
    if (!range.startContainer.isConnected || !range.getClientRects().length) return null;
    const rect = range.getBoundingClientRect();
    return Math.max(0, Math.min(100, (rect.top + rect.height / 2 - viewportTop + scrollTop) / scrollHeight * 100));
  });
}
