import {
  getElementDrawBounds, isJsonObject,
  type CanvasEngine, type ElementRecord, type JsonObject, type Point, type Rect, type TextSpan,
} from '@canvexa/core';
import {
  resolveNearbySpawnRect,
  type CanvasConnectBlankSource, type CanvasElementHandleMode,
} from '@canvexa/react-native';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { renderPdfPageAsync } from '../../modules/canvas-native-bridge';
import {
  applyBatchStylePatch, applyPhotoStylePatch, BOARD_ELEMENT_TYPES, createFileCardProps,
  createShapeProps, createStickyProps, createTextBoxProps, getSharedSelectionStyle, isPhotoElement,
  resetPhotoOriginalSizeProps, STICKY_COLORS,
  type BoardShapeKind, type BoardShapeProps, type RecognizedDrawnShape, type StickyNoteProps,
  type TextBoxProps,
} from '../elements';
import { importLocalMediaAsset, type BoardRepository } from '../storage';
import type { QuickConnectNodeKind } from './QuickConnectPopover';
import type { QuickLineKind } from './ShapePickerSheet';
import type { CopiedElementStyle, StyleSourceKind } from './StyleClipboard';
import type { TextEditorDraft, TextEditorResult } from './TextEditorModal';

export type BoardElementHandleMode = CanvasElementHandleMode;

export interface SelectedCornerRadiusInfo {
  readonly elementId: string;
  readonly radius: number;
  readonly maxRadius: number;
}

/** Generates the next top-most lexicographical layer order key for a root element. */
export function nextFrontOrder(engine: CanvasEngine): string {
  let maxOrder: string | null = null;
  for (const el of Object.values(engine.document.elements)) {
    if (el.parentId !== null) continue;
    if (maxOrder === null || el.order > maxOrder) {
      maxOrder = el.order;
    }
  }
  if (maxOrder === null || 'z0000010' > maxOrder) {
    return 'z0000010';
  }
  const match = /^z(\d{7})$/.exec(maxOrder);
  if (match) {
    const nextNum = Number(match[1]) + 10;
    if (nextNum <= 9_999_999) {
      return `z${String(nextNum).padStart(7, '0')}`;
    }
  }
  return maxOrder.length < 95 ? `${maxOrder}1` : 'z9999999z';
}

/** Computes the world-space union bounding rectangle for the selected elements. */
export function computeSelectionWorldBounds(engine: CanvasEngine, ids: readonly string[]): Rect | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const id of ids) {
    const bounds = getElementDrawBounds(engine.scene, id);
    if (!bounds) continue;
    minX = Math.min(minX, bounds[0]);
    minY = Math.min(minY, bounds[1]);
    maxX = Math.max(maxX, bounds[0] + bounds[2]);
    maxY = Math.max(maxY, bounds[1] + bounds[3]);
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null;
  return [minX, minY, maxX - minX, maxY - minY];
}

/** Builds per-element handle mode map for CanvasView (TextBox 2-blue+1-green, Rounded-Rect corner knob, Four-Corner media/cards). */
export function buildElementHandleModes(engine: CanvasEngine): Readonly<Record<string, BoardElementHandleMode>> {
  const map: Record<string, BoardElementHandleMode> = {};
  for (const record of Object.values(engine.document.elements)) {
    if (record.type === BOARD_ELEMENT_TYPES.textbox) {
      map[record.id] = 'textbox';
    } else if (record.type === BOARD_ELEMENT_TYPES.shape && isJsonObject(record.props)) {
      const kind = record.props.kind;
      if (kind === 'rounded-rect' || kind === 'rect') {
        map[record.id] = 'rounded-rect';
      }
    } else if (
      isPhotoElement(record)
      || record.type === 'video'
      || record.type === BOARD_ELEMENT_TYPES.linkCard
      || record.type === BOARD_ELEMENT_TYPES.fileCard
    ) {
      map[record.id] = 'four-corner';
    }
  }
  return map;
}

/** Collects world-space draw bounds of all root/visible elements on the board. */
export function collectAllElementBounds(engine: CanvasEngine): readonly Rect[] {
  const rects: Rect[] = [];
  for (const id of Object.keys(engine.document.elements)) {
    const b = getElementDrawBounds(engine.scene, id);
    if (b && b[2] > 0 && b[3] > 0) rects.push(b);
  }
  return rects;
}

/** Returns true when the element supports Freeform Quick Look preview. */
export function isQuickLookAttachment(record: ElementRecord | undefined): boolean {
  if (!record) return false;
  return (
    isPhotoElement(record)
    || record.type === 'video'
    || record.type === 'audio'
    || record.type === BOARD_ELEMENT_TYPES.linkCard
    || record.type === BOARD_ELEMENT_TYPES.fileCard
  );
}

