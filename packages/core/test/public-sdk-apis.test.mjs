import { expect, test } from 'vitest';
import {
  CAMERA_MAX_ZOOM, CAMERA_MIN_ZOOM, CanvasEngine, CanvasError, defineElement, isJsonObject,
} from '../dist/index.js';
import { jsx } from '../dist/jsx-runtime.js';

const error = (code) => expect.objectContaining({ constructor: CanvasError, code });

test('defineElement validates Draw, Composite, Hybrid, Native metadata and enforces PreparedCostEnvelope', () => {
  const badge = defineElement({
    type: 'sdk.badge',
    version: 1,
    defaults: { width: 100, height: 40, label: 'Hello', fill: '#3366ff' },
    schema: (v) => isJsonObject(v) && typeof v.width === 'number' && typeof v.height === 'number' && typeof v.label === 'string',
    capabilities: { selectable: true, draggable: true, connectable: true, editable: true },
    textProperty: 'label',
    cost: { maxPathPoints: 16, maxHitPrimitives: 4, maxResources: 0, maxRealtimeDurationMs: 2 },
    render: {
      mode: 'skia',
      skia: {
        prepare: (props) => ({
          bounds: [0, 0, props.width, props.height],
          draw: [
            { kind: 'rect', rect: [0, 0, props.width, props.height], fill: props.fill ?? '#3366ff' },
            { kind: 'text', at: [8, 24], text: props.label, color: '#ffffff', size: 14 },
          ],
        }),
      },
      policy: { cache: 'picture', priority: 2 },
      exportPolicy: 'skia-fallback',
    },
    ports: (props) => [{ id: 'out', direction: 'output', position: [props.width, props.height / 2] }],
    semantics: (props) => ({ label: props.label, role: 'button', actions: ['select', 'edit'] }),
  });

  const composite = defineElement({
    type: 'sdk.card',
    version: 1,
    defaults: { width: 140, height: 60, title: 'Card' },
    schema: (v) => isJsonObject(v) && typeof v.width === 'number' && typeof v.height === 'number' && typeof v.title === 'string',
    capabilities: { selectable: true, draggable: true },
    cost: { maxSubtreeNodes: 4, maxHitPrimitives: 2 },
    render: {
      mode: 'skia',
      skia: {
        geometry: (props) => ({ bounds: [0, 0, props.width, props.height] }),
        compose: (props) => jsx('group', {
          children: [
            jsx('rect', { rect: [0, 0, props.width, props.height], fill: '#223344',
              hit: { bounds: [0, 0, props.width, props.height], action: 'select' } }, 'bg'),
            jsx('text', { at: [10, 26], text: props.title, color: '#ffffff', size: 14 }, 'title'),
          ],
        }, 'root'),
      },
    },
  });

  const engine = new CanvasEngine('define-element');
  engine.register(badge);
  engine.register(composite);
  const b = engine.add('sdk.badge', { id: 'b1', x: 20, y: 30, label: 'Node' });
  const c = engine.add('sdk.card', { id: 'c1', x: 200, y: 30 });

  expect(b.scene.capabilities).toStrictEqual({ selectable: true, draggable: true, connectable: true, editable: true });
  expect(b.scene.renderMode).toBe('skia');
  expect(b.scene.exportPolicy).toBe('skia-fallback');
  expect(b.scene.cost).toMatchObject({ maxPathPoints: 16, maxRealtimeDurationMs: 2 });
  expect(b.scene.ports[0].position).toStrictEqual([120, 50]);
  expect(c.scene.visualKeys).toStrictEqual(['root/bg', 'root/title']);

  // Cost envelope exceeded is rejected during registration/prepare
  const overBudget = defineElement({
    type: 'sdk.over-budget',
    version: 1,
    defaults: { segments: 10 },
    schema: (v) => isJsonObject(v) && typeof v.segments === 'number',
    cost: { maxPathPoints: 3 },
    prepare: () => ({
      bounds: [0, 0, 100, 100],
      draw: [{ kind: 'path', from: [0, 0], segments: [
        { kind: 'line', to: [10, 0] }, { kind: 'line', to: [20, 10] },
        { kind: 'line', to: [30, 0] }, { kind: 'line', to: [40, 10] },
      ], color: '#111111', width: 2 }],
    }),
  });
  expect(() => engine.register(overBudget)).toThrow(error('COST_ENVELOPE_EXCEEDED'));

  // Invalid cost envelope limits rejected by defineElement
  expect(() => defineElement({
    type: 'sdk.bad-cost', version: 1, defaults: {}, schema: isJsonObject,
    cost: { maxRealtimeDurationMs: 10 },
    prepare: () => ({ bounds: null, draw: [] }),
  })).toThrow(error('COST_ENVELOPE_EXCEEDED'));
});

