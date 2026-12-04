export {
  BOARD_ELEMENT_TYPES,
  buildPaperCurlShadowDraws,
  createCardinalPorts,
  estimateWrappedLineCount,
  type BoardShapeGradient,
  type BoardShapeGradientStop,
  type BoardStrokeStyle,
  type BoardTextAlign,
  type BoardTextVerticalAlign,
} from './shared';
export {
  BOARD_SHAPE_KINDS,
  buildCylinderRimPath,
  buildShapeContours,
  getShapeTextBox,
  isBoardShapeKind,
  type BoardShapeKind,
} from './shape-geometry';
export {
  STICKY_COLORS,
  createStickyProps,
  stickyNoteElement,
  type StickyColorPreset,
  type StickyNoteProps,
} from './sticky-note';
export {
  SHAPE_FILL_SWATCHES,
  SHAPE_PRESETS,
  boardShapeElement,
  createShapeProps,
  type BoardShapeCategory,
  type BoardShapePreset,
  type BoardShapeProps,
  type ShapeFillSwatch,
} from './board-shape';
export {
  createTextBoxProps,
  resolveTextBoxHeight,
  textBoxElement,
  type TextBoxProps,
} from './text-box';
export {
  createLinkCardProps,
  extractDomainFromUrl,
  linkCardElement,
  type LinkCardProps,
} from './link-card';
export {
  createFileCardProps,
  fileCardElement,
  formatFileSize,
  type FileCardProps,
} from './file-card';
export {
  applyBatchStylePatch,
  changeShapeKindProps,
  getSharedSelectionStyle,
  type BatchStylePatch,
  type SharedSelectionStyle,
} from './batch-ops';
export {
  applyPhotoStylePatch,
  createPhotoRectProps,
  getPhotoStyle,
  isPhotoElement,
  type CreatePhotoRectOptions,
  type PhotoFit,
  type PhotoStyleInfo,
  type PhotoStylePatch,
  type PhotoStylePatchResult,
} from './image-style';
export {
  recognizeDrawnShape,
  type RecognizedDrawnShape,
  type RecognizedShapeKind,
} from './shape-recognition';
export { boardsPlugin } from './plugin';