/** Returns corner-radius knob descriptor when a single rectangle/rounded-rect shape is selected. */
export function resolveSelectedCornerRadiusInfo(
  engine: CanvasEngine,
  selectedIds: readonly string[],
): SelectedCornerRadiusInfo | null {
  if (selectedIds.length !== 1) return null;
  const record = engine.document.elements[selectedIds[0]];
  if (!record || record.type !== BOARD_ELEMENT_TYPES.shape || !isJsonObject(record.props)) return null;
  const kind = record.props.kind;
  if (kind !== 'rounded-rect' && kind !== 'rect') return null;
  const width = typeof record.props.width === 'number' ? record.props.width : 180;
  const height = typeof record.props.height === 'number' ? record.props.height : 120;
  const radius = typeof record.props.cornerRadius === 'number'
    ? record.props.cornerRadius
    : (kind === 'rounded-rect' ? 14 : 0);
  const maxRadius = Math.max(4, Math.floor(Math.min(width, height) * 0.5));
  return { elementId: record.id, radius: Math.min(maxRadius, Math.max(0, radius)), maxRadius };
}

/** Builds the default connector style object (theme-aware label pill). */
export function buildDefaultConnectorStyle(isDark: boolean, kind: QuickLineKind = 'connection'): JsonObject {
  return {
    color: isDark ? '#CBD5E1' : '#334155',
    width: 3,
    startMarker: 'none',
    endMarker: kind === 'line' ? 'none' : 'arrow',
    labelBackground: isDark ? '#1E293B' : '#FFFFFF',
    labelColor: isDark ? '#F8FAFC' : '#0F172A',
  };
}

/** Picks the cleanest facing connector endpoints between two elements, falling back to points if portless. */
export function resolveFacingEndpoints(
  engine: CanvasEngine,
  sourceId: string,
  targetId: string,
): readonly [JsonObject, JsonObject] {
  const sb = getElementDrawBounds(engine.scene, sourceId);
  const tb = getElementDrawBounds(engine.scene, targetId);
  let preferredSource = 'right';
  let preferredTarget = 'left';
  if (sb && tb) {
    const dx = (tb[0] + tb[2] * 0.5) - (sb[0] + sb[2] * 0.5);
    const dy = (tb[1] + tb[3] * 0.5) - (sb[1] + sb[3] * 0.5);
    if (Math.abs(dx) >= Math.abs(dy)) {
      [preferredSource, preferredTarget] = dx >= 0 ? ['right', 'left'] : ['left', 'right'];
    } else {
      [preferredSource, preferredTarget] = dy >= 0 ? ['bottom', 'top'] : ['top', 'bottom'];
    }
  }
  const makeEndpoint = (id: string, preferredPort: string, bounds: Rect | null): JsonObject => {
    const ports = engine.scene.elements[id]?.ports;
    if (ports && ports.length > 0) {
      const match = ports.find((p) => p.id === preferredPort) ?? ports[0];
      return { elementId: id, portId: match.id };
    }
    const cx = bounds ? bounds[0] + bounds[2] * 0.5 : 0;
    const cy = bounds ? bounds[1] + bounds[3] * 0.5 : 0;
    return { point: [Math.round(cx), Math.round(cy)] };
  };
  return [makeEndpoint(sourceId, preferredSource, sb), makeEndpoint(targetId, preferredTarget, tb)];
}

/** Maps a source port ID (`top`/`right`/`bottom`/`left`) to the opposite target port ID. */
export function oppositeCardinalPort(portId: string): string {
  switch (portId) {
    case 'right': return 'left';
    case 'left': return 'right';
    case 'bottom': return 'top';
    case 'top': return 'bottom';
    default: return 'left';
  }
}

export function buildStickyInsertProps(saved?: CopiedElementStyle): StickyNoteProps {
  const defaultYellow = STICKY_COLORS[0];
  return createStickyProps({
    fill: saved?.fill && saved.fill.startsWith('#') ? saved.fill : defaultYellow.fill,
    textColor: saved?.textColor ?? defaultYellow.text,
    text: '',
    ...(saved?.fontSize !== undefined ? { fontSize: saved.fontSize } : {}),
    ...(saved?.fontFamily !== undefined ? { fontFamily: saved.fontFamily } : {}),
    ...(saved?.fontWeight !== undefined ? { fontWeight: saved.fontWeight } : {}),
    ...(saved?.italic !== undefined ? { italic: saved.italic } : {}),
    ...(saved?.underline !== undefined ? { underline: saved.underline } : {}),
    ...(saved?.strikethrough !== undefined ? { strikethrough: saved.strikethrough } : {}),
    ...(saved?.align !== undefined ? { align: saved.align } : {}),
    ...(saved?.vAlign !== undefined ? { vAlign: saved.vAlign } : {}),
    ...(saved?.shadow !== undefined ? { shadow: saved.shadow } : {}),
  });
}

