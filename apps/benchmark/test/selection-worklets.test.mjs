import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { expect, test } from 'vitest';
import { canProjectAffine, connectorPath, connectorPathMidpoint, hitAffineClip, hitAffineRect, localPoint, multiplyMatrix2D, sameEndpoint } from '@canvexa/core';
import { canvasGroupAllows, enterCanvasGroupScope, MAX_SELECTION_SKEW, mapSelectionPoint, placeCanvasSelectionToolbar,
  nearestCanvasTextCaret, previewAffine, sameCanvasSceneStamp } from '@canvexa/react-native/interaction';

const require = createRequire(import.meta.url);
const plugin = require.resolve('react-native-worklets/plugin');
const babel = createRequire(plugin)('@babel/core');
function readWorkletSource(file) {
  const filename = fileURLToPath(new URL('../../../packages/react-native/src/' + file, import.meta.url));
  return ts.createSourceFile(filename, readFileSync(filename, 'utf8'), ts.ScriptTarget.Latest, true);
}
const sceneQueries = readWorkletSource('sdk-scene-query.ts');
const sceneDraw = readWorkletSource('sdk-scene-draw.ts');

function compileWorklet(name, dependencies, source = sceneQueries) {
  const included = new Set([name, ...dependencies]);
  const text = source.statements
    .filter((node) => ts.isFunctionDeclaration(node) && included.has(node.name?.text))
    .map((node) => node.getText(source).replace(/^export /, '')).join('\n');
  const js = ts.transpileModule(text, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  return babel.transformSync(js, { filename: source.fileName, plugins: [plugin], babelrc: false, configFile: false }).code;
}

function loadWorklet(name, dependencies, bindings, source) {
  const code = compileWorklet(name, dependencies, source);
  return new Function(...Object.keys(bindings), code + '\nreturn ' + name)(...Object.values(bindings));
}

const connectorPathWorklets = ['position', 'transformAnchor', 'groupRouteBoundaries', 'movingConnectorAnchor'];

test('the native worklet compiler initializes the affine bounds and routed anchor helpers before their consumers', () => {
  const preview = loadWorklet('canPreviewSelection', ['pointInWorld'], { canProjectAffine, mapSelectionPoint, multiplyMatrix2D });
  const scene = { nodes: [{ matrix: [1, 0, 0, 1, 20, 30], worldBounds: [20, 30, 50, 40] }] };
  expect(preview(scene, { indices: [0] }, [1, 0, 0, 1, 10, 0])).toBe(true);
  expect(preview(scene, { indices: [0] }, [1, 0, 0, 1, 999_980, 0])).toBe(false);
  expect(preview({ nodes: [{ matrix: [100_000, 0, 0, 1, 20, 30], worldBounds: [20, 30, 50, 40] }] },
    { indices: [0] }, [1, 4, 0, 1, 0, 0], true)).toBe(false);

  const routed = loadWorklet('effectiveConnectorPath', connectorPathWorklets, {
    mapSelectionPoint,
    connectorPath: (_route, source, target) => [source, target],
    multiplyMatrix2D,
  });
  const connection = { sourceIndex: 0, targetIndex: 1, anchors: [{ position: [20, 30], normal: [1, 0] }, { position: [0, 0] }],
    route: 'straight', style: { cornerRadius: 0 } };
  expect(routed({ nodes: [] }, connection, [true, false], [0, 0], null, { matrix: [0, 1, -1, 0, 0, 0] }))
    .toStrictEqual([{ position: [-30, 20], normal: [0, 1] }, { position: [0, 0] }]);
});

test('the serialized skew worklet resolves the clamp before using a side handle', () => {
  const source = readWorkletSource('sdk-selection-transform.ts');
  const worklet = loadWorklet('selectionMatrix', ['clampSkew', 'resizeFactor'], { MAX_SELECTION_SKEW }, source);
  const native = new Function('return ' + worklet.__initData.code)();
  const grip = { axis: 0, handle: [40, 10], pivot: [40, 30] };
  const gesture = { kind: 'skew', start: grip.handle, pivot: grip.pivot, skew: grip };
  expect(native.call(worklet, gesture, [20, 22])).toStrictEqual([1, 0, 1, 1, 0, 0]);
  expect(native.call(worklet, gesture, [-100, 10])).toStrictEqual([1, 0, 4, 1, 0, 0]);
});

test('the serialized connection worklet calls an initialized port eligibility helper on first touch', () => {
  const source = readWorkletSource('sdk-reconnect.ts');
  const worklet = loadWorklet('acceptsNewConnection', ['acceptsReconnect'], { sameEndpoint }, source);
  const native = new Function('return ' + worklet.__initData.code)();
  expect(native.call(worklet, { direction: 'output', occupied: 0, maxConnections: 1 }, 'source')).toBe(true);
  expect(native.call(worklet, { direction: 'output', occupied: 1, maxConnections: 1 }, 'source')).toBe(false);
});

test('custom routing controls survive translation, affine selection and endpoint reconnect previews', () => {
  const routed = loadWorklet('effectiveConnectorPath', connectorPathWorklets, { mapSelectionPoint, multiplyMatrix2D, connectorPath });
  const scene = { nodes: [] };
  const source = { position: [10, 20] }, target = { position: [150, 90] };
  const routePlan = { kind: 'quadratic', controls: [[0.5, 0.25]] };
  const route = 'fixture.preview';
  const connection = { sourceIndex: 0, targetIndex: 1, anchors: [source, target], route, routePlan, style: { cornerRadius: 0 },
    path: connectorPath(route, source, target, 0, routePlan) };
  expect(routed(scene, connection, [false, false], [0, 0])).toBe(connection.path);
  expect(routed(scene, connection, [true, false], [5, 12])).toEqual(connectorPath(route, { position: [15, 32] }, target, 0, routePlan));
  expect(routed(scene, connection, [true, false], [0, 0], null, { matrix: [0, 1, -1, 0, 0, 0] }))
    .toEqual(connectorPath(route, { position: [-20, 10] }, target, 0, routePlan));
  const movedTarget = { position: [180, 65] };
  expect(routed(scene, connection, [false, false], [0, 0], { side: 'target', anchor: movedTarget }))
    .toEqual(connectorPath(route, source, movedTarget, 0, routePlan));
});

test('the serialized path updates a moved group boundary and switches to the candidate ancestry on reconnect', () => {
  const worklet = loadWorklet('effectiveConnectorPath', connectorPathWorklets, { mapSelectionPoint, multiplyMatrix2D, connectorPath });
  const route = new Function('return ' + worklet.__initData.code)().bind(worklet);
  const scene = { nodes: [
    { id: 'source-frame', parentIndex: -1, bounds: [0, 0, 120, 90], matrix: [1, 0, 0, 1, 0, 0] },
    { id: 'source', parentIndex: 0 },
    { id: 'target-frame', parentIndex: -1, bounds: [0, 0, 120, 90], matrix: [1, 0, 0, 1, 260, 100] },
    { id: 'target', parentIndex: 2 },
    { id: 'alternate', parentIndex: -1 },
  ] };
  const from = { position: [75, 30], normal: [1, 0] }, to = { position: [285, 130], normal: [-1, 0] };
  const connection = { sourceIndex: 1, targetIndex: 3, anchors: [from, to], route: 'group-boundary', style: { cornerRadius: 8 } };
  const line = (...positions) => positions.map((to) => ({ kind: 'line', to }));
  expect(route(scene, connection, [true, true], [10, 5])).toEqual({
    from: [85, 35], segments: line([130, 35], [260, 130], [285, 130]),
  });
  expect(route(scene, connection, [false, true], [10, 5])).toEqual({
    from: [85, 35], segments: line([120, 35], [260, 130], [285, 130]),
  });
  expect(route(scene, connection, [true, true], [0, 0], null, { matrix: [0, 1, -1, 0, 180, 0] })).toEqual({
    from: [150, 75], segments: line([150, 120], [260, 130], [285, 130]),
  });
  expect(route(scene, connection, [], [0, 0], { side: 'target', valid: true, candidate: { sceneIndex: 4 },
    anchor: { position: [255, 60] } })).toEqual({ from: from.position, segments: line([120, 30], [255, 60]) });
});

test('paragraph hit testing follows the effective affine pose and revokes stale layout', () => {
  const hit = loadWorklet('hitCanvasTextCaret', ['insideClips', 'textSelectionNode', 'effectiveNodeMatrix'],
    { hitAffineClip, localPoint, mapSelectionPoint, multiplyMatrix2D, nearestCanvasTextCaret, sameCanvasSceneStamp });
  const stamp = { documentId: 'rich-text', documentGeneration: 1, documentRevision: 1,
    sceneRevision: 1, registryRevision: 1, metricsRevision: 0 };
  const layout = { elementId: 'text', elementGeneration: 1, nodeIndex: 0, stamp, bounds: [8, 8, 30, 28],
    lines: [{ top: 10, bottom: 22, fragments: [{ rect: [10, 10, 20, 12], left: 2, right: 3 }] }] };
  const node = { id: 'text', elementGeneration: 1, clipChain: [], opacity: 1, matrix: [0, 1, -1, 0, 100, 50] };
  const frame = { scene: { stamp, nodes: [node] }, moved: [true], delta: [12, -5] };
  expect(hit(frame, layout, [96, 57])).toEqual({ offset: 2, x: 10, top: 10, bottom: 22 });
  expect(hit(frame, layout, [96, 96])).toBeNull();
  expect(hit(frame, layout, [96, 96], true)).toMatchObject({ offset: 3 });
  expect(hit({ ...frame, scene: { ...frame.scene, stamp: { ...stamp, metricsRevision: 1 } } }, layout, [96, 57])).toBeNull();
});

test('the serialized scene worklet resolves live and offscreen paint state after closure initialization', () => {
  const code = compileWorklet('drawSdkScene', ['drawTopInteraction'], sceneDraw);
  const captured = [...code.matchAll(/(?:drawTopInteraction|drawSdkScene)\.__closure\s*=\s*\[([^\]]*)\]/g)]
    .flatMap(([, bindings]) => bindings.split(',').map((name) => name.trim()));
  expect(captured).toContain('drawTopInteraction');
  const names = [...new Set(captured)].filter((name) => name !== 'drawTopInteraction');
  const values = names.map((name) => name === 'noClips' ? [] : {});
  const worklet = new Function(...names, code + '\nreturn drawSdkScene;')(...values);
  const native = new Function('return ' + worklet.__initData.code)();
  const frame = { scene: { nodes: [] }, moved: [], movedIndices: [], delta: [0, 0] };
  expect(native.call(worklet, {}, frame, false)).toBeNull();
  expect(native.call(worklet, {}, frame, false, {})).toBeNull();
});

