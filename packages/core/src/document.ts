import { equalTransform, identity, invert, multiply, transform } from './math.js';
import { connectorProps, endpoint, type Definitions } from './registry.js';
import type {
  AssetRecord, CanvasDocument, ElementRecord, Matrix2D, Transaction,
} from './types.js';
import { CanvasError, check, copyJson, dictionary, id, integer, isJsonObject, isObject } from './validation.js';

const DOCUMENT_LIMIT = 4_194_304;
const MAX_ELEMENTS = 10_000;
const MAX_ASSETS = 1_000;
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

function readAsset(value: unknown): AssetRecord {
  check(isObject(value), 'INVALID_ASSET', 'Expected an asset record');
  const { id: key, contentId, uri, version } = value;
  id(key, 'asset ID');
  check(typeof contentId === 'string' && contentId.length > 0 && contentId.length <= 256,
    'INVALID_ASSET', 'Invalid asset content ID');
  check(typeof uri === 'string' && uri.length > 0 && uri.length <= 2048, 'INVALID_ASSET', 'Invalid asset URI');
  integer(version, 1, 'asset version');
  return Object.freeze({ id: key, contentId, uri, version });
}

function readRecord(value: unknown): ElementRecord {
  check(isObject(value), 'INVALID_DOCUMENT', 'Expected an element record');
  const { id: key, type, version, parentId, order, props } = value;
  id(key, 'element ID');
  id(type, 'element type');
  integer(version, 1, 'element version');
  if (parentId !== null) id(parentId, 'parent ID');
  return Object.freeze({
    id: key, type, version, parentId, order: orderKey(order),
    transform: transform(value.transform), props: copyJson(props),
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

function worldOf(records: Draft['elements'], key: string | null, prohibited?: string): Matrix2D {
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
  return ancestry.reverse().reduce((matrix, record) => multiply(matrix, record.transform.matrix), identity);
}

export function isConnector(record: ElementRecord) {
  return record.type === 'connector' && record.version === 1;
}

function removeTree(draft: Draft, root: string) {
  const children = new Map<string, string[]>();
  const records = Object.values(draft.elements);
  for (const record of records) {
    if (record.parentId === null) continue;
    const siblings = children.get(record.parentId);
    if (siblings) siblings.push(record.id);
    else children.set(record.parentId, [record.id]);
  }
  const removed = new Set([root]);
  for (const key of removed) {
    for (const child of children.get(key) ?? []) removed.add(child);
  }
  for (const record of records) {
    if (!isConnector(record) || removed.has(record.id)) continue;
    const { source, target } = connectorProps(record.props);
    if ([source, target].some((end) => 'elementId' in end && removed.has(end.elementId))) removed.add(record.id);
  }
  for (const key of removed) {
    draft.removed.add(key);
    delete draft.elements[key];
  }
}

export function draftCommands(draft: Draft, definitions: Definitions, body: (transaction: Transaction) => void) {
  let active = true;
  const needActive = () => check(active, 'TRANSACTION_CLOSED', 'Transaction is closed');
  const get = (key: string) => {
    needActive();
    id(key, 'element ID');
    const record = draft.elements[key];
    check(record, 'UNKNOWN_ELEMENT', 'Unknown element ' + key);
    return record;
  };
  const create: Transaction['create'] = (element) => {
    needActive();
    id(element.id, 'element ID');
    id(element.type, 'element type');
    check(!Object.hasOwn(draft.elements, element.id), 'DUPLICATE_ELEMENT', 'Element already exists: ' + element.id);
    const definition = definitions.get(element.type);
    check(definition, 'UNKNOWN_TYPE', 'Unregistered element type ' + element.type);
    draft.elements[element.id] = readRecord({
      id: element.id, type: element.type, version: definition.version, parentId: element.parentId ?? null,
      order: element.order ?? element.id, transform: element.transform ?? { matrix: identity },
      props: element.props === undefined ? definition.defaults : element.props,
    });
  };
  const setProps: Transaction['setProps'] = (key, props) => {
    const record = get(key);
    check(definitions.get(record.type)?.version === record.version, 'UNKNOWN_TYPE', 'Unknown element props are read-only');
    const next = copyJson(props);
    if (JSON.stringify(record.props) !== JSON.stringify(next)) {
      draft.elements[key] = Object.freeze({ ...record, props: next });
    }
  };

  const transaction: Transaction = Object.freeze<Transaction>({
    create,
    setProps,
    setTransform(key, next) {
      const record = get(key);
      const normalized = transform(next);
      if (!equalTransform(record.transform, normalized)) {
        draft.elements[key] = Object.freeze({ ...record, transform: normalized });
      }
    },
    reparent(key, parentId, order) {
      const record = get(key);
      if (parentId !== null) id(parentId, 'parent ID');
      const matrix = parentId === record.parentId ? record.transform.matrix : multiply(
        invert(worldOf(draft.elements, parentId, key)), worldOf(draft.elements, key),
      );
      draft.elements[key] = Object.freeze({
        ...record, parentId, order: orderKey(order ?? record.order), transform: transform({ ...record.transform, matrix }),
      });
    },
    remove(key) {
      get(key);
      removeTree(draft, key);
    },
    connect(key, source, target, order, options) {
      create({ id: key, type: 'connector', order, props: {
        source: endpoint(source), target: endpoint(target), route: options?.route ?? 'straight',
        ...(options?.style === undefined ? {} : { style: options.style }),
        ...(options?.label === undefined ? {} : { label: options.label }),
      } });
    },
    reconnect(key, side, next) {
      const record = get(key);
      check(isConnector(record) && isJsonObject(record.props), 'INVALID_CONNECTION', 'Expected a connector');
      check(side === 'source' || side === 'target', 'INVALID_CONNECTION', 'Invalid connector endpoint side');
      setProps(key, { ...record.props, [side]: endpoint(next) });
    },
    putAsset(asset) {
      needActive();
      const record = readAsset(asset);
      draft.assets[record.id] = record;
    },
    removeAsset(key) {
      needActive();
      id(key, 'asset ID');
      check(Object.hasOwn(draft.assets, key), 'UNKNOWN_ASSET', 'Unknown asset ' + key);
      delete draft.assets[key];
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
