import { sameEndpoint } from './connector.js';
import { readElementEffect } from './effect-plugin.js';
import { createLayoutResolver, flowsIn, readLayout, usesAnchors, type LayoutRegistry } from './layout.js';
import { aroundPoint, equalTransform, identity, invert, multiply, point, transform, transformPoint } from './math.js';
import { connectorProps, endpoint, type Definitions } from './registry.js';
import { readTransformTimeline } from './transform-timeline.js';
import { readAppearanceTimeline } from './appearance-timeline.js';
import { readCanvasAudioWaveform } from './audio-waveform.js';
import type {
  AssetRecord, CanvasDocument, ConnectSugarInput, ConnectorOptions, CreateElementSugarInput, DuplicateResult,
  ElementInput, ElementMeasurement, ElementRecord, Endpoint, JsonValue, Matrix2D, Point, Transaction,
} from './types.js';
import { CanvasError, check, compareKeys, copyJson, dictionary, id, integer, isJsonObject, isObject } from './validation.js';

export const DOCUMENT_LIMIT = 4_194_304;
export const MAX_ELEMENTS = 10_000;
export const MAX_ASSETS = 1_000;
export const MAX_DEPTH = 32;

export interface Draft {
  elements: Record<string, ElementRecord>;
  assets: Record<string, AssetRecord>;
  removed: Set<string>;
}

function orderKey(value: unknown): string {
  check(typeof value === 'string' && /^[a-zA-Z0-9_.-]{1,96}$/.test(value), 'INVALID_ORDER', 'Invalid sibling order key');
  return value;
}

export function readAsset(value: unknown): AssetRecord {
  check(isObject(value), 'INVALID_ASSET', 'Expected an asset record');
  const { id: key, contentId, uri, version, thumbnailUri, audioWaveform } = value;
  id(key, 'asset ID');
  check(typeof contentId === 'string' && contentId.length > 0 && contentId.length <= 256,
    'INVALID_ASSET', 'Invalid asset content ID');
  check(typeof uri === 'string' && uri.length > 0 && uri.length <= 2048, 'INVALID_ASSET', 'Invalid asset URI');
  check(thumbnailUri === undefined || (typeof thumbnailUri === 'string' && thumbnailUri.length > 0 && thumbnailUri.length <= 2048),
    'INVALID_ASSET', 'Invalid thumbnail URI');
  integer(version, 1, 'asset version');
  return Object.freeze({ id: key, contentId, uri, version, ...(thumbnailUri ? { thumbnailUri } : {}),
    ...(audioWaveform === undefined ? {} : { audioWaveform: readCanvasAudioWaveform(audioWaveform) }) });
}

function checkCollapsed(type: string, value: unknown): asserts value is boolean {
  check(typeof value === 'boolean' && (type === 'frame' || type === 'box' || type === 'group'),
    'INVALID_COLLAPSE', 'Collapse requires a Frame, Box or Group and a boolean');
}

function effectFor(type: string, value: unknown) {
  const effect = readElementEffect(value);
  check(!effect || (type !== 'connector' && type !== 'group' && type !== 'box' && type !== 'frame'),
    'INVALID_EFFECT_TARGET', 'Effect plugins apply to a single drawable');
  return effect;
}

export function readRecord(value: unknown): ElementRecord {
  check(isObject(value), 'INVALID_DOCUMENT', 'Expected an element record');
  const { id: key, type, version, parentId, order, props } = value;
  id(key, 'element ID');
  id(type, 'element type');
  integer(version, 1, 'element version');
  if (parentId !== null) id(parentId, 'parent ID');
  check(value.locked === undefined || typeof value.locked === 'boolean', 'INVALID_DOCUMENT', 'Element lock must be boolean');
  if (value.collapsed !== undefined) checkCollapsed(type, value.collapsed);
  const layout = readLayout(value.layout);
  const animation = readTransformTimeline(value.animation);
  const appearanceAnimation = readAppearanceTimeline(value.appearanceAnimation);
  const effect = effectFor(type, value.effect);
  check((!animation && !appearanceAnimation) || type !== 'connector', 'INVALID_TIMELINE', 'Connectors follow animated endpoints');
  return Object.freeze({
    id: key, type, version, parentId, order: orderKey(order),
    transform: transform(value.transform), ...(layout ? { layout } : {}), ...(animation ? { animation } : {}),
    ...(appearanceAnimation ? { appearanceAnimation } : {}),
    ...(value.locked ? { locked: true } : {}), ...(value.collapsed ? { collapsed: true } : {}), props: copyJson(props),
    ...(effect ? { effect } : {}),
  });
}

export function makeDraft(document?: CanvasDocument): Draft {
  return { elements: dictionary(document?.elements), assets: dictionary(document?.assets), removed: new Set() };
}