export function buildShapeInsertProps(kind: BoardShapeKind, saved?: CopiedElementStyle): BoardShapeProps {
  if (!saved) return createShapeProps(kind);
  return createShapeProps(kind, {
    ...(saved.fill !== undefined ? { fill: saved.fill } : {}),
    ...(saved.strokeColor !== undefined ? { strokeColor: saved.strokeColor } : {}),
    ...(saved.strokeWidth !== undefined ? { strokeWidth: saved.strokeWidth } : {}),
    ...(saved.cornerRadius !== undefined ? { cornerRadius: saved.cornerRadius } : {}),
    ...(saved.shadow !== undefined ? { shadow: saved.shadow } : {}),
    ...(saved.opacity !== undefined ? { opacity: saved.opacity } : {}),
    ...(saved.textColor !== undefined ? { textColor: saved.textColor } : {}),
    ...(saved.fontSize !== undefined ? { fontSize: saved.fontSize } : {}),
    ...(saved.fontWeight !== undefined ? { fontWeight: saved.fontWeight } : {}),
    ...(saved.align !== undefined ? { align: saved.align } : {}),
    ...(saved.vAlign !== undefined ? { vAlign: saved.vAlign } : {}),
  });
}

export function buildTextBoxInsertProps(isDark: boolean, saved?: CopiedElementStyle): TextBoxProps {
  return createTextBoxProps({
    text: 'Type text',
    textColor: saved?.textColor ?? (isDark ? '#F8FAFC' : '#0F172A'),
    ...(saved?.fontSize !== undefined ? { fontSize: saved.fontSize } : {}),
    ...(saved?.fontFamily !== undefined ? { fontFamily: saved.fontFamily } : {}),
    ...(saved?.fontWeight !== undefined ? { fontWeight: saved.fontWeight } : {}),
    ...(saved?.italic !== undefined ? { italic: saved.italic } : {}),
    ...(saved?.underline !== undefined ? { underline: saved.underline } : {}),
    ...(saved?.strikethrough !== undefined ? { strikethrough: saved.strikethrough } : {}),
    ...(saved?.align !== undefined ? { align: saved.align } : {}),
    ...(saved?.vAlign !== undefined ? { vAlign: saved.vAlign } : {}),
  });
}

export function buildQuickConnectNodeSpec(
  kind: QuickConnectNodeKind,
  isDark: boolean,
  insertStyles: Partial<Record<StyleSourceKind, CopiedElementStyle>>,
): { readonly type: string; readonly props: JsonObject; readonly width: number; readonly height: number } {
  if (kind === 'sticky') {
    const props = buildStickyInsertProps(insertStyles.sticky);
    return { type: BOARD_ELEMENT_TYPES.sticky, props, width: props.width, height: props.height };
  }
  if (kind === 'textbox') {
    const props = buildTextBoxInsertProps(isDark, insertStyles.textbox);
    return { type: BOARD_ELEMENT_TYPES.textbox, props, width: props.width, height: props.height };
  }
  const shapeKind: BoardShapeKind = kind === 'diamond' ? 'diamond' : 'rounded-rect';
  const props = buildShapeInsertProps(shapeKind, insertStyles.shape);
  return { type: BOARD_ELEMENT_TYPES.shape, props, width: props.width, height: props.height };
}

export function buildTextEditorDraft(record: ElementRecord): TextEditorDraft {
  const props = isJsonObject(record.props) ? record.props : {};
  if (record.type === 'connector') {
    return {
      elementId: record.id,
      title: 'Connector Label',
      text: typeof props.label === 'string' ? props.label : '',
      showTypography: false,
    };
  }
  const rawAlign = props.align;
  const align = rawAlign === 'center' || rawAlign === 'right' ? rawAlign : 'left';
  return {
    elementId: record.id,
    title: record.type === BOARD_ELEMENT_TYPES.sticky ? 'Edit Sticky Note' : 'Edit Text',
    text: typeof props.text === 'string' ? props.text : '',
    spans: Array.isArray(props.spans) ? (props.spans as unknown as readonly TextSpan[]) : undefined,
    fontSize: typeof props.fontSize === 'number' ? props.fontSize : 16,
    align,
    showTypography: true,
  };
}

