import {
  getElementDrawBounds, isJsonObject,
  type CanvasEngine, type ElementRecord, type JsonObject, type Rect, type TextSpan,
} from '@canvexa/core';
import * as ImagePicker from 'expo-image-picker';
import {
  applyBatchStylePatch, applyPhotoStylePatch, BOARD_ELEMENT_TYPES, createShapeProps,
  createStickyProps, createTextBoxProps, getSharedSelectionStyle, isPhotoElement, STICKY_COLORS,
  type BoardShapeKind, type BoardShapeProps, type StickyNoteProps, type TextBoxProps,
} from '../elements';
import { importLocalMediaAsset } from '../storage';
import type { QuickConnectNodeKind } from './QuickConnectPopover';
import type { QuickLineKind } from './ShapePickerSheet';
import type { CopiedElementStyle, StyleSourceKind } from './StyleClipboard';
import type { TextEditorDraft, TextEditorResult } from './TextEditorModal';

export type BoardElementHandleMode = 'default' | 'textbox' | 'rounded-rect';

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

/** Builds per-element handle mode map for CanvasView (TextBox 2-blue+1-green & Rounded-Rect corner knob). */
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
    }
  }
  return map;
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

/** Builds the default Freeform connector style object (theme-aware label pill). */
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

/** Translates unlocked selected elements by (dx, dy) in one atomic undoable transaction. */
export function nudgeSelectedElements(
  engine: CanvasEngine,
  selectedIds: readonly string[],
  dx: number,
  dy: number,
): boolean {
  const targets = selectedIds
    .map((id) => engine.document.elements[id])
    .filter((rec): rec is ElementRecord => Boolean(rec && !rec.locked));
  if (targets.length === 0) return false;
  engine.transaction('Nudge selection', (tx) => {
    for (const rec of targets) {
      const m = rec.transform.matrix;
      tx.setTransform(rec.id, { matrix: [m[0], m[1], m[2], m[3], m[4] + dx, m[5] + dy] });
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
  const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.9 });
  if (picked.canceled || !picked.assets[0]) return null;
  const { asset } = await importLocalMediaAsset(boardId, picked.assets[0].uri, {
    mimeType: picked.assets[0].mimeType ?? undefined,
  });
  const patchResult = applyPhotoStylePatch(record, { assetId: asset.id, crop: null });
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
  const x = Math.round(worldPoint[0] - spec.width * 0.5);
  const y = Math.round(worldPoint[1] - spec.height * 0.5);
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
