import type { CanvasAppearanceTimeline } from './appearance-timeline.js';
import type { ElementEffect } from './effect-plugin.js';
import type { CanvasEngine } from './engine.js';
import type { TransformTimeline } from './transform-timeline.js';
import type {
  Commit, CreateElementSugarInput, DuplicateResult, ElementLayout, ElementRecord, JsonValue, Point, Rect, SceneElement, TransformData,
} from './types.js';
import { check, isJsonObject, isObject } from './validation.js';

export interface ElementPatch {
  readonly x?: number;
  readonly y?: number;
  readonly props?: JsonValue;
  readonly transform?: TransformData;
  readonly layout?: ElementLayout | null;
  readonly animation?: TransformTimeline | null;
  readonly appearanceAnimation?: CanvasAppearanceTimeline | null;
  readonly effect?: ElementEffect | null;
  readonly locked?: boolean;
  readonly collapsed?: boolean;
  readonly parentId?: string | null;
  readonly order?: string;
  readonly [prop: string]: unknown;
}

export interface ElementQuery {
  readonly type?: string;
  readonly parentId?: string | null;
  readonly locked?: boolean;
  readonly collapsed?: boolean;
  readonly status?: SceneElement['status'];
  readonly props?: Readonly<Record<string, JsonValue>>;
}

export type ElementPredicate = (record: ElementRecord, scene: SceneElement) => boolean;

export interface GroupOptions {
  readonly id?: string;
  readonly label?: string;
}

/**
 * Readonly proxy handle for an element (§4.2, §13.1).
 * Never exposes mutable SceneNode/ElementRecord; mutations dispatch through Command Dispatcher.
 */
export interface ElementHandle {
  readonly id: string;
  readonly exists: boolean;
  readonly record: ElementRecord | undefined;
  readonly scene: SceneElement | undefined;
  readonly type: string | undefined;
  readonly parentId: string | null | undefined;
  readonly props: JsonValue | undefined;
  readonly transform: TransformData | undefined;
  readonly bounds: Rect | null;
  readonly worldBounds: Rect | null;
  readonly x: number | undefined;
  readonly y: number | undefined;
  readonly locked: boolean;
  readonly collapsed: boolean;
  set(patch: ElementPatch): Commit | null;
  remove(): Commit | null;
  duplicate(worldOffset?: Point): DuplicateResult;
  connections(portId?: string): readonly string[];
}

const RESERVED_PATCH_KEYS = new Set<string>([
  'x', 'y', 'props', 'transform', 'layout', 'animation', 'appearanceAnimation',
  'effect', 'locked', 'collapsed', 'parentId', 'order',
]);

export function nextGeneratedId(elements: Readonly<Record<string, ElementRecord>>, prefix: string): string {
  const safePrefix = prefix.replace(/[^a-zA-Z0-9_.-]/g, '-').slice(0, 64) || 'el';
  let index = 1;
  while (Object.hasOwn(elements, `${safePrefix}-${index}`)) index += 1;
  return `${safePrefix}-${index}`;
}

export function applyElementPatch(engine: CanvasEngine, elementId: string, patch: ElementPatch): Commit | null {
  check(isObject(patch), 'INVALID_PATCH', 'Expected an element patch object');
  const existing = engine.document.elements[elementId];
  check(existing, 'UNKNOWN_ELEMENT', 'Unknown element ' + elementId);
  check(!(patch.transform !== undefined && (patch.x !== undefined || patch.y !== undefined)),
    'INVALID_TRANSFORM', 'Cannot specify both transform and x/y coordinates in the same patch');

  const extraProps: Record<string, JsonValue> = {};
  let hasExtraProps = false;
  for (const [key, value] of Object.entries(patch)) {
    if (RESERVED_PATCH_KEYS.has(key) || value === undefined) continue;
    extraProps[key] = value as JsonValue;
    hasExtraProps = true;
  }

  return engine.transaction('Update ' + elementId, (tx) => {
    if (patch.locked === false) tx.setLocked(elementId, false);
    if (patch.parentId !== undefined || patch.order !== undefined) {
      tx.reparent(elementId, patch.parentId === undefined ? existing.parentId : patch.parentId, patch.order);
    }
    if (patch.transform !== undefined) {
      tx.setTransform(elementId, patch.transform);
    } else if (patch.x !== undefined || patch.y !== undefined) {
      const [a, b, c, d, txVal, tyVal] = existing.transform.matrix;
      const nextX = patch.x === undefined ? txVal : patch.x;
      const nextY = patch.y === undefined ? tyVal : patch.y;
      check(typeof nextX === 'number' && Number.isFinite(nextX) && typeof nextY === 'number' && Number.isFinite(nextY),
        'INVALID_TRANSFORM', 'Element x/y coordinates must be finite numbers');
      tx.setTransform(elementId, {
        ...(existing.transform.pivot ? { pivot: existing.transform.pivot } : {}),
        matrix: [a, b, c, d, nextX, nextY],
      });
    }
    if (patch.props !== undefined || hasExtraProps) {
      if (patch.props !== undefined && !isJsonObject(patch.props)) {
        check(!hasExtraProps, 'INVALID_PROPS', 'Cannot merge top-level prop keys into non-object props');
        tx.setProps(elementId, patch.props);
      } else {
        const base = isJsonObject(existing.props) ? existing.props : {};
        const explicit = patch.props !== undefined && isJsonObject(patch.props) ? patch.props : {};
        tx.setProps(elementId, { ...base, ...explicit, ...extraProps });
      }
    }
    if (patch.layout !== undefined) tx.setLayout(elementId, patch.layout === null ? undefined : patch.layout);
    if (patch.animation !== undefined) tx.setAnimation(elementId, patch.animation === null ? undefined : patch.animation);
    if (patch.appearanceAnimation !== undefined) {
      tx.setAppearanceAnimation(elementId, patch.appearanceAnimation === null ? undefined : patch.appearanceAnimation);
    }
    if (patch.effect !== undefined) tx.setEffect(elementId, patch.effect === null ? undefined : patch.effect);
    if (patch.collapsed !== undefined) tx.setCollapsed(elementId, patch.collapsed);
    if (patch.locked === true) tx.setLocked(elementId, true);
  });
}