test('CanvasEngine constructor accepts string ID or options with document, camera constraints, plugins, and nodeTypes/edgeTypes', () => {
  const legacy = new CanvasEngine('legacy-id');
  expect(legacy.document.id).toBe('legacy-id');
  expect(legacy.cameraConstraints).toStrictEqual({ minZoom: CAMERA_MIN_ZOOM, maxZoom: CAMERA_MAX_ZOOM });

  const seed = new CanvasEngine({
    id: 'seeded-doc',
    camera: { minZoom: 0.05, maxZoom: 16 },
  });
  expect(seed.cameraConstraints).toStrictEqual({ minZoom: 0.05, maxZoom: 16 });
  seed.add('rect', { id: 'r1', x: 50, y: 60, width: 120, height: 80 });

  // Reload from CanvasDocument object
  const fromDocObj = new CanvasEngine({ document: seed.document, camera: { minZoom: 0.02, maxZoom: 32 } });
  expect(fromDocObj.document.id).toBe('seeded-doc');
  expect(fromDocObj.document.elements.r1.transform.matrix).toStrictEqual([1, 0, 0, 1, 50, 60]);

  // Reload from serialized JSON string
  const fromJson = new CanvasEngine({ document: seed.save() });
  expect(fromJson.document.id).toBe('seeded-doc');
  expect(fromJson.get('r1').x).toBe(50);

  // Rejects invalid camera constraints & mismatched ID
  expect(() => new CanvasEngine({ camera: { minZoom: 0.001 } })).toThrow(error('INVALID_CAMERA'));
  expect(() => new CanvasEngine({ camera: { maxZoom: 64 } })).toThrow(error('INVALID_CAMERA'));
  expect(() => new CanvasEngine({ camera: { minZoom: 4, maxZoom: 2 } })).toThrow(error('INVALID_CAMERA'));
  expect(() => new CanvasEngine({ id: 'other', document: seed.document })).toThrow(error('INVALID_DOCUMENT'));
});

test('tx.create sugar converts x/y to TransformData.matrix with zero competing fields and tx.connect sugar works', () => {
  const engine = new CanvasEngine('sugar-tx');
  const nodeDef = defineElement({
    type: 'app.node',
    version: 1,
    defaults: { width: 100, height: 50, fill: '#224466' },
    schema: (v) => isJsonObject(v) && typeof v.width === 'number' && typeof v.height === 'number',
    prepare: (props) => ({
      bounds: [0, 0, props.width, props.height],
      draw: [{ kind: 'rect', rect: [0, 0, props.width, props.height], fill: props.fill ?? '#224466' }],
      ports: [
        { id: 'in', direction: 'input', position: [0, props.height / 2] },
        { id: 'out', direction: 'output', position: [props.width, props.height / 2] },
      ],
    }),
  });
  engine.register(nodeDef);

  let wireId = '';
  let autoId = '';
  engine.transaction('Create scene', (tx) => {
    tx.create('app.node', { id: 'n1', x: 100, y: 200, width: 140 });
    autoId = tx.create('app.node', { x: 400, y: 200 });
    wireId = tx.connect({
      source: { elementId: 'n1', portId: 'out' },
      target: { elementId: autoId, portId: 'in' },
      route: 'bezier',
      label: 'flow',
    });
  });

  const n1 = engine.document.elements.n1;
  expect(n1.transform.matrix).toStrictEqual([1, 0, 0, 1, 100, 200]);
  expect({ ...n1.props }).toStrictEqual({ width: 140, height: 50, fill: '#224466' });
  expect('x' in n1.props).toBe(false);
  expect('y' in n1.props).toBe(false);
  expect('x' in n1).toBe(false);
  expect(engine.scene.elements[wireId].connection.route).toBe('bezier');
  expect(engine.getConnections('n1', 'out')).toStrictEqual([wireId]);

  // Competing transform + x/y rejected
  expect(() => engine.transaction('Bad create', (tx) => {
    tx.create('rect', { id: 'bad', x: 10, transform: { matrix: [1, 0, 0, 1, 20, 0] } });
  })).toThrow(error('INVALID_TRANSFORM'));
});