export function buildTextSaveProps(
  record: ElementRecord,
  result: TextEditorResult,
  isDark: boolean,
): JsonObject {
  const current = isJsonObject(record.props) ? record.props : {};
  if (record.type === 'connector') {
    const curStyle = isJsonObject(current.style) ? current.style : {};
    return {
      ...current,
      label: result.text,
      style: {
        ...curStyle,
        labelBackground: curStyle.labelBackground ?? (isDark ? '#1E293B' : '#FFFFFF'),
        labelColor: curStyle.labelColor ?? (isDark ? '#F8FAFC' : '#0F172A'),
      },
    } as JsonObject;
  }
  const next: Record<string, unknown> = {
    ...current,
    text: result.text,
    ...(result.fontSize !== undefined ? { fontSize: result.fontSize } : {}),
    ...(result.align !== undefined ? { align: result.align } : {}),
  };
  if (result.spans && result.spans.length > 0) {
    next.spans = result.spans;
  } else {
    delete next.spans;
  }
  return next as JsonObject;
}

export interface NudgeCoalesceState {
  readonly idsKey: string;
  readonly timestamp: number;
  readonly dx: number;
  readonly dy: number;
}

const NUDGE_COALESCE_WINDOW_MS = 400;

/**
 * Translates unlocked selected elements by (dx, dy), coalescing rapid consecutive
 * keyboard nudges (< 400ms on the same selection) into a single clean Undo step.
 */
export function nudgeSelectedElements(
  engine: CanvasEngine,
  selectedIds: readonly string[],
  dx: number,
  dy: number,
  coalesce?: NudgeCoalesceState | null,
  now = Date.now(),
): NudgeCoalesceState | null {
  const targets = selectedIds
    .map((id) => engine.document.elements[id])
    .filter((rec): rec is ElementRecord => Boolean(rec && !rec.locked));
  if (targets.length === 0) return null;

  const idsKey = targets.map((t) => t.id).join(',');
  let totalDx = dx;
  let totalDy = dy;
  const shouldCoalesce = Boolean(
    coalesce
    && coalesce.idsKey === idsKey
    && now - coalesce.timestamp < NUDGE_COALESCE_WINDOW_MS
    && engine.canUndo,
  );
  if (shouldCoalesce && coalesce) {
    engine.undo();
    totalDx = coalesce.dx + dx;
    totalDy = coalesce.dy + dy;
  }

  engine.transaction('Nudge selection', (tx) => {
    for (const id of targets.map((t) => t.id)) {
      const rec = engine.document.elements[id];
      if (!rec || rec.locked) continue;
      const m = rec.transform.matrix;
      tx.setTransform(rec.id, { matrix: [m[0], m[1], m[2], m[3], m[4] + totalDx, m[5] + totalDy] });
    }
  });
  return { idsKey, timestamp: now, dx: totalDx, dy: totalDy };
}

/** Extracts normalized rotation angle in degrees (-180..180) from an element's transform matrix. */
export function getElementRotationDegrees(record: ElementRecord | undefined): number {
  if (!record) return 0;
  const [a, b] = record.transform.matrix;
  const deg = (Math.atan2(b, a) * 180) / Math.PI;
  return Math.abs(deg) < 0.5 ? 0 : deg;
}

/** Resets rotation to 0 degrees around each selected element's visual center in one transaction. */
export function resetSelectionRotation(engine: CanvasEngine, selectedIds: readonly string[]): boolean {
  const targets = selectedIds
    .map((id) => engine.document.elements[id])
    .filter((rec): rec is ElementRecord => Boolean(rec && !rec.locked && Math.abs(getElementRotationDegrees(rec)) >= 0.5));
  if (targets.length === 0) return false;

  engine.transaction('Reset rotation', (tx) => {
    for (const rec of targets) {
      const [a, b, c, d, e, f] = rec.transform.matrix;
      const scaleX = Math.hypot(a, b) || 1;
      const scaleY = Math.hypot(c, d) || 1;
      const signY = a * d - b * c < 0 ? -1 : 1;
      const bounds = getElementDrawBounds(engine.scene, rec.id);
      const localW = isJsonObject(rec.props) && typeof rec.props.width === 'number' ? rec.props.width : 0;
      const localH = isJsonObject(rec.props) && typeof rec.props.height === 'number' ? rec.props.height : 0;
      let nextE = e;
      let nextF = f;
      if (bounds && localW > 0 && localH > 0) {
        const cx = bounds[0] + bounds[2] * 0.5;
        const cy = bounds[1] + bounds[3] * 0.5;
        nextE = cx - (localW * scaleX) * 0.5;
        nextF = cy - (localH * scaleY * signY) * 0.5;
      }
      tx.setTransform(rec.id, {
        matrix: [scaleX, 0, 0, scaleY * signY, nextE, nextF],
      });
    }
  });
  return true;
}

