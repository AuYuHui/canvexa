import { previewDashContours } from './dash.js';
import type { CanvasEngine } from './engine.js';
import { point, rectangle, WORLD_LIMIT } from './math.js';
import { shapeBounds, shapeLayerBounds } from './shape.js';
import type { JsonValue, Matrix2D, Point, PreparedElement, Rect, SceneElement, SceneSnapshot, SceneStamp, ShapeDraw } from './types.js';
import { check, copyJson, id, integer, isJsonObject, isObject } from './validation.js';
import { isScenePointVisible, localPoint, singleShape } from './view.js';

export type PathControlAddress =
  | { readonly contour: number; readonly part: 'from' }
  | { readonly contour: number; readonly segment: number; readonly part: 'to' | 'control' | 'control1' | 'control2' };

/** A stable handle on one coordinate of a prepared shape, backed by one author Point property. */
export interface PathControlDefinition {
  readonly id: string;
  readonly property: string;
  readonly address: PathControlAddress;
  readonly axis?: 'x' | 'y' | 'both';
  readonly bounds?: Rect;
  readonly step?: number;
}

export interface PathControlHandle {
  readonly address: PathControlAddress;
  readonly controlId?: string;
  readonly world: Point;
  readonly anchor?: Point;
}

export interface PathControlCommand {
  readonly id: string;
  readonly elementGeneration: number;
  readonly base: SceneStamp;
  readonly address: PathControlAddress;
  readonly controlId?: string;
  readonly world: Point;
}

export interface PathControlPreview {
  readonly shape: ShapeDraw;
  readonly bounds: Rect;
  readonly local: Point;
  readonly offset: number;
  readonly changed: boolean;
}

function worldPoint([a, b, c, d, x, y]: Matrix2D, [px, py]: Point): Point {
  'worklet';
  return [a * px + c * py + x, b * px + d * py + y];
}

function inDomain([x, y]: Point): boolean {
  'worklet';
  return Math.abs(x) <= WORLD_LIMIT && Math.abs(y) <= WORLD_LIMIT;
}

function sameAddress(a: PathControlAddress, b: PathControlAddress): boolean {
  'worklet';
  return a.contour === b.contour && a.part === b.part
    && (a.part === 'from' || ('segment' in b && a.segment === b.segment));
}

function locatePathControl(shape: ShapeDraw, address: PathControlAddress): { local: Point; anchor?: Point } | null {
  'worklet';
  const contour = shape.contours[address.contour];
  if (!contour) return null;
  if (address.part === 'from') return { local: contour.from };
  const segment = contour.segments[address.segment];
  if (!segment) return null;
  if (address.part === 'to') return { local: segment.to };
  if (address.part === 'control2' && segment.kind === 'cubic') return { local: segment.control2, anchor: segment.to };
  const anchor = address.segment === 0 ? contour.from : contour.segments[address.segment - 1].to;
  if (address.part === 'control' && segment.kind === 'quad') return { local: segment.control, anchor };
  if (address.part === 'control1' && segment.kind === 'cubic') return { local: segment.control1, anchor };
  return null;
}

export function normalizePathControls(input: unknown): readonly PathControlDefinition[] {
  check(Array.isArray(input) && input.length > 0 && input.length <= 16, 'INVALID_PATH_CONTROLS', 'Expected 1–16 path controls');
  const controls: PathControlDefinition[] = [];
  for (const raw of input as readonly unknown[]) {
    check(isObject(raw), 'INVALID_PATH_CONTROLS', 'Expected a control descriptor');
    const { id: key, property, address: value, axis, bounds, step } = raw;
    id(key, 'path control ID');
    id(property, 'path control property');
    check(isObject(value), 'INVALID_PATH_CONTROLS', 'Expected a path control address');
    const { part, contour, segment } = value;
    integer(contour, 0, 'contour index');
    let address: PathControlAddress;
    if (part === 'from') address = Object.freeze({ contour, part });
    else {
      integer(segment, 0, 'segment index');
      check(part === 'to' || part === 'control' || part === 'control1' || part === 'control2',
        'INVALID_PATH_CONTROLS', 'Unknown path control address');
      address = Object.freeze({ contour, segment, part });
    }
    check(axis === undefined || axis === 'x' || axis === 'y' || axis === 'both', 'INVALID_PATH_CONTROLS', 'Invalid control axis');
    check(step === undefined || (typeof step === 'number' && step >= 0.0001 && step <= WORLD_LIMIT),
      'INVALID_PATH_CONTROLS', 'Invalid control step');
    const limit = bounds === undefined ? undefined : rectangle(bounds);
    check(!limit || (limit[2] > 0 && limit[3] > 0 && inDomain([limit[0] + limit[2], limit[1] + limit[3]])),
      'INVALID_PATH_CONTROLS', 'Invalid control bounds');
    check(!controls.some((control) => control.id === key || control.property === property || sameAddress(control.address, address)),
      'INVALID_PATH_CONTROLS', 'Control IDs, properties and addresses must be unique');
    controls.push(Object.freeze({ id: key, property, address, ...(axis === undefined ? {} : { axis }),
      ...(limit ? { bounds: limit } : {}), ...(step === undefined ? {} : { step }) }));
  }
  return Object.freeze(controls);
}

