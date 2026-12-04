import {
  getElementDrawBounds, isJsonObject,
  type CanvasEngine, type ElementRecord, type JsonObject, type Rect, type TextSpan,
} from '@canvexa/core';
import {
  BOARD_ELEMENT_TYPES, createShapeProps, createStickyProps, createTextBoxProps, STICKY_COLORS,
  type BoardShapeKind, type BoardShapeProps, type StickyNoteProps, type TextBoxProps,
} from '../elements';
import type { QuickLineKind } from './ShapePickerSheet';
import type { CopiedElementStyle } from './StyleClipboard';
import type { TextEditorDraft, TextEditorResult } from './TextEditorModal';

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