export function readDocument(serialized: string): { id: string; revision: number; draft: Draft } {
  check(typeof serialized === 'string' && serialized.length <= DOCUMENT_LIMIT, 'DOCUMENT_LIMIT', 'Document exceeds size limit');
  let value: unknown;
  try {
    value = JSON.parse(serialized) as unknown;
  } catch {
    throw new CanvasError('INVALID_DOCUMENT', 'Malformed JSON document');
  }
  check(isObject(value) && value.schemaVersion === 1, 'INVALID_DOCUMENT', 'Unsupported document format');
  id(value.id, 'document ID');
  integer(value.documentRevision, 0, 'document revision');
  check(isObject(value.elements) && isObject(value.assets), 'INVALID_DOCUMENT', 'Missing element or asset dictionary');
  const entries = Object.entries(value.elements);
  const assets = Object.entries(value.assets);
  check(entries.length <= MAX_ELEMENTS && assets.length <= MAX_ASSETS, 'DOCUMENT_LIMIT', 'Too many elements or assets');
  const draft = makeDraft();
  for (const [key, entry] of entries) {
    const record = readRecord(entry);
    check(key === record.id, 'INVALID_DOCUMENT', 'Mismatched element dictionary key');
    draft.elements[key] = record;
  }
  for (const [key, entry] of assets) {
    const record = readAsset(entry);
    check(key === record.id, 'INVALID_DOCUMENT', 'Mismatched asset dictionary key');
    draft.assets[key] = record;
  }
  return { id: value.id, revision: value.documentRevision, draft };
}

export function migrateDocument(draft: Draft, definitions: Definitions) {
  for (const record of Object.values(draft.elements)) {
    const definition = definitions.get(record.type);
    if (definition?.migrate && record.version < definition.version) {
      draft.elements[record.id] = Object.freeze({
        ...record, version: definition.version, props: definition.migrate(record.props, record.version),
      });
    }
  }
}

export function finishDocument(key: string, documentRevision: number, draft: Draft): CanvasDocument {
  integer(documentRevision, 0, 'document revision');
  check(Object.keys(draft.elements).length <= MAX_ELEMENTS && Object.keys(draft.assets).length <= MAX_ASSETS,
    'DOCUMENT_LIMIT', 'Too many elements or assets');
  const document: CanvasDocument = Object.freeze({
    id: key, documentRevision, schemaVersion: 1,
    elements: Object.freeze(draft.elements), assets: Object.freeze(draft.assets),
  });
  check(JSON.stringify(document).length <= DOCUMENT_LIMIT, 'DOCUMENT_LIMIT', 'Document exceeds size limit');
  return document;
}

type LayoutMatrixFor = (record: ElementRecord) => Matrix2D | undefined;

function worldOf(records: Draft['elements'], key: string | null, layoutMatrixFor: LayoutMatrixFor, prohibited?: string): Matrix2D {
  const ancestry: ElementRecord[] = [];
  const seen = new Set<string>();
  while (key !== null) {
    check(key !== prohibited && !seen.has(key) && ancestry.length < MAX_DEPTH,
      'INVALID_TREE', 'Invalid element ancestry');
    const record: ElementRecord | undefined = records[key];
    check(record, 'INVALID_TREE', 'Unknown ancestor ' + key);
    seen.add(key);
    ancestry.push(record);
    key = record.parentId;
  }
  return ancestry.reverse().reduce((matrix, record) => {
    const placement = layoutMatrixFor(record);
    return multiply(matrix, placement ? multiply(placement, record.transform.matrix) : record.transform.matrix);
  }, identity);
}

export function isConnector(record: ElementRecord) {
  return record.type === 'connector' && record.version === 1;
}

function indexChildren(records: readonly ElementRecord[]) {
  const children = new Map<string | null, ElementRecord[]>();
  for (const record of records) {
    const siblings = children.get(record.parentId);
    if (siblings) siblings.push(record);
    else children.set(record.parentId, [record]);
  }
  return children;
}

function collectSubtreeIds(children: ReturnType<typeof indexChildren>, roots: Iterable<string>) {
  const ids = new Set(roots);
  for (const key of ids) {
    for (const child of children.get(key) ?? []) ids.add(child.id);
  }
  return ids;
}

export function elementsHiddenByCollapse(elements: CanvasDocument['elements']): ReadonlySet<string> {
  const records = Object.values(elements);
  const collapsed = records.filter((record) => record.collapsed);
  if (collapsed.length === 0) return new Set();
  const children = indexChildren(records);
  const hidden = collectSubtreeIds(children, collapsed.flatMap(({ id }) => (children.get(id) ?? []).map((child) => child.id)));
  if (!hidden.size) return hidden;
  for (const record of records) {
    if (!isConnector(record)) continue;
    const { source, target } = connectorProps(record.props);
    if ([source, target].some((end) => 'elementId' in end && hidden.has(end.elementId))) hidden.add(record.id);
  }
  return hidden;
}

export function elementLocks(elements: Draft['elements']) {
  const records = Object.values(elements);
  const direct = records.filter(({ locked }) => locked).map(({ id }) => id);
  const ancestors = new Set<string>();
  for (const id of direct) {
    let parent = elements[id].parentId;
    while (parent !== null && elements[parent] && !ancestors.has(parent)) {
      ancestors.add(parent);
      parent = elements[parent].parentId;
    }
  }
  const locked = direct.length ? collectSubtreeIds(indexChildren(records), direct) : new Set<string>();
  return { locked, ancestors };
}