test('the serialized scheduler resolves the default pending limit inside the worklet', () => {
  const worklet = loadWorklet('scheduleCanvasFrame', [], { canvasDirtyPasses: () => 1, GRAPHITE_PENDING_LIMIT: 2 },
    readWorkletSource('render-scheduler.ts'));
  const native = new Function('return ' + worklet.__initData.code)();
  expect(native.call(worklet, null, {}, 1)).toBe('record');
  expect(native.call(worklet, null, {}, 2)).toBe('backpressure');
});

test('transform handles follow author geometry across fixed clipping and respect clips moving with the selection', () => {
  const layout = loadWorklet('selectionLayout', ['movedNodes', 'transformControlBounds'], { noMovedNodes: {} });
  const frame = { id: 'frame', guard: {}, parentIndex: -1, connectionIndices: [], clipChain: [],
    clip: { worldBounds: [0, 0, 25, 25] }, transformBounds: [0, 0, 25, 25] };
  const tile = { id: 'tile', guard: {}, parentIndex: 0, connectionIndices: [], clipChain: [0],
    transformBounds: [10, 0, 20, 20], selectionBounds: [10, 0, 15, 20] };
  expect(layout({ nodes: [frame, tile] }, ['tile']).bounds).toStrictEqual([10, 0, 20, 20]);
  expect(layout({ nodes: [frame, tile] }, ['frame']).bounds).toStrictEqual([0, 0, 25, 25]);
  const clipped = { ...tile, transformBounds: [30, 0, 20, 20], selectionBounds: undefined };
  expect(layout({ nodes: [frame, clipped] }, ['tile']).bounds).toStrictEqual([30, 0, 20, 20]);
});