/** Check that the JSON binding exactly addresses the descriptor's current rendered point. */
export function validatePathControlBindings(prepared: PreparedElement, props: JsonValue, controls: readonly PathControlDefinition[]): void {
  const shape = singleShape(prepared.draw);
  check(shape && !shape.imageFill && isJsonObject(props), 'INVALID_PATH_CONTROLS', 'Path controls require one vector shape and object props');
  for (const control of controls) {
    check(Object.hasOwn(props, control.property), 'INVALID_PATH_CONTROLS', 'Missing control property ' + control.property);
    const author = point(props[control.property], 'path control property');
    const actual = locatePathControl(shape, control.address);
    const bounds = control.bounds;
    check(actual && actual.local[0] === author[0] && actual.local[1] === author[1]
      && (!bounds || (author[0] >= bounds[0] && author[0] <= bounds[0] + bounds[2]
        && author[1] >= bounds[1] && author[1] <= bounds[1] + bounds[3])),
    'INVALID_PATH_CONTROLS', 'Control property must match a rendered point within its allowed bounds');
  }
}

/** Projects the author vertices and Bézier handles into the current scene. */
export function pathControlHandles(shape: ShapeDraw, matrix: Matrix2D, controls?: readonly PathControlDefinition[]): readonly PathControlHandle[] {
  'worklet';
  const handles: PathControlHandle[] = [];
  if (controls) {
    for (const { id: controlId, address } of controls) {
      const handle = locatePathControl(shape, address);
      if (handle) handles.push({ controlId, address, world: worldPoint(matrix, handle.local),
        ...(handle.anchor ? { anchor: worldPoint(matrix, handle.anchor) } : {}) });
    }
    return handles;
  }
  for (let contour = 0; contour < shape.contours.length; contour++) {
    const { from, segments } = shape.contours[contour];
    let start = worldPoint(matrix, from);
    handles.push({ address: { contour, part: 'from' }, world: start });
    for (let segment = 0; segment < segments.length; segment++) {
      const item = segments[segment], to = worldPoint(matrix, item.to);
      if (item.kind === 'quad') {
        handles.push({ address: { contour, segment, part: 'control' }, world: worldPoint(matrix, item.control), anchor: start });
      } else if (item.kind === 'cubic') {
        handles.push({ address: { contour, segment, part: 'control1' }, world: worldPoint(matrix, item.control1), anchor: start },
          { address: { contour, segment, part: 'control2' }, world: worldPoint(matrix, item.control2), anchor: to });
      }
      handles.push({ address: { contour, segment, part: 'to' }, world: to });
      start = to;
    }
  }
  return handles;
}

function solveControlAxis(value: number, initial: number, step: number | undefined, lower: number, upper: number): number {
  'worklet';
  if (Math.abs(value - initial) <= 1e-9) return initial;
  const snapped = step === undefined ? value : Math.round(value / step) * step;
  return Math.max(lower, Math.min(upper, snapped));
}

/** Uses the same coordinate and stroke rules for the UI preview and author commit. */
export function solvePathControl(shape: ShapeDraw, matrix: Matrix2D, address: PathControlAddress, world: Point,
  control?: PathControlDefinition): PathControlPreview | null {
  'worklet';
  if (!inDomain(world) || (control && !sameAddress(control.address, address))) return null;
  const at = locatePathControl(shape, address);
  if (!at) return null;
  const old = at.local;
  const [x, y] = localPoint(matrix, ...world);
  const limit = control?.bounds;
  const local: Point = control ? [
    control.axis === 'y' ? old[0] : solveControlAxis(x, old[0], control.step, limit?.[0] ?? -WORLD_LIMIT, limit ? limit[0] + limit[2] : WORLD_LIMIT),
    control.axis === 'x' ? old[1] : solveControlAxis(y, old[1], control.step, limit?.[1] ?? -WORLD_LIMIT, limit ? limit[1] + limit[3] : WORLD_LIMIT),
  ] : [x, y];
  if (!inDomain(local)) return null;
  const contour = shape.contours[address.contour];
  let next: ShapeDraw['contours'][number];
  if (address.part === 'from') {
    next = { ...contour, from: local };
  } else {
    const { part } = address;
    const segments = contour.segments.slice();
    segments[address.segment] = { ...segments[address.segment], [part]: local };
    next = { ...contour, segments };
  }
  const offset = Math.hypot(local[0] - old[0], local[1] - old[1]);
  if (offset <= 1e-9) return { shape, local: old, bounds: shapeBounds(shape), changed: false, offset: 0 };
  const contours = shape.contours.slice();
  contours[address.contour] = next;
  const { strokeContours: _oldStrokeContours, ...style } = shape;
  let preview: ShapeDraw = { ...style, contours };
  if (shape.stroke?.dash) {
    const dash = shape.stroke.dash;
    const strokeContours = previewDashContours(contours, dash.length % 2 ? [...dash, ...dash] : dash, shape.stroke.dashOffset ?? 0);
    if (!strokeContours) return null;
    preview = { ...preview, strokeContours };
  }
  if (preview.effects || preview.shaderFill) {
    const [, , width, height] = shapeLayerBounds(preview);
    if (width > 4096 || height > 4096 || width * height > 4_194_304) return null;
  }
  const bounds = shapeBounds(preview);
  const [left, top, width, height] = bounds;
  const corners: readonly Point[] = [[left, top], [left + width, top], [left, top + height], [left + width, top + height]];
  if (!corners.every((point) => inDomain(point) && inDomain(worldPoint(matrix, point)))) return null;
  return { shape: preview, local, bounds, changed: true, offset };
}