function requireUnlockedAncestry(draft: Draft, key: string | null, unlocking?: ReadonlySet<string>) {
  for (let depth = 0; key !== null && draft.elements[key]; depth += 1) {
    check(depth < MAX_DEPTH, 'INVALID_TREE', 'Invalid element ancestry');
    const record: ElementRecord = draft.elements[key];
    check(!record.locked || unlocking?.has(key), 'ELEMENT_LOCKED', 'Locked element ' + key);
    key = record.parentId;
  }
}

function requireEndpointWritable(draft: Draft, end: Endpoint) {
  if ('elementId' in end) requireUnlockedAncestry(draft, end.elementId);
}

function requireWritableSubtree(locks: ReturnType<typeof elementLocks>, key: string) {
  check(!locks.locked.has(key) && !locks.ancestors.has(key), 'ELEMENT_LOCKED', 'Locked subtree ' + key);
}

function removeTrees(draft: Draft, roots: readonly string[], locks: ReturnType<typeof elementLocks>) {
  if (!roots.length) return;
  const records = Object.values(draft.elements);
  const removed = collectSubtreeIds(indexChildren(records), roots);
  for (const record of records) {
    if (!isConnector(record) || removed.has(record.id)) continue;
    const { source, target } = connectorProps(record.props);
    if ([source, target].some((end) => 'elementId' in end && removed.has(end.elementId))) removed.add(record.id);
  }
  for (const key of removed) {
    const record = draft.elements[key];
    requireWritableSubtree(locks, key);
    if (isConnector(record)) {
      const { source, target } = connectorProps(record.props);
      requireEndpointWritable(draft, source);
      requireEndpointWritable(draft, target);
    }
  }
  for (const key of removed) {
    draft.removed.add(key);
    delete draft.elements[key];
  }
}

function siblingsOf(draft: Draft, parentId: string | null) {
  return Object.values(draft.elements).filter((element) => element.parentId === parentId)
    .sort((left, right) => compareKeys(left.order, right.order));
}

export function copyEndpoint(end: Endpoint, ids: Readonly<Record<string, string>>, [dx, dy]: Point): Endpoint {
  if ('point' in end) return { point: point([end.point[0] + dx, end.point[1] + dy], 'cloned endpoint') };
  return { ...end, elementId: ids[end.elementId] ?? end.elementId };
}

function duplicateTrees(
  draft: Draft, roots: readonly string[], offset: Point, locks: ReturnType<typeof elementLocks>, worldMatrix: (id: string | null) => Matrix2D,
): DuplicateResult {
  if (!roots.length) return Object.freeze({ roots: Object.freeze([]), ids: Object.freeze(dictionary<string>()) });
  const records = Object.values(draft.elements);
  const children = indexChildren(records);
  const copied = collectSubtreeIds(children, roots);
  const selectedRoots = [...new Set(roots)].filter((key) => {
    const parent = draft.elements[key].parentId;
    return parent === null || !copied.has(parent);
  });
  for (const record of records) {
    if (!isConnector(record) || copied.has(record.id)) continue;
    const { source, target } = connectorProps(record.props);
    if ('elementId' in source && 'elementId' in target && copied.has(source.elementId) && copied.has(target.elementId)) {
      copied.add(record.id);
    }
  }
  check(records.length + copied.size <= MAX_ELEMENTS, 'DOCUMENT_LIMIT', 'Too many elements after duplication');
  for (const key of copied) requireWritableSubtree(locks, key);

  const ids = dictionary<string>();
  let sequence = 0;
  for (const key of copied) {
    let candidate: string;
    do candidate = 'copy-' + ++sequence;
    while (Object.hasOwn(draft.elements, candidate) || draft.removed.has(candidate));
    ids[key] = candidate;
  }
  const staged = new Map<string, ElementRecord>();
  const insertionParents = new Set<string | null>();
  const [dx, dy] = offset;
  for (const key of copied) {
    const record = draft.elements[key];
    const copiedParent = record.parentId === null ? undefined : ids[record.parentId];
    let { props, transform: author } = record;
    if (!copiedParent) insertionParents.add(record.parentId);
    if (isConnector(record) && isJsonObject(props)) {
      const { source, target } = connectorProps(props);
      const clonedSource = copyEndpoint(source, ids, offset);
      const clonedTarget = copyEndpoint(target, ids, offset);
      requireEndpointWritable(draft, clonedSource);
      requireEndpointWritable(draft, clonedTarget);
      props = copyJson({ ...props, source: clonedSource, target: clonedTarget });
    } else if (!copiedParent && (dx !== 0 || dy !== 0)) {
      const [a, b, c, d] = invert(worldMatrix(record.parentId));
      const [m0, m1, m2, m3, x, y] = author.matrix;
      author = transform({ ...author, matrix: [m0, m1, m2, m3, x + a * dx + c * dy, y + b * dx + d * dy] });
    }
    staged.set(ids[key], Object.freeze({ ...record, id: ids[key], parentId: copiedParent ?? record.parentId, props, transform: author }));
  }

  for (const parent of insertionParents) {
    const siblings = children.get(parent)!;
    siblings.sort((left, right) => compareKeys(left.order, right.order));
    const fitsExistingOrder = siblings.every(({ id, order }, index) => {
      if (!Object.hasOwn(ids, id)) return true;
      const candidate = order + '-copy';
      const upper = siblings[index + 1]?.order;
      return candidate.length <= 96 && (upper === undefined || compareKeys(candidate, upper) < 0);
    });
    if (fitsExistingOrder) {
      for (const sibling of siblings) {
        const copy = staged.get(ids[sibling.id]);
        if (copy) staged.set(copy.id, Object.freeze({ ...copy, order: sibling.order + '-copy' }));
      }
    } else {
      // Tight imported keys can have no room for a suffix. Keep this sibling list in its prior relative order.
      const order = siblings.flatMap((sibling) => {
        const copy = staged.get(ids[sibling.id]);
        return copy ? [sibling, copy] : [sibling];
      });
      for (const [index, record] of order.entries()) {
        const next = String(index).padStart(5, '0');
        if (record.order !== next) {
          check(!locks.locked.has(record.id), 'ELEMENT_LOCKED', 'Cannot renumber locked sibling ' + record.id);
          staged.set(record.id, Object.freeze({ ...record, order: next }));
        }
      }
    }
  }
  for (const [key, record] of staged) draft.elements[key] = record;
  return Object.freeze({ roots: Object.freeze(selectedRoots.map((key) => ids[key])), ids: Object.freeze(ids) });
}