test('hit testing follows the sampled element pose inside the unchanged ancestor clip', () => {
  const hit = loadWorklet('hitSdkScene', ['insideClips'], {
    mapSelectionPoint, hitAffineClip, hitAffineRect, effectiveConnectorPath: null, hitConnector: null, effectiveDecorations: null, hitAffineShape: null,
    sameRuntimeHit: null, runUiHit: null, localPoint: null, canvasGroupAllows,
  });
  const bounds = [0, 0, 40, 40];
  const owner = { matrix: [1, 0, 0, 1, 120, 0], clip: { bounds, worldBounds: [120, 0, 40, 40] } };
  const item = { bounds, worldBounds: bounds, matrix: [1, 0, 0, 1, 0, 0], clipChain: [0], opacity: 1 };
  const frame = { scene: { nodes: [owner, item] }, moved: [false, true], delta: [0, 0],
    affine: previewAffine([1, 0, 0, 1, 100, 0], [0, 0]) };
  expect(hit(frame, [130, 20])).toBe(item);
  expect(hit(frame, [110, 20])).toBeNull();
  expect(hit(frame, [20, 20])).toBeNull();

  owner.clip.shape = { fillRule: 'evenodd', contours: [
    { from: [0, 0], closed: true, segments: [{ kind: 'line', to: [40, 0] }, { kind: 'line', to: [40, 40] }, { kind: 'line', to: [0, 40] }] },
    { from: [5, 10], closed: true, segments: [{ kind: 'line', to: [20, 10] }, { kind: 'line', to: [20, 30] }, { kind: 'line', to: [5, 30] }] },
  ] };
  expect(hit(frame, [130, 20])).toBeNull();
  expect(hit(frame, [124, 20])).toBe(item);
});

