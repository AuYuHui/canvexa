import { copyEndpoint, elementLocks, finishDocument, isConnector, makeDraft, MAX_ELEMENTS } from './document.js';
import type { CanvasEngine } from './engine.js';
import { point, transform } from './math.js';
import { connectorProps } from './registry.js';
import type { CanvasDocument, DuplicateResult, ElementRecord, Endpoint, Point } from './types.js';
import { check, compareKeys, copyJson, dictionary, isJsonObject } from './validation.js';

export interface CanvasFragment {
  readonly kind: 'document' | 'selection';
  readonly document: CanvasDocument;
  readonly roots: readonly string[];
}

const orderAlphabet = '-.0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz';

function afterOrder(order: string): string {
  for (let index = 0; index < order.length; index++) {
    if (order[index] !== 'z') return order.slice(0, index) + orderAlphabet[orderAlphabet.indexOf(order[index]) + 1];
  }
  return order + '-';
}

/** Captures the committed document or a portable selection with internal connections. */
export function captureCanvasFragment({ document, scene }: CanvasEngine, elementIds?: readonly string[]): CanvasFragment {
  if (elementIds === undefined) return Object.freeze({ kind: 'document', document, roots: Object.freeze([]) });
  check(Array.isArray(elementIds) && elementIds.length > 0 && elementIds.length <= MAX_ELEMENTS, 'INVALID_SELECTION', 'Expected clipboard selection');
  const requested = new Set(elementIds);
  for (const id of requested) check(typeof id === 'string' && Object.hasOwn(document.elements, id), 'INVALID_SELECTION', 'Unknown clipboard element');
  const copied = new Set<string>();
  const roots: string[] = [];
  for (const id of scene.order) {
    const { parentId } = document.elements[id];
    if (parentId !== null && copied.has(parentId)) copied.add(id);
    else if (requested.has(id)) { copied.add(id); roots.push(id); }
  }
  for (const id of scene.order) {
    const record = document.elements[id];
    if (!isConnector(record) || copied.has(id)) continue;
    const { source, target } = connectorProps(record.props);
    if ('elementId' in source && 'elementId' in target && copied.has(source.elementId) && copied.has(target.elementId)) copied.add(id);
  }

  const draft = makeDraft();
  const assetIds = new Set<string>();
  let unknown = false;
  let rootOrder = 0;
  const detach = (end: Endpoint): Endpoint => {
    if ('point' in end || copied.has(end.elementId)) return end;
    const anchor = scene.elements[end.elementId]?.ports.find(({ id }) => id === end.portId);
    check(anchor, 'UNAVAILABLE_CLIPBOARD_ENDPOINT', 'Cannot detach an unresolved clipboard port');
    return { point: anchor.position };
  };
  for (const id of scene.order) {
    if (!copied.has(id)) continue;
    const record = document.elements[id];
    const node = scene.elements[id];
    unknown ||= node.status === 'unknown';
    if (node.media) assetIds.add(node.media.assetId);
    for (const draw of node.draw) {
      if (draw.kind === 'image') assetIds.add(draw.assetId);
      if (draw.kind === 'shape' && draw.imageFill) assetIds.add(draw.imageFill.assetId);
    }
    const connector = isConnector(record);
    const parentId = record.parentId !== null && copied.has(record.parentId) ? record.parentId : null;
    const order = parentId === null ? 'clip-' + String(rootOrder++).padStart(5, '0') : record.order;
    const { layout, ...rest } = record;
    const placement = parentId === null ? (layout?.flow ? { flow: layout.flow } : undefined) : layout;
    let props = record.props;
    if (connector && isJsonObject(props)) {
      const { source, target } = connectorProps(props);
      props = copyJson({ ...props, source: detach(source), target: detach(target) });
    }
    draft.elements[id] = Object.freeze({ ...rest, parentId, order, props, ...(placement ? { layout: placement } : {}),
      transform: parentId === null && !connector ? transform({ ...record.transform, matrix: node.worldMatrix }) : record.transform });
  }
  for (const id of unknown ? Object.keys(document.assets) : assetIds) draft.assets[id] = document.assets[id];
  return Object.freeze({ kind: 'selection', document: finishDocument(document.id, document.documentRevision, draft), roots: Object.freeze(roots) });
}