/** Checks whether intrinsic path edits can retain the installed placement for a synchronous preview. */
export function getEditableCanvasPath({ scene, document }: Pick<CanvasEngine, 'scene' | 'document'>, id: string): ShapeDraw | null {
  const element = scene.elements[id];
  const author = document.elements[id];
  if (!element || !author || (author.type !== 'path' && !element.pathControls) || element.status !== 'ready' || element.locked
    || element.hiddenByCollapse || element.effectiveOpacity === 0 || author.layout?.x || author.layout?.y) return null;
  for (let ancestor = element.parentId; ancestor !== null; ancestor = document.elements[ancestor].parentId) {
    if (document.elements[ancestor].layout?.flow) return null;
  }
  const shape = singleShape(element.draw);
  return shape?.imageFill ? null : shape;
}

export function planPathControlEdit(engine: CanvasEngine, command: PathControlCommand) {
  const { id, address, base, world, elementGeneration, controlId } = command;
  const { stamp, elements } = engine.scene;
  const before = elements[id];
  check(stamp.documentId === base.documentId && stamp.documentGeneration === base.documentGeneration
    && stamp.documentRevision === base.documentRevision && stamp.sceneRevision === base.sceneRevision
    && stamp.registryRevision === base.registryRevision && stamp.metricsRevision === base.metricsRevision
    && before?.elementGeneration === elementGeneration, 'PATH_EDIT_CONFLICT', 'Path changed during editing');
  const shape = getEditableCanvasPath(engine, id);
  const props = engine.document.elements[id]?.props;
  check(shape && props && isJsonObject(props), 'PATH_EDIT_UNAVAILABLE', 'Path is unavailable for an intrinsic geometry edit');
  const control = before.pathControls?.find((item) => item.id === controlId && sameAddress(item.address, address));
  check(control || (!before.pathControls && controlId === undefined), 'PATH_EDIT_UNAVAILABLE', 'Unknown control binding');
  const handles = pathControlHandles(shape, before.worldMatrix, before.pathControls);
  const original = handles.find((handle) => handle.controlId === controlId && sameAddress(handle.address, address));
  check(original && isScenePointVisible(engine.scene, id, original.world), 'PATH_EDIT_UNAVAILABLE', 'Path handle is clipped');
  const preview = solvePathControl(shape, before.worldMatrix, address, world, control);
  check(preview, 'INVALID_PATH_EDIT', 'Path handle edit exceeds the geometry budget');
  if (!preview.changed) return null;
  const nextProps = copyJson({ ...props, ...(control ? { [control.property]: preview.local } : { contours: preview.shape.contours }) });
  return { nextProps, preview, control };
}

/** A plug-in must publish the same shape and leave non-previewed dependencies intact. */
export function assertPathControlProjection(id: string, before: SceneSnapshot, next: SceneSnapshot, expected: PathControlPreview): void {
  const fields = (node: SceneElement) => [node.worldMatrix, node.ports, node.clip, node.clipShape, node.effectiveOpacity, node.semantics];
  const edited = next.elements[id];
  check(JSON.stringify(edited.draw) === JSON.stringify([expected.shape]) && JSON.stringify(edited.bounds) === JSON.stringify(expected.bounds)
    && JSON.stringify(fields(edited)) === JSON.stringify(fields(before.elements[id])),
  'PATH_EDIT_DIVERGED', 'Custom path preparation differs from the control preview');
  const descendants = new Set([id]);
  for (const key of next.order) {
    const node = next.elements[key];
    if (node.parentId === null || !descendants.has(node.parentId)) continue;
    check(JSON.stringify(node.worldMatrix) === JSON.stringify(before.elements[key].worldMatrix),
      'PATH_EDIT_DIVERGED', 'Custom path edit changes child placement');
    descendants.add(key);
  }
}

export function commitCanvasPathControl(engine: CanvasEngine, command: PathControlCommand) {
  return engine.commitPathControl(command);
}