function flattenGroup(
  draft: Draft, group: ElementRecord, locks: ReturnType<typeof elementLocks>,
  flattenMatrix: (child: ElementRecord) => Matrix2D,
): readonly string[] {
  check(group.type === 'group' && group.version === 1 && isJsonObject(group.props)
    && (group.props.opacity === undefined || group.props.opacity === 1),
  'INVALID_GROUP', 'Ungroup requires a Group without inherited opacity');
  const siblings = siblingsOf(draft, group.parentId);
  const index = siblings.findIndex((element) => element.id === group.id);
  const upper = siblings[index + 1]?.order;
  const children = siblingsOf(draft, group.id).map((child, position) => {
    return {
      ...child, parentId: group.parentId,
      order: position === 0 ? group.order : group.order + '-' + String(position).padStart(5, '0'),
      transform: transform({ ...child.transform, matrix: flattenMatrix(child) }),
    };
  });
  const last = children.at(-1)?.order;
  if (last && (last.length > 96 || (upper !== undefined && compareKeys(last, upper) >= 0))) {
    // Imported keys can be adjacent in the allowed alphabet. Spread only this sibling list.
    siblings.splice(index, 1, ...children);
    for (const [position, sibling] of siblings.entries()) {
      check(sibling.order === String(position).padStart(5, '0') || !locks.locked.has(sibling.id),
        'ELEMENT_LOCKED', 'Cannot renumber locked sibling ' + sibling.id);
    }
    for (const [position, sibling] of siblings.entries()) {
      const order = String(position).padStart(5, '0');
      if (sibling.order !== order || draft.elements[sibling.id] !== sibling) {
        draft.elements[sibling.id] = Object.freeze({ ...sibling, order });
      }
    }
  } else {
    for (const child of children) draft.elements[child.id] = Object.freeze(child);
  }
  draft.removed.add(group.id);
  delete draft.elements[group.id];
  return Object.freeze(children.map(({ id }) => id));
}

