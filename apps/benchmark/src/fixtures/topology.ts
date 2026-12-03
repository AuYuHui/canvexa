import { CanvasEngine, isJsonObject, type ElementDefinition, type JsonObject, type Rect, type Transaction } from '@canvexa/core';

export type TopologyProfile =
  | { readonly id: string; readonly kind: 'degree'; readonly degree: 8 | 64 | 256 }
  | { readonly id: string; readonly kind: 'group'; readonly depth: 4 | 16 | 32; readonly descendants: 100 | 1000 }
  | { readonly id: string; readonly kind: 'selection'; readonly count: 1 | 100 | 500 };

export const TOPOLOGY_PROFILES: readonly TopologyProfile[] = [
  { id: 'degree-8', kind: 'degree', degree: 8 },
  { id: 'degree-64', kind: 'degree', degree: 64 },
  { id: 'degree-256', kind: 'degree', degree: 256 },
  { id: 'depth-4-100', kind: 'group', depth: 4, descendants: 100 },
  { id: 'depth-16-100', kind: 'group', depth: 16, descendants: 100 },
  { id: 'depth-32-100', kind: 'group', depth: 32, descendants: 100 },
  { id: 'depth-4-1000', kind: 'group', depth: 4, descendants: 1000 },
  { id: 'depth-16-1000', kind: 'group', depth: 16, descendants: 1000 },
  { id: 'depth-32-1000', kind: 'group', depth: 32, descendants: 1000 },
  { id: 'selection-1', kind: 'selection', count: 1 },
  { id: 'selection-100', kind: 'selection', count: 100 },
  { id: 'selection-500', kind: 'selection', count: 500 },
];

export const B09_SELECTION_MARQUEES: Readonly<Record<1 | 100 | 500, Rect>> = {
  1: [20, 21, 90, 76],
  100: [20, 18, 290, 140],
  500: [20, 18, 292, 477],
};

type NodeProps = JsonObject & { readonly role: 'hub' | 'peer' | 'descendant' };

const topologyNode: ElementDefinition<NodeProps> = {
  type: 'benchmark.topology-node',
  version: 1,
  defaults: { role: 'peer' },
  schema: (value): value is NodeProps => isJsonObject(value)
    && (value.role === 'hub' || value.role === 'peer' || value.role === 'descendant'),
  prepare: ({ role }) => {
    const bounds: Rect = role === 'hub' ? [0, 0, 64, 44] : role === 'peer' ? [0, 0, 11, 11] : [0, 0, 5, 5];
    return {
      bounds,
      draw: [{ kind: 'rect', rect: bounds, fill: role === 'hub' ? '#38c9b0' : role === 'peer' ? '#5977b6' : '#287975' }],
      ports: role === 'peer'
        ? [{ id: 'in', position: [0, 5.5], normal: [-1, 0], direction: 'input', maxConnections: 2 }]
        : [{ id: 'out', position: [bounds[2], bounds[3] / 2], normal: [1, 0], direction: 'output' }],
    };
  },
};

function node(tx: Transaction, id: string, x: number, y: number, role: NodeProps['role'], parentId?: string) {
  tx.create({ id, type: topologyNode.type, parentId, transform: { matrix: [1, 0, 0, 1, x, y] }, props: { role } });
}

function edge(tx: Transaction, id: string, from: string, to: string, color: string) {
  tx.connect(id, { elementId: from, portId: 'out' }, { elementId: to, portId: 'in' }, '0-' + id,
    { route: 'bezier', style: { color, width: 1 } });
}

export function topologyTitle(profile: TopologyProfile): string {
  if (profile.kind === 'selection') return 'selection ' + profile.count;
  return profile.kind === 'degree' ? 'degree ' + profile.degree : 'depth ' + profile.depth + ' · ' + profile.descendants;
}

function seedSelectionLoad(tx: Transaction): void {
  node(tx, 'source', 36, 40, 'hub');
  node(tx, 'fixed', 404, 24, 'hub');
  tx.create({ id: 'upper', type: 'group' });
  tx.create({ id: 'lower', type: 'group' });
  for (let i = 0; i < 99; i += 1) {
    node(tx, 'upper-' + i, 120 + i % 11 * 13, 32 + Math.floor(i / 11) * 13, 'descendant', 'upper');
  }
  for (let i = 0; i < 400; i += 1) {
    node(tx, 'lower-' + i, 36 + i % 20 * 13, 198 + Math.floor(i / 20) * 14, 'descendant', 'lower');
  }
  for (let i = 0; i < 256; i += 1) {
    const peer = 'peer-' + i;
    const source = i < 64 ? 'source' : i < 128 ? 'upper-' + (i - 64) : i < 192 ? 'lower-' + (i - 128) : 'fixed';
    node(tx, peer, 404 + i % 16 * 13, 82 + Math.floor(i / 16) * 26, 'peer');
    edge(tx, 'curve-' + i, source, peer, i < 192 ? '#4f99cc' : '#394967');
  }
}

export function createTopologyEngine(profile: TopologyProfile): CanvasEngine {
  const engine = new CanvasEngine(profile.kind === 'selection' ? 'b09-selection' : 'b09-' + profile.id);
  engine.register(topologyNode);
  engine.transaction('Seed B09 ' + profile.id, (tx) => {
    if (profile.kind === 'selection') {
      seedSelectionLoad(tx);
      return;
    }
    node(tx, 'source', 70, 236, 'hub');
    node(tx, 'fixed', 70, 414, 'hub');
    if (profile.kind === 'degree') {
      for (let i = 0; i < 256; i += 1) {
        const peer = 'peer-' + i;
        node(tx, peer, 323 + (i % 16) * 18, 36 + Math.floor(i / 16) * 31, 'peer');
        edge(tx, 'curve-' + i, i < profile.degree ? 'source' : 'fixed', peer, i < profile.degree ? '#4f99cc' : '#394967');
      }
      return;
    }
    let parent = 'source';
    for (let level = 2; level < profile.depth; level += 1) {
      const key = 'group-' + level;
      tx.create({ id: key, type: 'group', parentId: parent });
      parent = key;
    }
    const leaves = profile.descendants - (profile.depth - 2);
    for (let i = 0; i < leaves; i += 1) {
      node(tx, 'leaf-' + i, 72 + (i % 28) * 7, -182 + Math.floor(i / 28) * 11, 'descendant', parent);
    }
    for (let i = 0; i < 64; i += 1) {
      const peer = 'peer-' + i;
      node(tx, peer, 433 + (i % 8) * 22, 43 + Math.floor(i / 8) * 65, 'peer');
      edge(tx, 'curve-' + i, 'leaf-' + i, peer, '#4f99cc');
      edge(tx, 'static-' + i, 'fixed', peer, '#394967');
    }
  });
  engine.replaceDocument(engine.save());
  return engine;
}
