export const PHOTO_WIDTH = 128;
export const PHOTO_HEIGHT = 96;
export const COLUMN_STEP = 140;
export const ROW_STEP = 108;
export const COLUMNS = 25;
export const PHOTO_TOP = 208;

export const VIDEO_WIDTH = 156;
export const VIDEO_HEIGHT = 88;
export const VIDEO_STEP_X = 166;
export const VIDEO_STEP_Y = 98;

export function photoBounds(
  left: number,
  top: number,
  right: number,
  bottom: number,
  photoCount: number,
) {
  'worklet';
  const rows = Math.ceil(photoCount / COLUMNS);
  return {
    colStart: Math.min(COLUMNS, Math.max(0, Math.floor(left / COLUMN_STEP))),
    colEnd: Math.min(COLUMNS, Math.max(0, Math.ceil(right / COLUMN_STEP))),
    rowStart: Math.min(rows, Math.max(0, Math.floor((top - PHOTO_TOP) / ROW_STEP))),
    rowEnd: Math.min(rows, Math.max(0, Math.ceil((bottom - PHOTO_TOP) / ROW_STEP))),
  };
}
