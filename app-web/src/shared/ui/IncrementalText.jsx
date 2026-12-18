import React from 'react';
import {
  advanceIncrementalSnapshot,
  createIncrementalSnapshot,
} from '../../core/incremental-text.js';

// Highlight received chunks only; preserve whitespace and never replay history.
// `tailLimit` keeps only the visible tail in the DOM while still tracking the
// full source for prefix comparisons, so long collapsed previews stay cheap.
export function IncrementalText({ text = '', streaming = false, tailLimit = 0 }) {
  const source = String(text);
  const [snapshot, setSnapshot] = React.useState(
    () => createIncrementalSnapshot(source, { tailLimit }),
  );
  if (source !== snapshot.text) {
    const next = advanceIncrementalSnapshot(
      snapshot,
      source,
      streaming,
      Date.now(),
      { tailLimit },
    );
    if (next !== snapshot) setSnapshot(next);
  }
  return (
    <span className="chat-timeline-text-body">
      {snapshot.blocks.map((block) => (
        <React.Fragment key={`block-${block.id}`}>{block.text}</React.Fragment>
      ))}
      {snapshot.chunks.map((chunk) => (
        <span key={`chunk-${chunk.offset}`} className="chat-incremental-text">{chunk.text}</span>
      ))}
    </span>
  );
}