test('a scoped UI hit respects the current scene, clipping, and the foreground outside the group', () => {
  const hit = loadWorklet('hitSdkScene', ['insideClips'], {
    mapSelectionPoint, hitAffineClip, hitAffineRect, canvasGroupAllows,
    effectiveConnectorPath: null, hitConnector: null, effectiveDecorations: null, hitAffineShape: null,
    sameRuntimeHit: null, runUiHit: null, localPoint: null,
  });
  const matrix = [1, 0, 0, 1, 0, 0];
  const clipBounds = [0, 0, 40, 40];
  const clip = { id: 'frame', opacity: 1, matrix, clip: { bounds: clipBounds, worldBounds: clipBounds }, parentIndex: -1 };
  const group = { id: 'group', elementGeneration: 1, group: true, opacity: 1, parentIndex: 0 };
  const makeTile = (id, parentIndex, bounds, clipChain) => ({
    id, parentIndex, opacity: 1, matrix, clipChain, bounds, worldBounds: bounds,
  });
  const child = makeTile('child', 1, [10, 10, 60, 20], [0]);
  const front = makeTile('front', -1, [30, 0, 5, 40], []);
  const scene = { stamp: { documentGeneration: 1, sceneRevision: 1 }, nodes: [clip, group, child, front] };
  const frame = { scene, moved: [], delta: [0, 0] };
  const scope = enterCanvasGroupScope(scene, null, group);
  expect(hit(frame, [20, 20], undefined, scope)).toBe(child);
  expect(hit(frame, [33, 20])).toBe(front);
  expect(hit(frame, [33, 20], undefined, scope)).toBeNull();
  expect(hit(frame, [50, 20], undefined, scope)).toBeNull();
  const published = { ...frame, scene: { ...scene, stamp: { ...scene.stamp, sceneRevision: 2 } } };
  expect(hit(published, [20, 20], undefined, scope)).toBeNull();
});

