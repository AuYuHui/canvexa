import type { CanvasDocument, CanvasSemanticAction, CanvasSemanticRole, ElementSemantics, SceneSnapshot } from './types.js';
import { getElementDrawBounds } from './view.js';

export interface CanvasSemanticIdentity {
  readonly elementId: string;
  readonly documentGeneration: number;
  readonly elementGeneration: number;
}

export interface CanvasSemanticNode extends CanvasSemanticIdentity {
  readonly key: string;
  readonly label: string;
  readonly role: CanvasSemanticRole;
  readonly state?: ElementSemantics['state'];
  readonly actions: readonly CanvasSemanticAction[];
  readonly hasVisibleBounds: boolean;
  readonly readingOrder: number;
  readonly relatedIds: readonly string[];
}

export interface CanvasSemanticCursor {
  readonly key: string;
  readonly documentGeneration: number;
  readonly index: number;
}

export type CanvasSemanticNavigation = 'next' | 'previous' | 'first' | 'last' | 'related-first' | 'related-last';

export function getCanvasSemanticNode(
  scene: SceneSnapshot, elements: CanvasDocument['elements'], elementId: string,
): CanvasSemanticNode | null {
  const element = scene.elements[elementId];
  const record = elements[elementId];
  if (!element || !record || element.effectiveOpacity === 0 || (!element.semantics && !element.draw.length)) return null;
  const { documentGeneration } = scene.stamp;
  const { connection, elementGeneration, semantics } = element;
  const elementName = semantics?.label.trim() || record.type.replaceAll('-', ' ');
  const actions: readonly CanvasSemanticAction[] = semantics?.actions ?? (element.textEditable ? ['select', 'edit'] : ['select']);
  const relatedIds = semantics?.relatedIds ?? (connection
    ? [...new Set([connection.source, connection.target].flatMap((end) => 'elementId' in end ? [end.elementId] : []))]
    : []);
  return Object.freeze({
    key: JSON.stringify([documentGeneration, elementId, elementGeneration]),
    documentGeneration, elementGeneration, elementId, label: elementName,
    role: semantics?.role ?? (record.type === 'image' ? 'image' : 'button'),
    state: semantics?.state,
    actions: Object.freeze(semantics?.state?.disabled ? [] : actions.filter((action) => action !== 'edit' || element.textEditable)),
    hasVisibleBounds: getElementDrawBounds(scene, elementId) !== null,
    readingOrder: semantics?.readingOrder ?? 0,
    relatedIds: Object.freeze(relatedIds),
  });
}

export function isCanvasDescendant(elements: CanvasDocument['elements'], elementId: string, ancestorId: string): boolean {
  for (let parent = elements[elementId]?.parentId; parent != null; parent = elements[parent]?.parentId) {
    if (parent === ancestorId) return true;
  }
  return false;
}

export function projectCanvasSemantics(scene: SceneSnapshot, elements: CanvasDocument['elements'],
  groupId?: string): readonly CanvasSemanticNode[] {
  const nodes = scene.order.flatMap((id) =>
    groupId !== undefined && !isCanvasDescendant(elements, id, groupId) ? [] : getCanvasSemanticNode(scene, elements, id) ?? []);
  nodes.sort((first, second) => first.readingOrder - second.readingOrder);
  return Object.freeze(nodes);
}

export function locateCanvasSemanticCursor(nodes: readonly CanvasSemanticNode[], cursor: CanvasSemanticCursor | null): number {
  if (!nodes.length) return -1;
  if (!cursor || cursor.documentGeneration !== nodes[0].documentGeneration) return 0;
  const exact = nodes.findIndex(({ key }) => key === cursor.key);
  return exact >= 0 ? exact : Math.min(Math.max(0, cursor.index), nodes.length - 1);
}

/** Includes incoming relationships so a node can navigate back to its connector. */
export function getCanvasSemanticRelations(nodes: readonly CanvasSemanticNode[], node: CanvasSemanticNode): readonly CanvasSemanticNode[] {
  const byId = new Map(nodes.map((candidate) => [candidate.elementId, candidate]));
  const related = new Map<string, CanvasSemanticNode>();
  for (const id of node.relatedIds) {
    const target = byId.get(id);
    if (target && target.key !== node.key) related.set(target.key, target);
  }
  for (const candidate of nodes) {
    if (candidate.key !== node.key && candidate.relatedIds.includes(node.elementId)) related.set(candidate.key, candidate);
  }
  return [...related.values()];
}

export function navigateCanvasSemanticCursor(nodes: readonly CanvasSemanticNode[], cursor: CanvasSemanticCursor | null,
  navigation: CanvasSemanticNavigation): CanvasSemanticCursor | null {
  const current = locateCanvasSemanticCursor(nodes, cursor);
  if (current < 0) return null;
  let index = current;
  switch (navigation) {
    case 'first': index = 0; break;
    case 'last': index = nodes.length - 1; break;
    case 'previous': index = Math.max(0, current - 1); break;
    case 'next': index = Math.min(nodes.length - 1, current + 1); break;
    case 'related-first':
    case 'related-last': {
      const related = getCanvasSemanticRelations(nodes, nodes[current]);
      const target = navigation === 'related-first' ? related[0] : related[related.length - 1];
      if (target) index = nodes.indexOf(target);
      break;
    }
  }
  const { key, documentGeneration } = nodes[index];
  return cursor?.key === key && cursor.index === index && cursor.documentGeneration === documentGeneration
    ? cursor : { key, documentGeneration, index };
}
