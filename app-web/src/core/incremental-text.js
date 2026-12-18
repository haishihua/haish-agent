export const INCREMENTAL_TEXT_SETTLE_MS = 700;
export const INCREMENTAL_TEXT_BLOCK_SIZE = 1024;

function trimmedStart(text, count) {
  let cut = Math.min(Math.max(0, count), text.length);
  if (cut > 0 && cut < text.length) {
    const code = text.charCodeAt(cut);
    // Dropping only the low half of a surrogate pair would leave a broken glyph.
    if (code >= 0xDC00 && code <= 0xDFFF) cut += 1;
  }
  return cut;
}

function appendSettled(blocks, text, nextBlockId) {
  if (!text) return { blocks, nextBlockId };
  const next = blocks.slice();
  let remaining = text;
  if (next.length) {
    const last = next[next.length - 1];
    const room = INCREMENTAL_TEXT_BLOCK_SIZE - last.text.length;
    if (room > 0) {
      const piece = remaining.slice(0, room);
      next[next.length - 1] = { id: last.id, text: last.text + piece };
      remaining = remaining.slice(piece.length);
    }
  }
  while (remaining) {
    const piece = remaining.slice(0, INCREMENTAL_TEXT_BLOCK_SIZE);
    next.push({ id: nextBlockId, text: piece });
    nextBlockId += 1;
    remaining = remaining.slice(piece.length);
  }
  return { blocks: next, nextBlockId };
}

function trimTail(snapshot, tailLimit) {
  if (!(tailLimit > 0)) return snapshot;
  let blocks = snapshot.blocks;
  let chunks = snapshot.chunks;
  let excess = blocks.reduce((total, block) => total + block.text.length, 0)
    + chunks.reduce((total, chunk) => total + chunk.text.length, 0) - tailLimit;
  if (excess <= 0) return snapshot;
  let changed = false;
  while (excess > 0 && blocks.length) {
    const first = blocks[0];
    if (first.text.length <= excess) {
      excess -= first.text.length;
      blocks = blocks.slice(1);
      changed = true;
      continue;
    }
    const cut = trimmedStart(first.text, excess);
    blocks = [{ id: first.id, text: first.text.slice(cut) }, ...blocks.slice(1)];
    excess -= cut;
    changed = true;
  }
  if (excess > 0 && chunks.length) {
    const nextChunks = [];
    for (const chunk of chunks) {
      if (excess > 0) {
        if (chunk.text.length <= excess) {
          excess -= chunk.text.length;
          changed = true;
          continue;
        }
        const cut = trimmedStart(chunk.text, excess);
        nextChunks.push({ ...chunk, offset: chunk.offset + cut, text: chunk.text.slice(cut) });
        excess -= cut;
        changed = true;
      } else {
        nextChunks.push(chunk);
      }
    }
    chunks = nextChunks;
  }
  if (!changed) return snapshot;
  return { ...snapshot, blocks, chunks };
}

export function createIncrementalSnapshot(text = '', { tailLimit = 0 } = {}) {
  const source = String(text);
  const snapshot = {
    text: source,
    blocks: source ? [{ id: 0, text: source }] : [],
    chunks: [],
    nextBlockId: source ? 1 : 0,
  };
  return trimTail(snapshot, tailLimit);
}

export function advanceIncrementalSnapshot(
  snapshot,
  text,
  streaming = false,
  now = Date.now(),
  { tailLimit = 0 } = {},
) {
  const source = String(text);
  if (source === snapshot.text) return snapshot;
  if (!streaming || !source.startsWith(snapshot.text)) {
    return createIncrementalSnapshot(source, { tailLimit });
  }
  const settled = [];
  const recent = [];
  for (const chunk of snapshot.chunks) {
    if (now - chunk.at >= INCREMENTAL_TEXT_SETTLE_MS) settled.push(chunk);
    else recent.push(chunk);
  }
  let blocks = snapshot.blocks;
  let nextBlockId = snapshot.nextBlockId;
  if (settled.length) {
    const appended = appendSettled(
      blocks,
      settled.map((chunk) => chunk.text).join(''),
      nextBlockId,
    );
    blocks = appended.blocks;
    nextBlockId = appended.nextBlockId;
  }
  const delta = source.slice(snapshot.text.length);
  const chunks = delta
    ? [...recent, { text: delta, offset: snapshot.text.length, at: now }]
    : recent;
  const next = { text: source, blocks, chunks, nextBlockId };
  return trimTail(next, tailLimit);
}
