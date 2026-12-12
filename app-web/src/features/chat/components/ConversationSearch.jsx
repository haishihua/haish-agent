import React from 'react';
import { Search, ChevronUp, ChevronDown, X } from 'lucide-react';
import { translate as uiText, uiFormat, useLocale as useUiLocale } from '../../../shared/lib/locale.js';
import { HIGHLIGHT_NAMES, clearHighlights, setHighlight } from '../../../shared/lib/css-highlights.js';
import { collectConversationMatches, scrollToConversationMatch, searchMarkers, searchMessages } from '../model/conversation-search.js';

export function ConversationSearch({ scrollRef, messages, onReveal, onSearchChange, loading = false }) {
  useUiLocale();
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [index, setIndex] = React.useState(0);
  const containerRef = React.useRef(null);
  const inputRef = React.useRef(null);
  const previousFocusRef = React.useRef(null);
  const needle = open ? query.trim() : '';
  const hits = React.useMemo(() => searchMessages(messages, needle), [messages, needle]);
  const selected = Math.min(index, hits.length - 1);
  const active = hits[selected];
  const markers = React.useMemo(() => searchMarkers(hits, selected), [hits, selected]);
  React.useEffect(() => {
    onSearchChange(Boolean(needle));
  }, [needle, onSearchChange]);
  React.useEffect(() => () => onSearchChange(false), [onSearchChange]);

  // A window change replaces DOM ranges, but never constitutes a new jump.
  const activeId = active?.id;
  const occurrence = active?.occurrence;
  React.useEffect(() => {
    const container = scrollRef.current;
    if (!needle || !container || !activeId) return undefined;
    let frame;
    const highlight = () => {
      frame = null;
      const visible = collectConversationMatches(container, needle);
      const current = visible.find((hit) => hit.id === activeId && hit.occurrence === occurrence);
      setHighlight(HIGHLIGHT_NAMES.conversationMatches, visible.map((hit) => hit.range));
      setHighlight(HIGHLIGHT_NAMES.conversationActiveMatch, current ? [current.range] : [], { priority: 1 });
    };
    const observer = new MutationObserver(() => { frame ??= requestAnimationFrame(highlight); });
    observer.observe(container, { childList: true, characterData: true, subtree: true });
    highlight();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      clearHighlights([HIGHLIGHT_NAMES.conversationMatches, HIGHLIGHT_NAMES.conversationActiveMatch]);
    };
  }, [scrollRef, needle, activeId, occurrence]);

  const navigation = React.useRef(null);
  React.useLayoutEffect(() => () => navigation.current?.abort(), [needle]);
  const jump = React.useCallback((hit) => {
    navigation.current?.abort();
    const controller = new AbortController();
    navigation.current = controller;
    const { signal } = controller;
    onReveal(hit.id, () => {
      if (signal.aborted) return;
      const container = scrollRef.current;
      const row = [...container.querySelectorAll('.chat-row-group:not([hidden]) [data-message-id]')]
        .find((node) => node.dataset.messageId === hit.id);
      if (!row) return;
      // The first measurement can precede lazy Markdown layout and trace
      // hydration. Correct a displaced hit only until the reader takes over.
      const align = () => {
        const match = collectConversationMatches(row, needle)[hit.occurrence];
        if (match) scrollToConversationMatch(container, match.range);
        else row.scrollIntoView({ block: 'center', behavior: 'instant' });
      };
      align();
      const observer = new ResizeObserver(align);
      observer.observe(row.closest('.chat-row-group'));
      // Deferred code can replace its placeholder without changing row height.
      const content = new MutationObserver(align);
      content.observe(row, { childList: true, subtree: true });
      const cancel = () => controller.abort();
      for (const event of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
        document.addEventListener(event, cancel, { capture: true, passive: true, signal });
      }
      const timeout = setTimeout(cancel, 800);
      signal.addEventListener('abort', () => {
        clearTimeout(timeout);
        observer.disconnect();
        content.disconnect();
      });
    });
  }, [needle, onReveal, scrollRef]);
  const navigatedQuery = React.useRef('');
  React.useEffect(() => {
    if (!needle) navigatedQuery.current = '';
    if (!active || navigatedQuery.current === needle) return;
    navigatedQuery.current = needle;
    jump(active);
  }, [active, needle, jump]);
  const choose = (next) => {
    setIndex(next);
    jump(hits[next]);
  };
  const step = (delta) => {
    if (hits.length) choose((selected + delta + hits.length) % hits.length);
  };
  React.useEffect(() => {
    const handleFind = (event) => {
      if (event.isComposing || !(event.metaKey || event.ctrlKey) || event.altKey || event.key.toLowerCase() !== 'f') return;
      if (!containerRef.current?.closest('.chat-workspace')?.getClientRects().length) return;
      event.preventDefault();
      if (!open) previousFocusRef.current = document.activeElement;
      setOpen(true);
      inputRef.current?.focus();
      inputRef.current?.select();
    };
    document.addEventListener('keydown', handleFind);
    return () => document.removeEventListener('keydown', handleFind);
  }, [open]);
  const close = () => { setOpen(false); setQuery(''); previousFocusRef.current?.focus?.({ preventScroll: true }); };
  return <div ref={containerRef} className="haish-conversation-search" onKeyDown={(event) => {
    if (event.key === 'Escape' && !event.nativeEvent.isComposing) { event.preventDefault(); event.stopPropagation(); close(); }
  }}>
    {open && <div className="haish-conversation-search-panel">
      <div className="haish-search-field">
        <Search size={17} aria-hidden="true" className="haish-search-leading-icon" />
        <input ref={inputRef} autoFocus aria-label={uiText("Find in conversation")} placeholder={uiText("Find in conversation")} value={query}
          onChange={(event) => { setQuery(event.target.value); setIndex(0); }}
          onKeyDown={(event) => {
            if (event.isComposing || event.nativeEvent.isComposing) return;
            if (event.key === 'Enter') { event.preventDefault(); step(event.shiftKey ? -1 : 1); }
          }} />
        {needle && <small className="haish-search-count" aria-live="polite">{loading ? uiText("Searching…") : hits.length ? `${selected + 1} / ${hits.length}` : uiText("0 matches")}</small>}
        <button type="button" disabled={!hits.length} aria-label={uiText("Previous match")} onClick={() => step(-1)}><ChevronUp size={16} /></button>
        <button type="button" disabled={!hits.length} aria-label={uiText("Next match")} onClick={() => step(1)}><ChevronDown size={16} /></button>
        <button type="button" aria-label={uiText("Close search")} title={uiText("Close search")} onClick={close}><X size={16} /></button>
      </div>
      {active ? <button type="button" className="haish-search-match-preview" aria-label={uiText("Jump to match")} onClick={() => jump(active)}>{active.before}<mark>{active.match}</mark>{active.after}</button> : needle && <p>{loading ? uiText("Loading earlier steps…") : uiText("No matches in loaded messages")}</p>}
    </div>}
    {active && <div className="haish-search-hit-track" role="group" aria-label={uiText("Search match locations")}>
      {markers.map((hitIndex) => <button
        key={hitIndex}
        type="button"
        className={`haish-search-hit-marker${hitIndex === selected ? ' is-active' : ''}`}
        style={{ top: `${hits[hitIndex].position}%` }}
        aria-label={uiFormat('Jump to match {index} of {count}', { index: hitIndex + 1, count: hits.length })}
        aria-current={hitIndex === selected ? 'true' : undefined}
        tabIndex={hitIndex === selected ? 0 : -1}
        onClick={() => choose(hitIndex)}
      />)}
    </div>}
  </div>;
}