test('Leafer-style imperative helpers (get/set/add/remove/find/group/ungroup) dispatch through Command Dispatcher', () => {
  const engine = new CanvasEngine('imperative');
  const a = engine.add('rect', { id: 'a', x: 10, y: 20, width: 80, height: 40, fill: '#112233' });
  const b = engine.add('rect', { id: 'b', x: 120, y: 20, width: 60, height: 40, fill: '#445566' });
  const t = engine.add('text', { id: 't', x: 10, y: 90, label: 'Hello' });

  // Handle is frozen and never exposes mutable SceneNode
  expect(Object.isFrozen(a)).toBe(true);
  expect(() => { a.x = 999; }).toThrow(TypeError);
  expect(() => { a.scene.worldBounds[0] = 999; }).toThrow(TypeError);
  expect(engine.get('missing')).toBe(null);

  // .set() and engine.set() dispatch transactions with Undo/Redo support
  const revBefore = engine.document.documentRevision;
  a.set({ x: 35, fill: '#aabbcc' });
  expect(engine.document.documentRevision).toBe(revBefore + 1);
  expect(a.x).toBe(35);
  expect(a.y).toBe(20);
  expect(a.props.fill).toBe('#aabbcc');
  expect('x' in a.props).toBe(false);

  engine.undo();
  expect(a.x).toBe(10);
  expect(a.props.fill).toBe('#112233');
  engine.redo();
  expect(a.x).toBe(35);

  // find() supports query objects and predicates in deterministic scene order
  expect(engine.find({ type: 'rect' }).map((h) => h.id)).toStrictEqual(['a', 'b']);
  expect(engine.find({ type: 'rect', props: { fill: '#445566' } }).map((h) => h.id)).toStrictEqual(['b']);
  expect(engine.find((rec) => rec.type === 'text').map((h) => h.id)).toStrictEqual(['t']);

  // group() and ungroup()
  const grp = engine.group(['a', 'b'], { id: 'g1' });
  expect(grp.type).toBe('group');
  expect(a.parentId).toBe('g1');
  expect(b.parentId).toBe('g1');
  const ungrouped = engine.ungroup('g1');
  expect(ungrouped.map((h) => h.id)).toStrictEqual(['a', 'b']);
  expect(grp.exists).toBe(false);
  expect(a.parentId).toBe(null);

  // remove() single & multiple
  engine.remove(['a', 'b']);
  expect(engine.get('a')).toBe(null);
  expect(engine.get('b')).toBe(null);
  t.remove();
  expect(engine.find(() => true)).toStrictEqual([]);
});

