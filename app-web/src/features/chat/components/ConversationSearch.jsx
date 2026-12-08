import { translate as uiText, uiFormat, useLocale as useUiLocale } from '../../../shared/lib/locale.js';
import React from 'react';
import { Search, ChevronUp, ChevronDown, X } from 'lucide-react';
import { collectConversationMatches, conversationMatchPositions, scrollToConversationMatch } from '../model/conversation-search.js';
import { HIGHLIGHT_NAMES, clearHighlights, setHighlight } from '../../../shared/lib/css-highlights.js';

export function ConversationSearch({ scrollRef, onSearchChange, loading = false }) {
  useUiLocale();
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [index, setIndex] = React.useState(0);
  const [hits, setHits] = React.useState([]);
  const collectedQueryRef = React.useRef('');
  const [positions, setPositions] = React.useState([]);
  React.useEffect(() => {
    const searching = open && Boolean(query.trim());
    onSearchChange(searching);
    if (!searching) { setHits([]); return undefined; }
    const container = scrollRef.current;
    let frame;
    const refresh = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        collectedQueryRef.current = query;
        setHits(collectConversationMatches(container, query));
      });
    };
    refresh();
    const observer = new MutationObserver(refresh);
    if (container) observer.observe(container, { childList: true, characterData: true, subtree: true });
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [open, query, scrollRef, onSearchChange]);
  React.useEffect(() => () => onSearchChange(false), [onSearchChange]);
  const active = open && collectedQueryRef.current === query ? hits[Math.min(index, hits.length - 1)] : undefined;
  React.useLayoutEffect(() => {
    const container = scrollRef.current;
    if (!open || !hits.length || !container) { setPositions([]); return undefined; }
    let frame;
    const measure = () => setPositions(conversationMatchPositions(container, hits));
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    measure();
    const observer = new ResizeObserver(schedule);
    observer.observe(container);
    // Images, expanded tools and wrapping can change content height without
    // resizing the fixed-height scroll viewport.
    for (const message of container.children) observer.observe(message);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [open, hits, scrollRef]);
  React.useEffect(() => {
    if (!hits.length) return undefined;
    setHighlight(HIGHLIGHT_NAMES.conversationMatches, hits.map((hit) => hit.range));
    // 只收自己那张：当前选中的高亮由下面那个 effect 自己管。
    return () => clearHighlights([HIGHLIGHT_NAMES.conversationMatches]);
  }, [hits]);
  // A refreshed Range is not a navigation request. Streaming/DOM updates can
  // rebuild hits while the reader is scrolling, so jump only for a new query
  // or an explicitly selected match, not for every new hit object.
  const navigationRef = React.useRef(null);
  React.useEffect(() => {
    if (!open || !query.trim()) { navigationRef.current = null; return; }
    if (!active) return;
    const key = `${query}:${Math.min(index, hits.length - 1)}`;
    if (navigationRef.current === key) return;
    navigationRef.current = key;
    scrollToConversationMatch(scrollRef.current, active.range);
  }, [open, query, index, hits.length, active, scrollRef]);
  React.useEffect(() => {
    if (!active) return undefined;
    setHighlight(HIGHLIGHT_NAMES.conversationActiveMatch, [active.range], { priority: 1 });
    return () => clearHighlights([HIGHLIGHT_NAMES.conversationActiveMatch]);
  }, [active]);
  const step = (delta) => {
    if (!hits.length) return;
    const next = (Math.min(index, hits.length - 1) + delta + hits.length) % hits.length;
    setIndex(next);
    // A single-result Next/Enter is still an explicit request to return to it.
    scrollToConversationMatch(scrollRef.current, hits[next].range);
  };
  const containerRef = React.useRef(null);
  const inputRef = React.useRef(null);
  const previousFocusRef = React.useRef(null);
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
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Enter') { event.preventDefault(); step(event.shiftKey ? -1 : 1); }
          }} />
        {query.trim() && <small className="haish-search-count" aria-live="polite">{loading ? uiText("Searching…") : hits.length ? `${Math.min(index + 1, hits.length)} / ${hits.length}` : uiText("0 matches")}</small>}
        <button type="button" disabled={!hits.length} aria-label={uiText("Previous match")} onClick={() => step(-1)}><ChevronUp size={16} /></button>
        <button type="button" disabled={!hits.length} aria-label={uiText("Next match")} onClick={() => step(1)}><ChevronDown size={16} /></button>
        <button type="button" aria-label={uiText("Close search")} title={uiText("Close search")} onClick={close}><X size={16} /></button>
      </div>
      {active ? <button type="button" className="haish-search-match-preview" aria-label={uiText("Jump to match")} onClick={() => scrollToConversationMatch(scrollRef.current, active.range)}>{active.before}<mark>{active.match}</mark>{active.after}</button> : query.trim() && <p>{loading ? uiText("Loading earlier steps…") : uiText("No matches in loaded messages")}</p>}
    </div>}
    {open && query.trim() && hits.length > 0 && <div className="haish-search-hit-track" role="group" aria-label={uiText("Search match locations")}>
      {positions.map((position, hitIndex) => position !== null && <button
        key={hitIndex}
        type="button"
        className={`haish-search-hit-marker${hits[hitIndex] === active ? ' is-active' : ''}`}
        style={{ top: `${position}%` }}
        aria-label={uiFormat('Jump to match {index} of {count}', { index: hitIndex + 1, count: hits.length })}
        aria-current={hits[hitIndex] === active ? 'true' : undefined}
        tabIndex={hits[hitIndex] === active ? 0 : -1}
        onClick={() => { setIndex(hitIndex); scrollToConversationMatch(scrollRef.current, hits[hitIndex].range); }}
      />)}
    </div>}
  </div>;
}
