// Fit large images inside the stage without enlarging small images by default.
export function imagePreviewFit(naturalWidth, naturalHeight, stageWidth, stageHeight) {
  if (naturalWidth <= 0 || naturalHeight <= 0 || stageWidth <= 0 || stageHeight <= 0) return 0;
  return Math.min(1, stageWidth / naturalWidth, stageHeight / naturalHeight);
}