/** Toggles Bold, Italic, or Underline across all selected text-bearing elements. */
export function toggleSelectionTypography(
  engine: CanvasEngine,
  selectedIds: readonly string[],
  style: 'bold' | 'italic' | 'underline',
): boolean {
  const records = selectedIds
    .map((id) => engine.document.elements[id])
    .filter((rec): rec is ElementRecord => Boolean(rec));
  const shared = getSharedSelectionStyle(records);
  if (!shared.hasText) return false;
  const patch = style === 'bold'
    ? { fontWeight: (shared.commonFontWeight ?? 400) >= 600 ? 400 : 700 }
    : style === 'italic'
      ? { italic: !shared.commonItalic }
      : { underline: !shared.commonUnderline };
  let applied = 0;
  engine.transaction(`Toggle ${style}`, (tx) => {
    for (const rec of records) {
      const next = applyBatchStylePatch(rec, patch);
      if (next) {
        tx.setProps(rec.id, next);
        applied += 1;
      }
    }
  });
  return applied > 0;
}

/** Opens the photo library and replaces the asset on a selected photo element in place. */
export async function pickAndReplacePhotoAsset(
  engine: CanvasEngine,
  boardId: string,
  record: ElementRecord,
): Promise<string | null> {
  if (!isPhotoElement(record)) return null;
  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) throw new Error('Photo library permission was denied');
  const picked = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
    quality: 0.9,
  });
  if (picked.canceled || !picked.assets[0]) return null;
  const pickedAsset = picked.assets[0];
  const { asset } = await importLocalMediaAsset(boardId, pickedAsset.uri, {
    mimeType: pickedAsset.mimeType ?? undefined,
  });
  const patchResult = applyPhotoStylePatch(record, {
    assetId: asset.id,
    crop: null,
    ...(pickedAsset.width && pickedAsset.width > 0 ? { naturalWidth: pickedAsset.width } : {}),
    ...(pickedAsset.height && pickedAsset.height > 0 ? { naturalHeight: pickedAsset.height } : {}),
  });
  if (!patchResult) return null;
  let finalId = record.id;
  engine.transaction('Replace image', (tx) => {
    tx.putAsset(asset);
    if (!patchResult.convertedToRect) {
      tx.setProps(record.id, patchResult.props);
    } else {
      finalId = tx.create(patchResult.type, {
        transform: record.transform,
        order: record.order,
        parentId: record.parentId,
        locked: record.locked,
        props: patchResult.props,
      });
      tx.remove(record.id);
    }
  });
  return finalId;
}

/** Restores a photo element to its natural aspect ratio & dimensions (capped at 960dp) in 1 Undo step. */
export function resetPhotoToOriginalSize(
  engine: CanvasEngine,
  record: ElementRecord,
): string | null {
  if (!isPhotoElement(record)) return null;
  const patchResult = resetPhotoOriginalSizeProps(record);
  if (!patchResult) return null;
  let finalId = record.id;
  engine.transaction('Reset original size', (tx) => {
    if (!patchResult.convertedToRect) {
      tx.setProps(record.id, patchResult.props);
    } else {
      finalId = tx.create(patchResult.type, {
        transform: record.transform,
        order: record.order,
        parentId: record.parentId,
        locked: record.locked,
        props: patchResult.props,
      });
      tx.remove(record.id);
    }
  });
  return finalId;
}

/** Opens the system document picker and replaces a File/PDF card in place (re-rendering PDF page 1 when applicable). */
export async function pickAndReplaceFileAsset(
  engine: CanvasEngine,
  repository: BoardRepository,
  boardId: string,
  record: ElementRecord,
): Promise<boolean> {
  if (record.type !== BOARD_ELEMENT_TYPES.fileCard) return false;
  const picked = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true });
  if (picked.canceled || !picked.assets[0]) return false;
  const file = picked.assets[0];
  const { localUri } = await importLocalMediaAsset(boardId, file.uri, {
    mimeType: file.mimeType ?? undefined,
  });
  const isPdf = (file.mimeType ?? '').toLowerCase().includes('pdf') || file.name.toLowerCase().endsWith('.pdf');
  const rendered = isPdf ? await renderPdfPageAsync(localUri, 0, 560) : null;
  const savedPreview = rendered
    ? await repository.saveBoardAsset(boardId, rendered.base64Png, {
      mimeType: 'image/png',
    })
    : null;
  const curProps = isJsonObject(record.props) ? record.props : {};
  const nextProps = createFileCardProps(file.name, localUri, {
    ...(file.mimeType ? { mimeType: file.mimeType } : {}),
    ...(typeof file.size === 'number' ? { fileSizeBytes: file.size } : {}),
    ...(rendered ? { pageCount: rendered.pageCount } : {}),
    ...(savedPreview ? { previewAssetId: savedPreview.assetId } : {}),
    ...(typeof curProps.description === 'string' ? { description: curProps.description } : {}),
  });
  engine.transaction('Replace file', (tx) => {
    if (savedPreview) tx.putAsset(savedPreview.asset);
    tx.setProps(record.id, nextProps);
  });
  return true;
}

