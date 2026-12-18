const normalizeText = (text) => String(text || '').replace(/\r\n?/g, '\n');

// Running preview only needs the bottom of the roll visible above the 4.5em
// window. Keep enough tail to wrap beyond three lines at normal chat widths;
// the expanded body always receives the full reasoning text.
export const THINKING_PREVIEW_TAIL_CHARS = 2048;

// Completed preview is the first visible line, not a model-generated summary.
export function thinkingSummaryPreview(text) {
  const line = normalizeText(text)
    .split('\n')
    .map((value) => value.trim())
    .find((value) => value && !value.startsWith('```'));
  if (!line) return '';
  return line
    .replace(/^#{1,6}\s+/, '')
    .replace(/^[-*+]\s+/, '')
    .replace(/^>\s*/, '')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/__(.*?)__/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .trim();
}
