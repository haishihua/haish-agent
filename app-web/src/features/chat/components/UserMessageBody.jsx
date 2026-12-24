import React from 'react';
import { ChevronDown } from 'lucide-react';
import { translate as uiText, useLocale } from '../../../shared/lib/locale.js';

// Measure the unclipped content so the toggle tracks panel resizing and font changes.
export function UserMessageBody({ children }) {
  useLocale();
  const id = React.useId();
  const content = React.useRef(null);
  const [long, setLong] = React.useState(false);
  const [expanded, setExpanded] = React.useState(false);
  React.useLayoutEffect(() => {
    const node = content.current;
    const measure = () => {
      const limit = parseFloat(getComputedStyle(node).lineHeight) * 8;
      node.parentElement.style.setProperty('--preview-height', `${limit}px`);
      setLong(node.scrollHeight > limit + 1);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return <>
    <div id={id} className={`user-message-preview${long && !expanded ? ' is-folded' : ''}`}>
      <div className="chat-bubble-text" ref={content}>{children}</div>
    </div>
    {long && <button type="button" className="user-message-toggle" aria-controls={id} aria-expanded={expanded}
      onClick={() => {
        if (expanded) requestAnimationFrame(() => content.current?.parentElement.scrollIntoView({ block: 'nearest' }));
        setExpanded(!expanded);
      }}>
      {expanded ? uiText('Show less') : uiText('Show more')}<ChevronDown size={14} aria-hidden="true" />
    </button>}
  </>;
}