export function draftCommands(
  draft: Draft, registry: LayoutRegistry,
  measurementOf: (record: ElementRecord) => ElementMeasurement | undefined,
  body: (transaction: Transaction) => void,
) {
  const { definitions } = registry;
  let active = true;
  let locks: ReturnType<typeof elementLocks> | undefined;
  const getLocks = () => locks ??= elementLocks(draft.elements);
  let assetsChanged = false;
  let layoutResolver: ReturnType<typeof createLayoutResolver> | undefined;
  const invalidateLayout = () => { layoutResolver = undefined; };
  const layout = () => layoutResolver ??= createLayoutResolver(draft.elements, registry,
    (record) => assetsChanged ? undefined : measurementOf(record), MAX_DEPTH);
  const layoutMatrixFor: LayoutMatrixFor = (record) => layout().matrix(record);
  const worldMatrix = (key: string | null, prohibited?: string) => worldOf(draft.elements, key, layoutMatrixFor, prohibited);
  const localMatrix = (record: ElementRecord) => multiply(layoutMatrixFor(record) ?? identity, record.transform.matrix);
  const applyWorld = (record: ElementRecord, world: Matrix2D) => {
    const parent = worldMatrix(record.parentId, record.id);
    const placement = layoutMatrixFor(record);
    const basis = placement ? multiply(parent, placement) : parent;
    draft.elements[record.id] = Object.freeze({ ...record,
      transform: transform({ ...record.transform, matrix: multiply(invert(basis), world) }) });
  };
  const plan = <Result>(run: () => Result): Result => {
    const { elements, removed } = draft;
    draft.elements = dictionary(elements);
    draft.removed = new Set(removed);
    invalidateLayout();
    try {
      return run();
    } catch (error) {
      draft.elements = elements;
      draft.removed = removed;
      throw error;
    } finally {
      locks = undefined;
      invalidateLayout();
    }
  };
  const needActive = () => check(active, 'TRANSACTION_CLOSED', 'Transaction is closed');
  const get = (key: string) => {
    needActive();
    id(key, 'element ID');
    const record = draft.elements[key];
    check(record, 'UNKNOWN_ELEMENT', 'Unknown element ' + key);
    return record;
  };
  const SUGAR_STRUCTURAL_KEYS = new Set([
    'id', 'x', 'y', 'parentId', 'order', 'transform', 'layout', 'animation',
    'appearanceAnimation', 'effect', 'locked', 'collapsed', 'props',
  ]);
  const nextId = (prefix: string): string => {
    const clean = prefix.replace(/[^a-zA-Z0-9_.-]/g, '-').slice(0, 64) || 'el';
    let index = 1;
    while (Object.hasOwn(draft.elements, `${clean}-${index}`)) index += 1;
    return `${clean}-${index}`;
  };
  const createRecord = (element: ElementInput): void => {
    needActive();
    id(element.id, 'element ID');
    id(element.type, 'element type');
    check(!Object.hasOwn(draft.elements, element.id), 'DUPLICATE_ELEMENT', 'Element already exists: ' + element.id);
    const definition = definitions.get(element.type);
    check(definition, 'UNKNOWN_TYPE', 'Unregistered element type ' + element.type);
    const record = readRecord({
      id: element.id, type: element.type, version: definition.version, parentId: element.parentId ?? null,
      order: element.order ?? element.id, transform: element.transform ?? { matrix: identity }, locked: element.locked,
      layout: element.layout, animation: element.animation, appearanceAnimation: element.appearanceAnimation, effect: element.effect, collapsed: element.collapsed,
      props: element.props === undefined ? definition.defaults : element.props,
    });
    requireUnlockedAncestry(draft, record.parentId);
    if (isConnector(record)) {
      const { source, target } = connectorProps(record.props);
      requireEndpointWritable(draft, source);
      requireEndpointWritable(draft, target);
    }
    locks = undefined;
    draft.elements[element.id] = record;
    invalidateLayout();
  };
  const create = ((elementOrType: ElementInput | string, sugarInput?: CreateElementSugarInput): string | void => {
    needActive();
    if (typeof elementOrType !== 'string') {
      createRecord(elementOrType);
      return;
    }
    const type = elementOrType;
    id(type, 'element type');
    const definition = definitions.get(type);
    check(definition, 'UNKNOWN_TYPE', 'Unregistered element type ' + type);
    const input = sugarInput ?? {};
    check(isObject(input), 'INVALID_ELEMENT', 'Expected an element options object');
    const hasXY = input.x !== undefined || input.y !== undefined;
    check(!(hasXY && input.transform !== undefined), 'INVALID_TRANSFORM', 'Cannot combine x/y shorthand with transform');
    let elementTransform = input.transform;
    if (hasXY) {
      const x = input.x ?? 0;
      const y = input.y ?? 0;
      check(typeof x === 'number' && Number.isFinite(x) && typeof y === 'number' && Number.isFinite(y),
        'INVALID_TRANSFORM', 'Element x and y coordinates must be finite numbers');
      elementTransform = { matrix: [1, 0, 0, 1, x, y] };
    }
    const inlineProps: Record<string, JsonValue> = {};
    let hasInlineProps = false;
    for (const [key, value] of Object.entries(input)) {
      if (SUGAR_STRUCTURAL_KEYS.has(key) || value === undefined) continue;
      inlineProps[key] = value as JsonValue;
      hasInlineProps = true;
    }
    let props: JsonValue | undefined = input.props;
    if (props !== undefined && !isJsonObject(props)) {
      check(!hasInlineProps, 'INVALID_PROPS', 'Cannot merge top-level prop fields with non-object props');
    } else if (hasInlineProps || props !== undefined) {
      const defaults = isJsonObject(definition.defaults) ? definition.defaults : {};
      const explicit = props !== undefined && isJsonObject(props) ? props : {};
      props = { ...defaults, ...explicit, ...inlineProps };
    }
    const elementId = input.id ?? nextId(type);
    createRecord({
      id: elementId,
      type,
      parentId: input.parentId,
      order: input.order,
      transform: elementTransform,
      layout: input.layout,
      animation: input.animation,
      appearanceAnimation: input.appearanceAnimation,
      effect: input.effect,
      locked: input.locked,
      collapsed: input.collapsed,
      props,
    });
    return elementId;
  }) as Transaction['create'];
  const setProps: Transaction['setProps'] = (key, props) => {
    const record = get(key);
    requireWritableSubtree(getLocks(), key);
    check(definitions.get(record.type)?.version === record.version, 'UNKNOWN_TYPE', 'Unknown element props are read-only');
    const next = copyJson(props);
    if (JSON.stringify(record.props) !== JSON.stringify(next)) {
      if (isConnector(record)) {
        const before = connectorProps(record.props);
        const after = connectorProps(next);
        for (const side of ['source', 'target'] as const) {
          if (sameEndpoint(before[side], after[side])) continue;
          requireEndpointWritable(draft, before[side]);
          requireEndpointWritable(draft, after[side]);
        }
      }
      draft.elements[key] = Object.freeze({ ...record, props: next });
      invalidateLayout();
    }
  };

  const transaction: Transaction = Object.freeze<Transaction>({
    create,
    setProps,
    setTransform(key, next) {
      const record = get(key);
      requireWritableSubtree(getLocks(), key);
      const normalized = transform(next);
      if (!equalTransform(record.transform, normalized)) {
        draft.elements[key] = Object.freeze({ ...record, transform: normalized });
      }
    },
    setLayout(key, next) {
      const record = get(key);
      requireWritableSubtree(getLocks(), key);
      check(!isConnector(record), 'INVALID_LAYOUT', 'Connectors are positioned by their endpoints');
      const layout = readLayout(next);
      if (JSON.stringify(record.layout) === JSON.stringify(layout)) return;
      const { layout: _previous, ...rest } = record;
      draft.elements[key] = Object.freeze(layout ? { ...rest, layout } : rest);
      invalidateLayout();
    },
    setAnimation(key, next) {
      const record = get(key);
      requireWritableSubtree(getLocks(), key);
      check(!isConnector(record), 'INVALID_TIMELINE', 'Connectors follow animated endpoints');
      const animation = readTransformTimeline(next);
      if (JSON.stringify(record.animation) === JSON.stringify(animation)) return;
      const { animation: _previous, ...rest } = record;
      draft.elements[key] = Object.freeze(animation ? { ...rest, animation } : rest);
    },
    setAppearanceAnimation(key, next) {
      const record = get(key);
      requireWritableSubtree(getLocks(), key);
      check(!isConnector(record), 'INVALID_TIMELINE', 'Connectors follow animated endpoints');
      const appearanceAnimation = readAppearanceTimeline(next);
      if (JSON.stringify(record.appearanceAnimation) === JSON.stringify(appearanceAnimation)) return;
      const { appearanceAnimation: _previous, ...rest } = record;
      draft.elements[key] = Object.freeze(appearanceAnimation ? { ...rest, appearanceAnimation } : rest);
    },
    setEffect(key, next) {
      const record = get(key);
      requireWritableSubtree(getLocks(), key);
      const effect = effectFor(record.type, next);
      if (JSON.stringify(record.effect) === JSON.stringify(effect)) return;
      const { effect: _previous, ...rest } = record;
      draft.elements[key] = Object.freeze(effect ? { ...rest, effect } : rest);
      invalidateLayout();
    },
    setCollapsed(key, collapsed) {
      const record = get(key);
      requireWritableSubtree(getLocks(), key);
      checkCollapsed(record.type, collapsed);
      if (Boolean(record.collapsed) === collapsed) return;
      const { collapsed: _previous, ...rest } = record;
      draft.elements[key] = Object.freeze(collapsed ? { ...rest, collapsed: true } : rest);
    },
    applyLayout(key) {
      const record = get(key);
      requireWritableSubtree(getLocks(), key);
      const parent = record.parentId === null ? undefined : draft.elements[record.parentId];
      const inFlow = flowsIn(record, parent);
      const flow = record.layout?.flow;
      if (!inFlow && !record.layout?.x && !record.layout?.y && !flow) return;
      const matrix = localMatrix(record);
      let props = record.props;
      if (flow) {
        check(definitions.get(record.type)?.version === record.version, 'UNKNOWN_TYPE', 'Unknown flow container props are read-only');
        const bounds = layout().geometry(record).bounds;
        check(!layout().usedFallback(key), 'LAYOUT_PLUGIN_UNAVAILABLE', 'Install the layout plugin before applying its placement');
        check(bounds && isJsonObject(props), 'INVALID_LAYOUT', 'Flow container has no materialized bounds');
        if (flow.autoSize) props = copyJson({ ...props, width: bounds[2], height: bounds[3] });
      }
      const children = flow ? layout().childrenOf(record.id).filter((child) => flowsIn(child, record)).map((child) =>
        Object.freeze({ ...child, transform: transform({ ...child.transform, matrix: localMatrix(child) }) })) : [];
      const { layout: _previous, ...rest } = record;
      const placement = parent?.layout?.flow || record.layout?.placement ? Object.freeze({ placement: 'absolute' as const }) : undefined;
      const baked = Object.freeze({ ...rest, props, ...(placement ? { layout: placement } : {}),
        transform: transform({ ...record.transform, matrix }) });
      const write = () => {
        draft.elements[key] = baked;
        for (const child of children) draft.elements[child.id] = child;
        invalidateLayout();
      };
      if (inFlow) {
        const world = worldMatrix(key);
        plan(() => {
          write();
          applyWorld(baked, world);
        });
      } else {
        write();
      }
    },
    transformSelection(elementIds, matrix, pivot = [0, 0]) {
      needActive();
      check(Array.isArray(elementIds) && elementIds.length <= MAX_ELEMENTS, 'INVALID_SELECTION', 'Invalid transform selection');
      const delta = aroundPoint(transform({ matrix }).matrix, point(pivot, 'selection pivot'));
      const ids = new Set(Array.from(elementIds, (key) => get(key).id));
      const locks = getLocks();
      const staged: ElementRecord[] = [];
      for (const key of ids) {
        const record = get(key);
        requireWritableSubtree(locks, key);
        let parentId = record.parentId;
        for (let depth = 0; parentId !== null && !ids.has(parentId); depth += 1) {
          check(parentId !== key && depth < MAX_DEPTH, 'INVALID_TREE', 'Invalid selection ancestry');
          const ancestry = draft.elements[parentId];
          check(ancestry, 'INVALID_TREE', 'Unknown selection ancestor');
          parentId = ancestry.parentId;
        }
        if (parentId !== null || delta.every((value, index) => value === identity[index])) continue;
        if (isConnector(record) && isJsonObject(record.props)) {
          const { source, target } = connectorProps(record.props);
          if (!('point' in source) && !('point' in target)) continue;
          const map = (end: Endpoint): Endpoint => 'point' in end ? { point: transformPoint(delta, end.point) } : end;
          staged.push(Object.freeze({ ...record, props: copyJson({ ...record.props, source: map(source), target: map(target) }) }));
          continue;
        }
        const parent = worldMatrix(record.parentId, record.id);
        const placement = layoutMatrixFor(record);
        const basis = placement ? multiply(parent, placement) : parent;
        const local = record.parentId === null && !placement ? delta : multiply(invert(basis), multiply(delta, basis));
        const next = transform({ ...record.transform, matrix: multiply(local, record.transform.matrix) });
        if (!equalTransform(next, record.transform)) staged.push(Object.freeze({ ...record, transform: next }));
      }
      for (const record of staged) draft.elements[record.id] = record;
    },
    setLocked(elementIds, locked) {
      needActive();
      const ids = typeof elementIds === 'string' ? [elementIds] : elementIds;
      check(Array.isArray(ids) && ids.length <= MAX_ELEMENTS && typeof locked === 'boolean', 'INVALID_SELECTION', 'Invalid lock request');
      const selected = new Set(Array.from(ids, (key) => get(key).id));
      for (const key of selected) {
        const record = draft.elements[key];
        if (Boolean(record.locked) !== locked) requireUnlockedAncestry(draft, record.parentId, locked ? undefined : selected);
      }
      for (const key of selected) {
        const { locked: previous, ...record } = draft.elements[key];
        if (Boolean(previous) !== locked) draft.elements[key] = Object.freeze(locked ? { ...record, locked: true } : record);
      }
      locks = undefined;
    },
    reparent(key, parentId, order) {
      const record = get(key);
      requireWritableSubtree(getLocks(), key);
      if (parentId !== null) id(parentId, 'parent ID');
      requireUnlockedAncestry(draft, parentId);
      const next = Object.freeze({ ...record, parentId, order: orderKey(order ?? record.order) });
      if (parentId === record.parentId) {
        if (next.order !== record.order) {
          draft.elements[key] = next;
          invalidateLayout();
        }
        return;
      }
      worldMatrix(parentId, key);
      const world = worldMatrix(key);
      plan(() => {
        draft.elements[key] = next;
        applyWorld(next, world);
      });
    },
    group(key, elementIds) {
      needActive();
      check(Array.isArray(elementIds) && elementIds.length >= 2 && elementIds.length <= MAX_ELEMENTS
        && new Set(elementIds).size === elementIds.length, 'INVALID_GROUP', 'Group requires distinct siblings');
      const elements = Array.from(elementIds, get);
      for (const element of elements) requireWritableSubtree(getLocks(), element.id);
      const { parentId } = elements[0];
      check(elements.every((element) => element.parentId === parentId && !isConnector(element)),
        'INVALID_GROUP', 'Group requires non-connector siblings with the same parent');
      check(elements.every(({ layout }) => !layout || !usesAnchors(layout)), 'INVALID_LAYOUT',
        'Apply parent anchors before grouping into an unbounded Group');
      const order = elements.reduce((highest, element) => compareKeys(element.order, highest) > 0 ? element.order : highest,
        elements[0].order);
      const parent = parentId === null ? undefined : draft.elements[parentId];
      if (!parent?.layout?.flow) {
        create({ id: key, type: 'group', parentId, order });
        for (const element of elements) draft.elements[element.id] = Object.freeze({ ...element, parentId: key });
        return;
      }
      const children = elements.map((record) => ({ record, world: worldMatrix(record.id) }));
      plan(() => {
        create({ id: key, type: 'group', parentId, order, layout: { placement: 'absolute' } });
        for (const { record } of children) draft.elements[record.id] = Object.freeze({ ...record, parentId: key });
        invalidateLayout();
        for (const { record, world } of children) applyWorld(draft.elements[record.id], world);
      });
    },
    ungroup(key) {
      const group = get(key);
      const currentLocks = getLocks();
      requireWritableSubtree(currentLocks, key);
      const parent = group.parentId === null ? undefined : draft.elements[group.parentId];
      if (!parent?.layout?.flow) {
        const groupLocal = localMatrix(group);
        const children = flattenGroup(draft, group, currentLocks, (child) => {
          const next = multiply(groupLocal, localMatrix(child));
          const placement = layoutMatrixFor({ ...child, parentId: group.parentId });
          return placement ? multiply(invert(placement), next) : next;
        });
        locks = undefined;
        invalidateLayout();
        return children;
      }
      const original = new Map(siblingsOf(draft, key).map((child) => [child.id, worldMatrix(child.id)]));
      return plan(() => {
        const children = flattenGroup(draft, group, currentLocks, (child) => child.transform.matrix);
        for (const child of children) applyWorld(draft.elements[child], original.get(child)!);
        return children;
      });
    },
    duplicate(elementIds, worldOffset = [0, 0]) {
      needActive();
      check(Array.isArray(elementIds) && elementIds.length <= MAX_ELEMENTS, 'INVALID_SELECTION', 'Invalid elements to duplicate');
      const roots = Array.from(elementIds, (key) => get(key).id);
      const offset = point(worldOffset, 'duplicate offset');
      const currentLocks = getLocks();
      const flows = roots.some((key) => {
        const record = draft.elements[key];
        return record.parentId !== null && flowsIn(record, draft.elements[record.parentId]);
      });
      if (!flows) {
        const result = duplicateTrees(draft, roots, offset, currentLocks, worldMatrix);
        locks = undefined;
        invalidateLayout();
        return result;
      }
      const worlds = new Map(roots.filter((key) => !isConnector(draft.elements[key])).map((key) => [key, worldMatrix(key)]));
      return plan(() => {
        const result = duplicateTrees(draft, roots, offset, currentLocks, worldMatrix);
        invalidateLayout();
        const actual = new Set(result.roots);
        for (const [key, world] of worlds) {
          const clone = result.ids[key];
          if (!actual.has(clone)) continue;
          const [a, b, c, d, x, y] = world;
          applyWorld(draft.elements[clone], [a, b, c, d, x + offset[0], y + offset[1]]);
        }
        return result;
      });
    },
    remove(key) {
      removeTrees(draft, [get(key).id], getLocks());
      locks = undefined;
      invalidateLayout();
    },
    removeMany(elementIds) {
      needActive();
      check(Array.isArray(elementIds) && elementIds.length <= MAX_ELEMENTS, 'INVALID_SELECTION', 'Invalid elements to remove');
      removeTrees(draft, Array.from(elementIds, (key) => get(key).id), getLocks());
      locks = undefined;
      invalidateLayout();
    },
    connect: ((
      keyOrInput: string | ConnectSugarInput,
      source?: Endpoint,
      target?: Endpoint,
      order?: string,
      options?: ConnectorOptions,
    ): string | void => {
      if (typeof keyOrInput !== 'string') {
        check(isObject(keyOrInput), 'INVALID_CONNECTION', 'Expected a connector input object');
        const input = keyOrInput as ConnectSugarInput;
        const connectorId = input.id ?? nextId('connector');
        createRecord({
          id: connectorId,
          type: 'connector',
          order: input.order,
          props: {
            source: endpoint(input.source),
            target: endpoint(input.target),
            route: input.route ?? 'straight',
            ...(input.routeControls === undefined ? {} : { routeControls: input.routeControls }),
            ...(input.style === undefined ? {} : { style: input.style }),
            ...(input.label === undefined ? {} : { label: input.label }),
          },
        });
        return connectorId;
      }
      createRecord({
        id: keyOrInput,
        type: 'connector',
        order,
        props: {
          source: endpoint(source),
          target: endpoint(target),
          route: options?.route ?? 'straight',
          ...(options?.routeControls === undefined ? {} : { routeControls: options.routeControls }),
          ...(options?.style === undefined ? {} : { style: options.style }),
          ...(options?.label === undefined ? {} : { label: options.label }),
        },
      });
    }) as Transaction['connect'],
    reconnect(key, side, next) {
      const record = get(key);
      check(isConnector(record) && isJsonObject(record.props), 'INVALID_CONNECTION', 'Expected a connector');
      check(side === 'source' || side === 'target', 'INVALID_CONNECTION', 'Invalid connector endpoint side');
      setProps(key, { ...record.props, [side]: endpoint(next) });
    },
    putAsset(asset) {
      needActive();
      const record = readAsset(asset);
      if (JSON.stringify(draft.assets[record.id]) === JSON.stringify(record)) return;
      draft.assets[record.id] = record;
      assetsChanged = true;
      invalidateLayout();
    },
    removeAsset(key) {
      needActive();
      id(key, 'asset ID');
      check(Object.hasOwn(draft.assets, key), 'UNKNOWN_ASSET', 'Unknown asset ' + key);
      delete draft.assets[key];
      assetsChanged = true;
      invalidateLayout();
    },
  });

  try {
    const result: unknown = body(transaction);
    if ((typeof result === 'object' && result !== null || typeof result === 'function') && 'then' in result) {
      void Promise.resolve(result).catch(() => {});
      throw new CanvasError('ASYNC_TRANSACTION', 'Transaction callbacks must be synchronous');
    }
  } finally {
    active = false;
  }
}