test('the toolbar follows the effective node and edge geometry and revokes a stale selection', () => {
  const bounds = loadWorklet('canvasSelectionToolbarBounds',
    [...connectorPathWorklets, 'effectiveConnectorPath', 'projectedToolbarBounds', 'toolbarNodeBounds'],
    { connectorPath, connectorPathMidpoint, mapSelectionPoint, multiplyMatrix2D });
  const stamp = { documentId: 'graph', documentGeneration: 5 };
  const matrix = [1, 0, 0, 1, 0, 0];
  const clip = (bounds) => ({ matrix, clip: { bounds, worldBounds: bounds } });
  const node = { id: 'card', elementGeneration: 12, opacity: 1, matrix, bounds: [80, 40, 120, 96],
    worldBounds: [80, 40, 120, 96], clipChain: [0, 1] };
  const frame = { scene: { stamp, nodes: [clip([110, 50, 80, 130]), clip([96, 20, 64, 160]), node] },
    selectedElements: { card: true }, moved: [false, false, true], delta: [40, 20] };
  const target = { id: 'card', documentId: 'graph', documentGeneration: 5, elementGeneration: 12 };
  expect(bounds(frame, target)).toEqual([120, 60, 40, 96]);
  expect(bounds(frame, { ...target, documentGeneration: 4 })).toBeNull();
  expect(bounds(frame, { ...target, elementGeneration: 11 })).toBeNull();
  expect(bounds({ ...frame, selectedElements: undefined }, target)).toBeNull();
  const from = [0, 0], to = [200, 0], path = { from, segments: [{ kind: 'line', to }] };
  const edge = { id: 'edge', elementGeneration: 8, opacity: 1, worldBounds: [0, 0, 200, 0], bounds: [0, 0, 200, 0],
    connection: { sourceIndex: -1, targetIndex: -1, anchors: [{ position: from }, { position: to }], path } };
  const edgeFrame = { scene: { stamp, nodes: [edge] }, selectedConnection: 'edge', moved: [], delta: [0, 0] };
  const edgeTarget = { ...target, id: 'edge', elementGeneration: 8 };
  expect(bounds(edgeFrame, edgeTarget)).toEqual([100, 0, 0, 0]);
  expect(bounds({ ...edgeFrame, connectorControls: { id: 'edge', preview: { path: { from,
    segments: [{ kind: 'line', to: [100, 100] }, { kind: 'line', to }] } } } }, edgeTarget)).toEqual([100, 100, 0, 0]);
});

test('the measured toolbar fits the viewport in native dp and hides for offscreen or oversized targets', () => {
  const camera = { x: 0, y: 0, zoom: 1 };
  expect(placeCanvasSelectionToolbar([100, 80, 100, 40], camera, [400, 220], [144, 44])).toEqual([78, 28]);
  expect(placeCanvasSelectionToolbar([375, 0, 50, 24], camera, [400, 220], [144, 44])).toEqual([248, 32]);
  expect(placeCanvasSelectionToolbar([375, 0, 50, 24], { ...camera, zoom: 2 }, [400, 220], [144, 44])).toBeNull();
  expect(placeCanvasSelectionToolbar([100, 80, 100, 40], camera, [400, 220], [390, 44])).toBeNull();
});

test('serialized computeFloatingOrigin worklet executes without unbound default-parameter globals', () => {
  const worklet = loadWorklet('computeFloatingOrigin', [], {}, sceneDraw);
  const native = new Function('return ' + worklet.__initData.code)();
  expect(native.call(worklet, { x: 0, y: 0, zoom: 1 }, [400, 300])).toEqual({
    origin: [0, 0],
    camera: { x: 0, y: 0, zoom: 1 },
  });
  const far = native.call(worklet, { x: 200 - 999_500 * 32, y: 150 - 999_500 * 32, zoom: 32 }, [400, 300]);
  expect(far.origin).toEqual([999_500, 999_500]);
  expect(far.camera).toEqual({ x: 200, y: 150, zoom: 32 });
  const custom = native.call(worklet, { x: 200 - 500, y: 150 - 500, zoom: 1 }, [400, 300], 100);
  expect(custom.origin).toEqual([500, 500]);
});