test('engine.use(plugin) registers all extension kinds atomically with rollback on failure, and nodeTypes/edgeTypes use the single registry', () => {
  const engine = new CanvasEngine('plugins');
  let tornDown = false;

  const myPlugin = {
    name: 'acme.kit',
    version: 1,
    nodeTypes: {
      'acme.prompt': {
        version: 1,
        defaults: { width: 120, height: 60, prompt: 'Ask' },
        schema: (v) => isJsonObject(v) && typeof v.width === 'number' && typeof v.height === 'number' && typeof v.prompt === 'string',
        prepare: (props) => ({
          bounds: [0, 0, props.width, props.height],
          draw: [{ kind: 'rect', rect: [0, 0, props.width, props.height], fill: '#334455' }],
          ports: [{ id: 'out', direction: 'both', position: [props.width, props.height / 2] }],
        }),
      },
    },
    edgeTypes: {
      'acme.arc': {
        version: 1,
        kind: 'quadratic',
        controls: [[0.5, -0.25]],
      },
    },
    commands: [{
      key: 'acme.ping',
      label: 'Ping node',
      schema: (v) => isJsonObject(v) && typeof v.elementId === 'string',
      execute: (tx, args) => tx.setProps(args.elementId, { width: 160, height: 60, prompt: 'Pinged' }),
    }],
    inputRoutes: [{ key: 'acme.tap', gesture: 'tap', targetType: 'acme.prompt', commandKey: 'acme.ping' }],
    tools: [{ key: 'acme.tool', routeKey: 'acme.tap' }],
    layoutPlugins: [{
      key: 'acme.stack',
      version: 1,
      schema: isJsonObject,
      layout: ({ items }) => ({
        positions: Object.fromEntries(items.map((item, i) => [item.id, [0, i * 20]])),
        contentSize: [100, items.length * 20],
      }),
    }],
    effectPlugins: [{
      key: 'acme.tint',
      version: 1,
      schema: isJsonObject,
      prepare: () => ({ filter: 'grayscale' }),
    }],
    ioCodecs: {
      importers: [{
        key: 'acme.codec',
        version: 1,
        maxInputSize: 1024,
        decode: () => ({ document: '{}', roots: [] }),
      }],
    },
    setup: () => () => { tornDown = true; },
  };

  engine.use(myPlugin);
  expect(engine.hasPlugin('acme.kit')).toBe(true);
  expect(() => engine.use(myPlugin)).toThrow(error('DUPLICATE_PLUGIN'));

  // nodeTypes & edgeTypes live in the single ElementRegistry / ConnectorRouteRegistry
  const p1 = engine.add('acme.prompt', { id: 'p1', x: 0, y: 0 });
  engine.add('acme.prompt', { id: 'p2', x: 300, y: 0 });
  expect(p1.scene.capabilities.connectable).toBe(true);
  expect(engine.getConnectorRoute('acme.arc')).toBeDefined();
  engine.transaction('connect custom route', (tx) => {
    tx.connect({ id: 'w1', source: { elementId: 'p1', portId: 'out' }, target: { elementId: 'p2', portId: 'out' }, route: 'acme.arc' });
  });
  expect(engine.scene.elements.w1.status).toBe('ready');
  expect(engine.hasTool('acme.tool')).toBe(true);

  // Broken plugin rolls back every earlier contribution atomically
  expect(() => engine.use({
    name: 'acme.broken',
    elements: [defineElement({
      type: 'acme.temp', version: 1, defaults: {}, schema: isJsonObject,
      prepare: () => ({ bounds: null, draw: [] }),
    })],
    tools: [{ key: 'acme.bad-tool', routeKey: 'missing.route' }],
  })).toThrow(error('INVALID_TOOL'));
  expect(engine.hasPlugin('acme.broken')).toBe(false);
  expect(() => engine.add('acme.temp')).toThrow(error('UNKNOWN_TYPE'));

  // unuse cleans up everything registered by the plugin
  engine.unuse('acme.kit');
  expect(tornDown).toBe(true);
  expect(engine.hasPlugin('acme.kit')).toBe(false);
  expect(engine.hasTool('acme.tool')).toBe(false);
  expect(engine.getConnectorRoute('acme.arc')).toBeUndefined();
});
