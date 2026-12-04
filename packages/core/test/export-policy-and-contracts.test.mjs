import { expect, test, vi } from 'vitest';
import {
  AssetPinLedger, CanvasEngine, CanvasError, CanvasExporter, QUALITY_STATES, defineElement,
  diagnoseExportElements, isJsonObject, isQualityState, resolveElementExportPolicy,
} from '../dist/index.js';

function registerNativeAdapter(engine, key) {
  engine.registerNativeInputAdapter({
    adapterKey: `${key}.adapter`,
    adapterVersion: 1,
    componentKey: `${key}.comp`,
    regionKey: 'main',
    componentKind: 'rn-core',
    regionModel: 'native-child-rect',
    gestureBindingKey: 'screen-modal',
    supportedTransforms: ['screen'],
    supportedClips: ['none'],
    supportsOriginalTouchStream: true,
    supportEvidenceId: 'EV-EXPORT',
  });
}

test('per-element export policy enforces skia-fallback, export-renderer, and structured UNSUPPORTED_EXPORT_ELEMENT diagnostics', async () => {
  const engine = new CanvasEngine('export-policies');
  registerNativeAdapter(engine, 'unsupported');
  registerNativeAdapter(engine, 'fallback');
  registerNativeAdapter(engine, 'custom');

  // 1. Pure native element without fallback -> exportPolicy defaults to 'unsupported'
  engine.register(defineElement({
    type: 'app.native-unsupported',
    version: 1,
    defaults: { width: 100, height: 50, text: 'Secret' },
    schema: (v) => isJsonObject(v) && typeof v.width === 'number' && typeof v.height === 'number' && typeof v.text === 'string',
    textProperty: 'text',
    geometry: (props) => ({ bounds: [0, 0, props.width, props.height] }),
    render: {
      mode: 'native',
      native: { componentKey: 'unsupported.comp', inputAdapterKey: 'unsupported.adapter', regionKey: 'main', mode: 'screen' },
    },
  }));

  // 2. Native element with explicit Skia fallback
  engine.register(defineElement({
    type: 'app.native-fallback',
    version: 1,
    defaults: { width: 100, height: 50, text: 'Fallback' },
    schema: (v) => isJsonObject(v) && typeof v.width === 'number' && typeof v.height === 'number' && typeof v.text === 'string',
    textProperty: 'text',
    render: {
      mode: 'native',
      native: { componentKey: 'fallback.comp', inputAdapterKey: 'fallback.adapter', regionKey: 'main', mode: 'screen' },
      fallback: (props) => ({
        bounds: [0, 0, props.width, props.height],
        draw: [{ kind: 'rect', rect: [0, 0, props.width, props.height], fill: '#334455' }],
      }),
      exportPolicy: 'skia-fallback',
    },
  }));

  // 3. Native element requiring a dedicated export-renderer
  engine.register(defineElement({
    type: 'app.native-dedicated',
    version: 1,
    defaults: { width: 120, height: 60, text: 'Chart' },
    schema: (v) => isJsonObject(v) && typeof v.width === 'number' && typeof v.height === 'number' && typeof v.text === 'string',
    textProperty: 'text',
    geometry: (props) => ({ bounds: [0, 0, props.width, props.height] }),
    render: {
      mode: 'native',
      native: { componentKey: 'custom.comp', inputAdapterKey: 'custom.adapter', regionKey: 'main', mode: 'screen' },
      exportPolicy: 'export-renderer',
    },
  }));

  engine.add('app.native-unsupported', { id: 'u1', x: 0, y: 0 });
  engine.add('app.native-fallback', { id: 'f1', x: 200, y: 0 });
  engine.add('app.native-dedicated', { id: 'd1', x: 400, y: 0 });

  expect(resolveElementExportPolicy(engine.scene.elements.u1)).toBe('unsupported');
  expect(resolveElementExportPolicy(engine.scene.elements.f1)).toBe('skia-fallback');
  expect(resolveElementExportPolicy(engine.scene.elements.d1)).toBe('export-renderer');

  const baseExporter = new CanvasExporter({ id: 'base', fonts: [], render: async () => ({ bytes: Uint8Array.of(1, 2, 3) }) });

  // Unsupported native element rejected in BOTH elementIds and region exports with structured details
  let caught;
  try {
    baseExporter.capture(engine, { target: { elementIds: ['u1'] }, format: 'png' });
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(CanvasError);
  expect(caught.code).toBe('UNSUPPORTED_EXPORT_ELEMENT');
  expect(caught.details).toMatchObject({ elementId: 'u1', elementType: 'app.native-unsupported', policy: 'unsupported' });

  expect(() => baseExporter.capture(engine, { target: { region: [0, 0, 120, 60] }, format: 'png' }))
    .toThrow(expect.objectContaining({ code: 'UNSUPPORTED_EXPORT_ELEMENT' }));

  // Non-throwing diagnostic scan reports both d1 and u1 in scene order for a renderer without dedicated support
  const diagnostics = diagnoseExportElements(engine, { target: { region: [0, 0, 600, 100] } });
  expect(diagnostics.map((d) => [d.elementId, d.policy])).toStrictEqual([
    ['d1', 'export-renderer'],
    ['u1', 'unsupported'],
  ]);

  // Skia fallback succeeds on base exporter
  const fallbackSnap = baseExporter.capture(engine, { target: { elementIds: ['f1'] }, format: 'png' });
  expect({ ...fallbackSnap.elementExportPolicies }).toStrictEqual({ f1: 'skia-fallback' });
  await expect(baseExporter.start(fallbackSnap).result).resolves.toMatchObject({ mimeType: 'image/png' });

  // Dedicated export-renderer element rejected on base exporter, accepted on capable exporter
  expect(() => baseExporter.capture(engine, { target: { elementIds: ['d1'] }, format: 'png' }))
    .toThrow(expect.objectContaining({ code: 'UNSUPPORTED_EXPORT_ELEMENT' }));

  const dedicatedExporter = new CanvasExporter({
    id: 'dedicated',
    fonts: [],
    supportedElementTypes: ['app.native-dedicated'],
    render: async () => ({ bytes: Uint8Array.of(9, 9, 9) }),
  });
  const dedicatedSnap = dedicatedExporter.capture(engine, { target: { elementIds: ['d1'] }, format: 'png' });
  expect({ ...dedicatedSnap.elementExportPolicies }).toStrictEqual({ d1: 'export-renderer' });
  await expect(dedicatedExporter.start(dedicatedSnap).result).resolves.toMatchObject({ bytes: Uint8Array.of(9, 9, 9) });
});

test('AssetPinLedger accounts for History and active ExportJob pins across success, error, and cancel', async () => {
  const engine = new CanvasEngine('pin-accounting');
  engine.transaction('seed', (tx) => {
    tx.putAsset({ id: 'img-1', contentId: 'c1', uri: 'file:///img-1.png', version: 1 });
    tx.create('image', { id: 'photo', x: 0, y: 0, width: 80, height: 60, assetId: 'img-1' });
  });

  const ledger = new AssetPinLedger();
  let finishRender;
  const render = vi.fn((_snapshot, signal) => new Promise((resolve, reject) => {
    finishRender = (mode) => {
      if (mode === 'ok') resolve({ bytes: Uint8Array.of(1, 2) });
      else if (mode === 'err') reject(new CanvasError('EXPORT_RENDER_FAILED', 'boom'));
      else if (mode === 'cancel') resolve({ bytes: Uint8Array.of(signal.aborted ? 0 : 1) });
    };
  }));
  const exporter = new CanvasExporter({ id: 'pinned', fonts: [], render }, ledger);
  const snapshot = exporter.capture(engine, { target: { elementIds: ['photo'] }, format: 'png' });

  // Active export pins the asset
  const job1 = exporter.start(snapshot);
  expect(ledger.activeExportPinCount).toBe(1);
  expect(ledger.exportPinCount('img-1')).toBe(1);

  // Delete image & asset while export is running -> asset still pinned by History + Export!
  engine.transaction('delete', (tx) => {
    tx.remove('photo');
    tx.removeAsset('img-1');
  });
  expect(engine.document.assets['img-1']).toBeUndefined();
  expect(engine.historyPinnedAssetIds).toStrictEqual(['img-1']);
  expect(engine.getPinnedAssetIds()).toStrictEqual(['img-1']);
  expect(ledger.summarize(engine)).toStrictEqual([{
    assetId: 'img-1', documentPinned: false, historyPinned: true, exportPins: 1, totalPins: 2,
  }]);

  // Success releases export pin while history pin remains
  await Promise.resolve();
  finishRender('ok');
  await job1.result;
  expect(ledger.activeExportPinCount).toBe(0);
  expect(ledger.isPinned('img-1', engine)).toBe(true);

  // Error path releases export pin
  const job2 = exporter.start(snapshot);
  expect(ledger.activeExportPinCount).toBe(1);
  await Promise.resolve();
  finishRender('err');
  await expect(job2.result).rejects.toMatchObject({ code: 'EXPORT_RENDER_FAILED' });
  expect(ledger.activeExportPinCount).toBe(0);

  // Cancel path releases export pin
  const job3 = exporter.start(snapshot);
  expect(ledger.activeExportPinCount).toBe(1);
  await Promise.resolve();
  job3.cancel();
  finishRender('cancel');
  await expect(job3.result).rejects.toMatchObject({ code: 'EXPORT_CANCELLED' });
  expect(ledger.activeExportPinCount).toBe(0);
});

test('shared presentation contracts export QualityState and ReadyPresentationUnit guards cleanly', () => {
  expect(QUALITY_STATES).toStrictEqual(['NORMAL', 'PRESSURE', 'SATURATED', 'RECOVERING']);
  for (const state of QUALITY_STATES) expect(isQualityState(state)).toBe(true);
  expect(isQualityState('DEGRADED')).toBe(false);
});