/** Updates a selected shape's cornerRadius cleanly in a single transaction. */
export function commitShapeCornerRadius(engine: CanvasEngine, elementId: string, nextRadius: number): void {
  const rec = engine.document.elements[elementId];
  if (!rec || rec.type !== BOARD_ELEMENT_TYPES.shape || !isJsonObject(rec.props)) return;
  const currentProps = rec.props;
  const clamped = Math.max(0, Math.round(nextRadius));
  if (currentProps.cornerRadius === clamped) return;
  engine.transaction('Adjust corner radius', (tx) => {
    tx.setProps(elementId, { ...currentProps, cornerRadius: clamped } as JsonObject);
  });
}

/** Scales a Text Box's width and fontSize proportionally in one atomic transaction. */
export function commitTextBoxProportionalScale(engine: CanvasEngine, elementId: string, scale: number): void {
  const rec = engine.document.elements[elementId];
  if (!rec || rec.type !== BOARD_ELEMENT_TYPES.textbox || !isJsonObject(rec.props)) return;
  if (!Number.isFinite(scale) || scale <= 0.1) return;
  const currentProps = rec.props;
  const curWidth = typeof currentProps.width === 'number' ? currentProps.width : 240;
  const curFont = typeof currentProps.fontSize === 'number' ? currentProps.fontSize : 20;
  const nextWidth = Math.max(80, Math.min(2400, Math.round(curWidth * scale)));
  const nextFont = Math.max(10, Math.min(96, Math.round(curFont * scale)));
  engine.transaction('Scale text box', (tx) => {
    tx.setProps(elementId, { ...currentProps, width: nextWidth, fontSize: nextFont } as JsonObject);
  });
}

/** Creates a new node at worldPoint and connects it from source in a single atomic transaction (1 Undo). */
export function createQuickConnectedNode(
  engine: CanvasEngine,
  kind: QuickConnectNodeKind,
  source: { readonly elementId: string; readonly portId: string },
  worldPoint: readonly [number, number],
  isDark: boolean,
  insertStyles: Partial<Record<StyleSourceKind, CopiedElementStyle>>,
): string {
  const spec = buildQuickConnectNodeSpec(kind, isDark, insertStyles);
  const srcBounds = getElementDrawBounds(engine.scene, source.elementId);
  const minGap = 56;
  let x = Math.round(worldPoint[0] - spec.width * 0.5);
  let y = Math.round(worldPoint[1] - spec.height * 0.5);
  if (srcBounds) {
    const [sx, sy, sw, sh] = srcBounds;
    if (source.portId === 'right') {
      x = Math.round(Math.max(worldPoint[0], sx + sw + minGap));
    } else if (source.portId === 'left') {
      x = Math.round(Math.min(worldPoint[0] - spec.width, sx - minGap - spec.width));
    } else if (source.portId === 'bottom') {
      y = Math.round(Math.max(worldPoint[1], sy + sh + minGap));
    } else if (source.portId === 'top') {
      y = Math.round(Math.min(worldPoint[1] - spec.height, sy - minGap - spec.height));
    }
  }
  const baseOrder = nextFrontOrder(engine);
  const savedConn = insertStyles.connector;
  const connStyle = savedConn?.connectorStyle
    ? { ...buildDefaultConnectorStyle(isDark, 'connection'), ...savedConn.connectorStyle }
    : buildDefaultConnectorStyle(isDark, 'connection');
  let createdNodeId = '';
  engine.transaction('Add connected item', (tx) => {
    createdNodeId = tx.create(spec.type, { x, y, order: baseOrder, props: spec.props });
    tx.create('connector', {
      order: `${baseOrder}1`,
      props: {
        source: { elementId: source.elementId, portId: source.portId },
        target: { elementId: createdNodeId, portId: oppositeCardinalPort(source.portId) },
        route: savedConn?.connectorRoute ?? 'bezier',
        style: connStyle,
      } as JsonObject,
    });
  });
  return createdNodeId;
}

/**
 * Single-tap on a selected element's connector arrow badge:
 * spawns an aligned sibling node of the same kind/style at +72dp outward and links it
 * with a curved connector in 1 atomic Undo transaction.
 */