export function prepareCanvasPaste(document: CanvasDocument, fragment: CanvasDocument, roots: readonly string[], offset: Point) {
  const incoming = Object.values(fragment.elements);
  check(Array.isArray(roots) && roots.length > 0 && roots.length <= incoming.length && new Set(roots).size === roots.length
    && roots.every((id) => typeof id === 'string' && fragment.elements[id]?.parentId === null),
  'INVALID_CLIPBOARD', 'Invalid clipboard roots');
  check(Object.keys(document.elements).length + incoming.length <= MAX_ELEMENTS, 'DOCUMENT_LIMIT', 'Too many elements after paste');
  const [dx, dy] = point(offset, 'clipboard world offset');
  const draft = makeDraft(document);
  for (const asset of Object.values(fragment.assets)) {
    const prior = draft.assets[asset.id];
    check(!prior || JSON.stringify(prior) === JSON.stringify(asset), 'CLIPBOARD_ASSET_CONFLICT', 'Clipboard asset ID already has different data: ' + asset.id);
    draft.assets[asset.id] = prior ?? asset;
  }
  const ids = dictionary<string>();
  let number = 0;
  for (const { id } of incoming) {
    let candidate: string;
    do candidate = 'paste-' + ++number;
    while (Object.hasOwn(draft.elements, candidate));
    ids[id] = candidate;
  }
  const rootOrders = dictionary<string>();
  const rootOrder = (a: ElementRecord, b: ElementRecord) => compareKeys(a.order, b.order) || compareKeys(a.id, b.id);
  const existingRoots = Object.values(document.elements).filter(({ parentId }) => parentId === null).sort(rootOrder);
  const addedRoots = incoming.filter(({ parentId }) => parentId === null).sort(rootOrder);
  const highest = existingRoots.at(-1)?.order;
  const prefix = highest ? afterOrder(highest) : 'paste-';
  let start = 0;
  if (prefix.length + 5 > 96) {
    const { locked } = elementLocks(document.elements);
    for (const element of existingRoots) {
      const order = String(start++).padStart(5, '0');
      check(order === element.order || !locked.has(element.id), 'ELEMENT_LOCKED', 'Cannot renumber a locked sibling during paste');
      draft.elements[element.id] = Object.freeze({ ...element, order });
    }
  }
  for (const { id } of addedRoots) rootOrders[id] = (prefix.length + 5 > 96 ? '' : prefix) + String(start++).padStart(5, '0');
  for (const record of incoming) {
    const { id, parentId } = record;
    const parent = parentId === null ? null : ids[parentId];
    check(parent !== undefined, 'INVALID_CLIPBOARD', 'Clipboard child has no parent');
    let { props, transform: author } = record;
    if (isConnector(record) && isJsonObject(props)) {
      const { source, target } = connectorProps(props);
      for (const end of [source, target]) check('point' in end || Object.hasOwn(ids, end.elementId),
        'INVALID_CLIPBOARD', 'Clipboard connector points outside the fragment');
      props = copyJson({ ...props, source: copyEndpoint(source, ids, [dx, dy]), target: copyEndpoint(target, ids, [dx, dy]) });
    } else if (parent === null) {
      const [a, b, c, d, x, y] = author.matrix;
      author = transform({ ...author, matrix: [a, b, c, d, x + dx, y + dy] });
    }
    draft.elements[ids[id]] = Object.freeze({ ...record, id: ids[id], parentId: parent,
      ...(parent === null ? { order: rootOrders[id] } : {}), transform: author, props });
  }
  const result: DuplicateResult = Object.freeze({ ids: Object.freeze(ids), roots: Object.freeze(roots.map((id) => ids[id])) });
  return { draft, result };
}