test('serialized background grid worklets (gridLevel, projectGrid, drawCanvasBackground) execute cleanly', () => {
  const bgSource = readWorkletSource('canvas-background.tsx');
  const gridWorklet = loadWorklet(
    'gridLevel',
    ['positiveFinite', 'spacingAt', 'resolveHysteresisBounds'],
    {
      GRID_DWELL_MS: 220,
      DEFAULT_MIN_SCREEN_SPACING: 16,
      DEFAULT_MAX_SCREEN_SPACING: 64,
      DEFAULT_TARGET_SCREEN_SPACING: 32,
    },
    bgSource,
  );
  const gridNative = new Function('return ' + gridWorklet.__initData.code)();
  const initial = gridNative.call(gridWorklet, null, 1, 0);
  expect(initial.worldSpacing).toBe(32);

  const projWorklet = loadWorklet('projectGrid', ['positiveFinite'], {}, bgSource);
  const projNative = new Function('return ' + projWorklet.__initData.code)();
  expect(projNative.call(projWorklet, { x: -8, y: 8, zoom: 1 }, 32, 320, 200, 4)).toMatchObject({
    step: 32, left: 24, top: 8, majorGap: 4, majorStep: 128,
  });

  let disposed = 0;
  let lines = 0;
  const fakePaint = () => ({
    setColor: () => {},
    setAntiAlias: () => {},
    setStyle: () => {},
    setStrokeWidth: () => {},
    dispose: () => { disposed += 1; },
  });
  const drawWorklet = loadWorklet(
    'drawCanvasBackground',
    ['positiveFinite', 'projectGrid', 'resolvePaints', 'isMajorCoordinate'],
    {
      DEFAULT_GRID_COLOR: '#334155',
      DEFAULT_GRID_MAJOR_COLOR: '#475569',
      DEFAULT_GRID_DOT_RADIUS: 1.5,
      PaintStyle: { Fill: 0, Stroke: 1 },
      Skia: { Color: (c) => c, Paint: fakePaint },
    },
    bgSource,
  );
  const drawNative = new Function('return ' + drawWorklet.__initData.code)();
  const stats = drawNative.call(
    drawWorklet,
    { drawLine: () => { lines += 1; }, drawCircle: () => {} },
    { x: 0, y: 0, zoom: 1 },
    128,
    128,
    { variant: 'lines', worldSpacing: 32, majorGap: 4, pixelRatio: 2 },
  );
  expect(stats.variant).toBe('lines');
  expect(lines).toBeGreaterThan(0);
  expect(disposed).toBe(2);
});

test('serialized touch-session worklets (advanceCanvasDragPinch, advanceCanvasHover) execute cleanly', () => {
  const touchSource = readWorkletSource('touch-session.ts');
  const dragPinch = loadWorklet(
    'advanceCanvasDragPinch',
    ['createCanvasDragPinchState', 'advanceCanvasTouch', 'pairOf', 'orderedPair'],
    { CANVAS_LONG_PRESS_MS: 500, slop: 4, drain: { owner: 'drain' }, idle: { session: null } },
    touchSource,
  );
  const dragPinchNative = new Function('return ' + dragPinch.__initData.code)();
  const c1 = { id: 1, x: 10, y: 20 };
  const c1Move = { id: 1, x: 30, y: 20 };
  const c2 = { id: 2, x: 70, y: 20 };
  const step1 = dragPinchNative.call(dragPinch, null, {
    kind: 'down',
    timestamp: 0,
    allTouches: [c1],
    changedTouches: [c1],
  });
  expect(step1.state.mode).toBe('pending');
  const step2 = dragPinchNative.call(dragPinch, step1.state, {
    kind: 'move',
    timestamp: 16,
    allTouches: [c1Move],
    changedTouches: [c1Move],
  });
  expect(step2.state.mode).toBe('dragging');
  const step3 = dragPinchNative.call(dragPinch, step2.state, {
    kind: 'down',
    timestamp: 32,
    allTouches: [c1Move, c2],
    changedTouches: [c2],
  });
  expect(step3.state.mode).toBe('pinch');
  expect(step3.cancelDrag).toBe(true);
  expect(step3.pinchTakeover).toBe(true);

  const hover = loadWorklet(
    'advanceCanvasHover',
    ['clamp', 'normalizeCanvasPointerType', 'normalizeCanvasPressure', 'normalizeStylusTilt', 'normalizeMouseButton', 'normalizeCanvasPointer'],
    { HALF_PI: Math.PI / 2, DEG_TO_RAD: Math.PI / 180, RAD_TO_DEG: 180 / Math.PI },
    touchSource,
  );
  const hoverNative = new Function('return ' + hover.__initData.code)();
  const hovered = hoverNative.call(hover, null, {
    kind: 'move',
    pointer: { id: 1, x: 40, y: 60, pointerType: 'mouse' },
  });
  expect(hovered.state.active).toBe(true);
  expect(hovered.state.pointer?.pointerType).toBe('mouse');
});

