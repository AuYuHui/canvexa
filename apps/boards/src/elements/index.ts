export {
  BOARD_ELEMENT_TYPES,
  INDENT_STEP_DP,
  buildPaperCurlShadowDraws,
  createCardinalPorts,
  estimateWrappedLineCount,
  isValidIndentLevel,
  type BoardShapeGradient,
  type BoardShapeGradientStop,
  type BoardStrokeStyle,
  type BoardTextAlign,
  type BoardTextVerticalAlign,
} from './shared';
export {
  BOARD_SHAPE_CATEGORIES,
  BOARD_SHAPE_KINDS,
  SHAPE_PRESETS,
  isBoardShapeKind,
  searchShapePresets,
  type BoardShapeCategory,
  type BoardShapeKind,
  type BoardShapePreset,
} from './shape-catalog';
export {
  buildCylinderRimPath,
  buildShapeContour,
  buildShapeContours,
  getShapeTextBox,
  type ShapeGeometryParams,
} from './shape-geometry';
export {
  getShapeParametricHandles,
  hasCustomParametricProps,
  resetShapeParametricProps,
  solveShapeParametricKnobPatch,
  type BoardParametricHandleDescriptor,
  type ParametricHandleAxis,
  type ParametricKnobSolveResult,
  type ParametricPropsPatch,
} from './parametric-knobs';
export {
  breakApartElementPaths,
  canBreakApartElement,
  combineElementsWithBoolean,
  convertShapeToEditablePathProps,
  isBooleanEligibleElement,
  type EditablePathSpec,
} from './shape-boolean';
export {
  STICKY_COLORS,
  createStickyProps,
  stickyNoteElement,
  type StickyColorPreset,
  type StickyNoteProps,
} from './sticky-note';
export {
  SHAPE_FILL_SWATCHES,
  boardShapeElement,
  createShapeProps,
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
export { tableElement } from './table';
export {
  MAX_TABLE_COLS,
  MAX_TABLE_ROWS,
  MIN_TABLE_COLS,
  MIN_TABLE_ROWS,
  TABLE_DEFAULTS,
  TABLE_HEADER_COLOR_SWATCHES,
  addTableCol,
  addTableRow,
  computeTableGridLayout,
  createDefaultTableProps,
  distributeTableColsEvenly,
  distributeTableRowsEvenly,
  hitTestTableCell,
  isTableElementProps,
  normalizeTableRatios,
  removeTableCol,
  removeTableRow,
  resizeTableToFitContent,
  setTableColDivider,
  setTableRowDivider,
  updateTableCell,
  type TableCellHit,
  type TableElementProps,
  type TableGridLayout,
  type TableTextAlign,
} from './table-ops';
export {
  applyBatchStylePatch,
  changeShapeKindProps,
  getSharedSelectionStyle,
  type BatchStylePatch,
  type SharedSelectionStyle,
} from './batch-ops';
export {
  DEFAULT_PHOTO_CORNER_RADIUS,
  DEFAULT_PHOTO_SHADOW,
  PHOTO_MASK_SHAPES,
  applyPhotoShapeMaskProps,
  applyPhotoStylePatch,
  clearPhotoShapeMaskProps,
  createPhotoRectProps,
  getPhotoMaskShape,
  getPhotoStyle,
  isPhotoElement,
  isPhotoMaskShapeKind,
  resetPhotoOriginalSizeProps,
  type CreatePhotoRectOptions,
  type PhotoFit,
  type PhotoMaskShapeKind,
  type PhotoMaskShapeOption,
  type PhotoStyleInfo,
  type PhotoStylePatch,
  type PhotoStylePatchResult,
} from './image-style';
export {
  classifyClipboardPayload,
  type ClassifiedClipboardPayload,
  type ClipboardPayloadInput,
  type ClipboardPayloadKind,
} from './clipboard-payload';
export {
  recognizeDrawnShape,
  type RecognizedDrawnShape,
  type RecognizedShapeKind,
} from './shape-recognition';
export { boardsPlugin } from './plugin';