export function spawnConnectedSiblingOnPortTap(
  engine: CanvasEngine,
  source: CanvasConnectBlankSource,
  isDark: boolean,
  insertStyles: Partial<Record<StyleSourceKind, CopiedElementStyle>>,
): string | null {
  const sourceRec = engine.document.elements[source.elementId];
  const sourceBounds = getElementDrawBounds(engine.scene, source.elementId);
  if (!sourceRec || !sourceBounds) return null;

  const srcProps = isJsonObject(sourceRec.props) ? sourceRec.props : {};
  let nextType: string = BOARD_ELEMENT_TYPES.sticky;
  let nextProps: JsonObject;
  let width = 180;
  let height = 180;

  if (sourceRec.type === BOARD_ELEMENT_TYPES.sticky) {
    width = typeof srcProps.width === 'number' ? Math.round(srcProps.width) : 180;
    height = typeof srcProps.height === 'number' ? Math.round(srcProps.height) : 180;
    nextType = BOARD_ELEMENT_TYPES.sticky;
    nextProps = { ...srcProps, text: '', width, height } as JsonObject;
  } else if (sourceRec.type === BOARD_ELEMENT_TYPES.shape) {
    width = typeof srcProps.width === 'number' ? Math.round(srcProps.width) : 180;
    height = typeof srcProps.height === 'number' ? Math.round(srcProps.height) : 120;
    nextType = BOARD_ELEMENT_TYPES.shape;
    nextProps = { ...srcProps, text: '', width, height } as JsonObject;
  } else if (sourceRec.type === BOARD_ELEMENT_TYPES.textbox) {
    const built = buildTextBoxInsertProps(isDark, insertStyles.textbox);
    width = built.width;
    height = built.height;
    nextType = BOARD_ELEMENT_TYPES.textbox;
    nextProps = built;
  } else {
    const built = buildStickyInsertProps(insertStyles.sticky);
    width = built.width;
    height = built.height;
    nextType = BOARD_ELEMENT_TYPES.sticky;
    nextProps = built;
  }

  const existing = collectAllElementBounds(engine);
  const spawnRect = resolveNearbySpawnRect(sourceBounds, source.portId, [width, height], 72, existing);
  const baseOrder = nextFrontOrder(engine);
  const savedConn = insertStyles.connector;
  const connStyle = savedConn?.connectorStyle
    ? { ...buildDefaultConnectorStyle(isDark, 'connection'), ...savedConn.connectorStyle }
    : buildDefaultConnectorStyle(isDark, 'connection');

  let createdNodeId = '';
  engine.transaction('Add connected item', (tx) => {
    createdNodeId = tx.create(nextType, {
      x: Math.round(spawnRect[0]),
      y: Math.round(spawnRect[1]),
      order: baseOrder,
      props: nextProps,
    });
    tx.create('connector', {
      order: `${baseOrder}1`,
      props: {
        source: { elementId: source.elementId, portId: source.portId },
        target: { elementId: createdNodeId, portId: oppositeCardinalPort(source.portId) },
        route: savedConn?.connectorRoute ?? 'bezier',
        style: connStyle,
      } as JsonObject,
    });
  });

  return createdNodeId || null;
}

/** Clones selected root elements (and group descendants) shifted by deltaWorld in 1 atomic Undo transaction. */
export function duplicateSelectionByOffset(
  engine: CanvasEngine,
  selectedIds: readonly string[],
  deltaWorld: Point,
): readonly string[] {
  const [dx, dy] = deltaWorld;
  const roots = selectedIds
    .map((id) => engine.document.elements[id])
    .filter((rec): rec is ElementRecord => Boolean(rec && !rec.locked));
  if (roots.length === 0) return [];

  const allElements = Object.values(engine.document.elements);
  const collectSubtree = (rootId: string, out: ElementRecord[]) => {
    const rec = engine.document.elements[rootId];
    if (!rec) return;
    out.push(rec);
    for (const child of allElements) {
      if (child.parentId === rootId) collectSubtree(child.id, out);
    }
  };

  const orderedRecords: ElementRecord[] = [];
  const seen = new Set<string>();
  for (const root of roots) {
    const sub: ElementRecord[] = [];
    collectSubtree(root.id, sub);
    for (const item of sub) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        orderedRecords.push(item);
      }
    }
  }

  const baseOrder = nextFrontOrder(engine);
  const idMap = new Map<string, string>();
  const newRoots: string[] = [];

  engine.transaction('Option-drag duplicate', (tx) => {
    let idx = 0;
    for (const rec of orderedRecords) {
      const m = rec.transform.matrix;
      const isRoot = !rec.parentId || !seen.has(rec.parentId);
      const nextParentId = rec.parentId && idMap.has(rec.parentId) ? (idMap.get(rec.parentId) ?? null) : rec.parentId;
      const matrix: readonly [number, number, number, number, number, number] = isRoot
        ? [m[0], m[1], m[2], m[3], m[4] + dx, m[5] + dy]
        : [m[0], m[1], m[2], m[3], m[4], m[5]];
      const newId = tx.create(rec.type, {
        transform: { matrix },
        order: isRoot ? (idx === 0 ? baseOrder : `${baseOrder}${idx}`) : rec.order,
        parentId: nextParentId,
        props: rec.props,
      });
      idMap.set(rec.id, newId);
      if (isRoot) newRoots.push(newId);
      idx += 1;
    }
  });

  return newRoots;
}