test('every worklet in packages/react-native/src compiles with react-native-worklets/plugin with zero unbound globals', () => {
  const allowedGlobals = new Set([
    'Math', 'Number', 'String', 'Boolean', 'Array', 'Object', 'Date', 'JSON', 'Error', 'TypeError', 'RangeError',
    'Set', 'Map', 'WeakSet', 'WeakMap', 'RegExp', 'Promise', 'Symbol', 'BigInt',
    'Float32Array', 'Float64Array', 'Int32Array', 'Uint32Array', 'Uint16Array', 'Uint8Array', 'Uint8ClampedArray',
    'undefined', 'NaN', 'Infinity', 'isFinite', 'isNaN', 'parseFloat', 'parseInt',
    'console', 'performance', 'globalThis', 'setTimeout', 'clearTimeout', 'arguments',
    '_WORKLET', '__reanimatedLoggerConfig', '_toString', '_log',
  ]);
  const srcRoot = fileURLToPath(new URL('../../../packages/react-native/src', import.meta.url));
  const files = readdirSync(srcRoot).filter((name) => name.endsWith('.ts') || name.endsWith('.tsx'));
  const failures = [];
  let checkedWorklets = 0;

  for (const name of files) {
    const full = join(srcRoot, name);
    const source = readFileSync(full, 'utf8');
    if (!source.includes("'worklet'") && !source.includes('"worklet"')) continue;
    const js = ts.transpileModule(source, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, module: ts.ModuleKind.ESNext },
      fileName: full,
    }).outputText;
    const res = babel.transformSync(js, {
      filename: full,
      plugins: [plugin],
      ast: true,
      babelrc: false,
      configFile: false,
    });
    babel.traverse(res.ast, {
      VariableDeclarator(path) {
        if (path.node.id.type !== 'Identifier' || !/^_worklet_\d+_init_data$/.test(path.node.id.name)) return;
        if (path.node.init?.type !== 'ObjectExpression') return;
        const codeProp = path.node.init.properties.find((prop) => prop.type === 'ObjectProperty' && prop.key.name === 'code');
        if (!codeProp || codeProp.value.type !== 'StringLiteral') return;
        checkedWorklets += 1;
        const wCode = codeProp.value.value;
        const wAst = babel.parseSync(wCode, { filename: full, babelrc: false, configFile: false });
        babel.traverse(wAst, {
          Program(wp) {
            const unknown = Object.keys(wp.scope.globals).filter((g) => !allowedGlobals.has(g));
            if (unknown.length > 0) {
              failures.push(`${name}: ${wCode.slice(0, wCode.indexOf('{') + 1)} -> unbound: ${unknown.join(', ')}`);
            }
          },
        });
      },
    });
  }

  expect(checkedWorklets).toBeGreaterThan(200);
  expect(failures).toEqual([]);
}, 30_000);