export function createElementHandle(engine: CanvasEngine, elementId: string): ElementHandle {
  const handle: ElementHandle = {
    id: elementId,
    get exists(): boolean { return Object.hasOwn(engine.document.elements, elementId); },
    get record(): ElementRecord | undefined { return engine.document.elements[elementId]; },
    get scene(): SceneElement | undefined { return engine.scene.elements[elementId]; },
    get type(): string | undefined { return engine.document.elements[elementId]?.type; },
    get parentId(): string | null | undefined { return engine.document.elements[elementId]?.parentId; },
    get props(): JsonValue | undefined { return engine.document.elements[elementId]?.props; },
    get transform(): TransformData | undefined { return engine.document.elements[elementId]?.transform; },
    get bounds(): Rect | null { return engine.scene.elements[elementId]?.bounds ?? null; },
    get worldBounds(): Rect | null { return engine.scene.elements[elementId]?.worldBounds ?? null; },
    get x(): number | undefined { return engine.document.elements[elementId]?.transform.matrix[4]; },
    get y(): number | undefined { return engine.document.elements[elementId]?.transform.matrix[5]; },
    get locked(): boolean { return Boolean(engine.scene.elements[elementId]?.locked); },
    get collapsed(): boolean { return Boolean(engine.scene.elements[elementId]?.collapsed); },
    set(patch: ElementPatch): Commit | null { return engine.set(elementId, patch); },
    remove(): Commit | null { return engine.remove(elementId); },
    duplicate(worldOffset?: Point): DuplicateResult {
      let duplicated: DuplicateResult | undefined;
      engine.transaction('Duplicate ' + elementId, (tx) => {
        duplicated = tx.duplicate([elementId], worldOffset);
      });
      return duplicated!;
    },
    connections(portId?: string): readonly string[] { return engine.getConnections(elementId, portId); },
  };
  return Object.freeze(handle);
}

export function findElements(engine: CanvasEngine, predicateOrQuery: ElementPredicate | ElementQuery): readonly ElementHandle[] {
  const matches: ElementHandle[] = [];
  const isPredicate = typeof predicateOrQuery === 'function';
  if (!isPredicate) check(isObject(predicateOrQuery), 'INVALID_QUERY', 'Expected a predicate function or query object');
  const query = isPredicate ? undefined : predicateOrQuery as ElementQuery;
  const { document, scene } = engine;
  for (const elementId of scene.order) {
    const record = document.elements[elementId];
    const sceneElement = scene.elements[elementId];
    if (!record || !sceneElement) continue;
    if (isPredicate) {
      if (predicateOrQuery(record, sceneElement)) matches.push(createElementHandle(engine, elementId));
      continue;
    }
    if (query!.type !== undefined && record.type !== query!.type) continue;
    if (query!.parentId !== undefined && record.parentId !== query!.parentId) continue;
    if (query!.locked !== undefined && Boolean(sceneElement.locked) !== query!.locked) continue;
    if (query!.collapsed !== undefined && Boolean(sceneElement.collapsed) !== query!.collapsed) continue;
    if (query!.status !== undefined && sceneElement.status !== query!.status) continue;
    if (query!.props !== undefined) {
      if (!isJsonObject(record.props)) continue;
      const props = record.props;
      let propsOk = true;
      for (const [key, expected] of Object.entries(query!.props)) {
        if (JSON.stringify(props[key]) !== JSON.stringify(expected)) {
          propsOk = false;
          break;
        }
      }
      if (!propsOk) continue;
    }
    matches.push(createElementHandle(engine, elementId));
  }
  return Object.freeze(matches);
}

export function addElement(engine: CanvasEngine, type: string, input?: CreateElementSugarInput): ElementHandle {
  let createdId = '';
  engine.transaction('Add ' + type, (tx) => { createdId = tx.create(type, input); });
  return createElementHandle(engine, createdId);
}

export function removeElements(engine: CanvasEngine, ids: string | readonly string[]): Commit | null {
  if (typeof ids === 'string') return engine.transaction('Remove ' + ids, (tx) => tx.remove(ids));
  check(Array.isArray(ids), 'INVALID_SELECTION', 'Expected an element ID or list of IDs');
  return ids.length ? engine.transaction('Remove elements', (tx) => tx.removeMany(ids)) : null;
}

export function groupElements(engine: CanvasEngine, ids: readonly string[], options?: GroupOptions): ElementHandle {
  const groupId = options?.id ?? nextGeneratedId(engine.document.elements, 'group');
  engine.transaction(options?.label ?? 'Group elements', (tx) => tx.group(groupId, ids));
  return createElementHandle(engine, groupId);
}

export function ungroupElements(engine: CanvasEngine, groupId: string): readonly ElementHandle[] {
  let children: readonly string[] = [];
  engine.transaction('Ungroup ' + groupId, (tx) => { children = tx.ungroup(groupId); });
  return Object.freeze(children.map((childId) => createElementHandle(engine, childId)));
}