/** Human-readable chip label for a recognized drawn geometric shape (all 13 Freeform families). */
export function recognizedShapeLabel(recognized: RecognizedDrawnShape): string {
  if (recognized.kind === 'line') return 'Snap to Line';
  if (recognized.kind === 'arrow') return 'Snap to Arrow';
  if (recognized.kind === 'polyline-90') return 'Snap to L-Bend';
  if (recognized.kind === 'arc') return 'Snap to Arc';
  switch (recognized.shapeKind) {
    case 'circle': return 'Snap to Circle';
    case 'ellipse': return 'Snap to Ellipse';
    case 'rounded-rect': return 'Snap to Box';
    case 'diamond': return 'Snap to Diamond';
    case 'triangle': return 'Snap to Triangle';
    case 'pentagon': return 'Snap to Pentagon';
    case 'hexagon': return 'Snap to Hexagon';
    case 'star': return 'Snap to Star';
    case 'cloud': return 'Snap to Cloud';
    case 'heart': return 'Snap to Heart';
  }
}

/** Replaces a hand-drawn pen stroke with a crisp vector shape, arrow, arc, L-bend, or line in one Undo step. */
export function replacePenStrokeWithRecognized(
  engine: CanvasEngine,
  strokeId: string,
  recognized: RecognizedDrawnShape,
  isDark: boolean,
): string | null {
  const strokeRec = engine.document.elements[strokeId];
  if (!strokeRec) return null;
  const rawStroke = isJsonObject(strokeRec.props) && isJsonObject(strokeRec.props.stroke)
    ? strokeRec.props.stroke
    : {};
  const inkColor = typeof rawStroke.color === 'string' && rawStroke.color.startsWith('#')
    ? rawStroke.color
    : (isDark ? '#E2E8F0' : '#1E293B');

  let createdId = '';
  engine.transaction('Snap to shape', (tx) => {
    if (recognized.kind === 'line' || recognized.kind === 'arrow') {
      createdId = tx.create('connector', {
        order: strokeRec.order,
        props: {
          source: { point: [Math.round(recognized.from[0]), Math.round(recognized.from[1])] },
          target: { point: [Math.round(recognized.to[0]), Math.round(recognized.to[1])] },
          route: 'straight',
          style: {
            ...buildDefaultConnectorStyle(isDark, recognized.kind === 'arrow' ? 'arrow' : 'line'),
            color: inkColor,
          },
        } as JsonObject,
      });
    } else if (recognized.kind === 'polyline-90') {
      const [p0, p1, p2] = recognized.points;
      const minX = Math.min(p0[0], p1[0], p2[0]);
      const minY = Math.min(p0[1], p1[1], p2[1]);
      createdId = tx.create('path', {
        transform: { matrix: [1, 0, 0, 1, Math.round(minX), Math.round(minY)] },
        order: strokeRec.order,
        props: {
          contours: [{
            from: [p0[0] - minX, p0[1] - minY],
            closed: false,
            segments: [
              { kind: 'line', to: [p1[0] - minX, p1[1] - minY] },
              { kind: 'line', to: [p2[0] - minX, p2[1] - minY] },
            ],
          }],
          stroke: { color: inkColor, width: 3, cap: 'round', join: 'round' },
        } as JsonObject,
      });
    } else if (recognized.kind === 'arc') {
      const minX = Math.min(recognized.from[0], recognized.control[0], recognized.to[0]);
      const minY = Math.min(recognized.from[1], recognized.control[1], recognized.to[1]);
      createdId = tx.create('path', {
        transform: { matrix: [1, 0, 0, 1, Math.round(minX), Math.round(minY)] },
        order: strokeRec.order,
        props: {
          contours: [{
            from: [recognized.from[0] - minX, recognized.from[1] - minY],
            closed: false,
            segments: [{
              kind: 'quad',
              control: [recognized.control[0] - minX, recognized.control[1] - minY],
              to: [recognized.to[0] - minX, recognized.to[1] - minY],
            }],
          }],
          stroke: { color: inkColor, width: 3, cap: 'round', join: 'round' },
        } as JsonObject,
      });
    } else {
      const props = createShapeProps(recognized.shapeKind, {
        width: Math.max(24, Math.round(recognized.width)),
        height: Math.max(24, Math.round(recognized.height)),
        fill: 'transparent',
        strokeStyle: 'solid',
        strokeColor: inkColor,
        strokeWidth: 3,
      });
      createdId = tx.create(BOARD_ELEMENT_TYPES.shape, {
        x: Math.round(recognized.x),
        y: Math.round(recognized.y),
        order: strokeRec.order,
        props,
      });
    }
    tx.remove(strokeId);
  });
  return createdId || null;
}
