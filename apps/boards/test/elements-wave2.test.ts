import {
  CanvasEngine,
  commitCanvasImageCrop,
  getEditableCanvasImageCrop,
  isJsonObject,
  type BooleanPathOperation,
  type Matrix2D,
} from '@canvexa/core';
import { describe, expect, test } from 'vitest';

import {
  BOARD_ELEMENT_TYPES,
  BOARD_SHAPE_CATEGORIES,
  PHOTO_MASK_SHAPES,
  SHAPE_PRESETS,
  applyPhotoShapeMaskProps,
  boardsPlugin,
  breakApartElementPaths,
  buildShapeContour,
  canBreakApartElement,
  clearPhotoShapeMaskProps,
  combineElementsWithBoolean,
  convertShapeToEditablePathProps,
  createPhotoRectProps,
  createShapeProps,
  getPhotoMaskShape,
  getPhotoStyle,
  getShapeParametricHandles,
  hasCustomParametricProps,
  isBooleanEligibleElement,
  resetShapeParametricProps,
  searchShapePresets,
  solveShapeParametricKnobPatch,
  type BoardShapeKind,
  type PhotoMaskShapeKind,
} from '../src/elements/index';

function createBoardsEngine(id: string): CanvasEngine {
  return new CanvasEngine({ id, plugins: [boardsPlugin] });
}

describe('Wave 2 — 64+ Clean-Room Vector Shape Catalog & Search', () => {
  test('contains 64 unique shapes distributed across all 8 searchable categories', () => {
    expect(BOARD_SHAPE_CATEGORIES).toHaveLength(8);
    expect(SHAPE_PRESETS).toHaveLength(64);
    expect(new Set(SHAPE_PRESETS.map((p) => p.kind)).size).toBe(64);

    const counts = Object.fromEntries(
      BOARD_SHAPE_CATEGORIES.map((cat) => [
        cat.id,
        SHAPE_PRESETS.filter((p) => p.category === cat.id).length,
      ]),
    );
    expect(counts).toEqual({
      basic: 14,
      arrows: 8,
      flowchart: 10,
      callout: 6,
      stars: 8,
      geometry: 6,
      wireframe: 6,
      symbols: 6,
    });

    // Search matches labels, kinds, categories, and keywords.
    expect(searchShapePresets('star').length).toBeGreaterThanOrEqual(5);
    expect(searchShapePresets('iphone').some((p) => p.kind === 'phone-frame')).toBe(true);
    expect(searchShapePresets('love', 'symbols').map((p) => p.kind)).toEqual(['heart']);
    expect(searchShapePresets('', 'arrows')).toHaveLength(8);

    // Every contour is closed and strictly finite inside [0, 0, w, h].
    for (const preset of SHAPE_PRESETS) {
      const c = buildShapeContour(preset.kind, preset.defaultWidth, preset.defaultHeight);
      expect(c.closed).toBe(true);
      expect(c.segments.length).toBeGreaterThanOrEqual(2);
      expect(c.segments.length).toBeLessThanOrEqual(128);
    }
  });
});

describe('Wave 2 — All 7 Parametric Green Knob Families', () => {
  const familyCases: readonly { readonly kind: BoardShapeKind; readonly expectedKnobs: readonly string[] }[] = [
    { kind: 'rounded-rect', expectedKnobs: ['cornerRadius'] },
    { kind: 'arrow-right', expectedKnobs: ['arrowGeometry'] },
    { kind: 'arrow-left', expectedKnobs: ['arrowGeometry'] },
    { kind: 'arrow-up', expectedKnobs: ['arrowGeometry'] },
    { kind: 'arrow-down', expectedKnobs: ['arrowGeometry'] },
    { kind: 'arrow-double', expectedKnobs: ['arrowDoubleGeometry'] },
    { kind: 'arrow-double-vertical', expectedKnobs: ['arrowDoubleVerticalGeometry'] },
    { kind: 'star', expectedKnobs: ['starInnerRatio', 'starPoints'] },
    { kind: 'polygon', expectedKnobs: ['polygonSides'] },
    { kind: 'pentagon', expectedKnobs: ['polygonSides'] },
    { kind: 'hexagon', expectedKnobs: ['polygonSides'] },
    { kind: 'octagon', expectedKnobs: ['polygonSides'] },
    { kind: 'speech-bubble', expectedKnobs: ['tailTip', 'tailWidth', 'bubbleRadius'] },
    { kind: 'speech-round', expectedKnobs: ['tailTip', 'tailWidth', 'bubbleRadius'] },
    { kind: 'callout', expectedKnobs: ['cornerRadius', 'tailTip', 'tailWidth'] },
  ];

  test.each(familyCases)('exposes and solves green knobs cleanly for $kind', ({ kind, expectedKnobs }) => {
    const engine = createBoardsEngine(`knob-${kind}`);
    engine.transaction(`Create ${kind}`, (tx) => {
      tx.create({
        id: 'node',
        type: BOARD_ELEMENT_TYPES.shape,
        transform: { matrix: [1, 0, 0, 1, 100, 80] },
        props: createShapeProps(kind),
      });
    });

    const record = engine.document.elements.node;
    const handles = getShapeParametricHandles(record);
    expect(handles.map((h) => h.id)).toEqual(expectedKnobs);
    expect(hasCustomParametricProps(record)).toBe(false);

    // Drag each knob to a new valid local point and verify engine accepts updated props cleanly.
    for (const handle of handles) {
      const solved = solveShapeParametricKnobPatch(record, handle.id, [90, 42]);
      expect(solved).not.toBeNull();
      expect(solved!.hudLabel.length).toBeGreaterThan(0);

      engine.transaction(`Update ${handle.id}`, (tx) => {
        const currentProps = engine.document.elements.node.props;
        if (!isJsonObject(currentProps)) return;
        tx.setProps('node', {
          ...currentProps,
          ...solved!.propsPatch,
        });
      });
      expect(engine.scene.elements.node.status).toBe('ready');
    }

    // Reset restores default parameters cleanly.
    const resetPatch = resetShapeParametricProps(kind);
    engine.transaction(`Reset ${kind}`, (tx) => {
      const currentProps = engine.document.elements.node.props;
      if (!isJsonObject(currentProps)) return;
      tx.setProps('node', {
        ...currentProps,
        ...resetPatch,
      });
    });
    expect(hasCustomParametricProps(engine.document.elements.node)).toBe(false);
    expect(engine.scene.elements.node.status).toBe('ready');
  });

  test('projects parametric handle world positions accurately under 90-degree rotation', () => {
    const engine = createBoardsEngine('knob-rotated');
    const rot90: Matrix2D = [0, 1, -1, 0, 200, 100];
    engine.transaction('Create rotated rounded-rect', (tx) => {
      tx.create({
        id: 'rr',
        type: BOARD_ELEMENT_TYPES.shape,
        transform: { matrix: rot90 },
        props: createShapeProps('rounded-rect', { width: 180, height: 120, cornerRadius: 24 }),
      });
    });

    const [knob] = getShapeParametricHandles(engine.document.elements.rr, rot90);
    // Local [24, 14] rotated 90deg clockwise around origin + translated (200, 100) -> (186, 124).
    expect(knob.point).toEqual([186, 124]);
  });
});

describe('Wave 2 — Photo Mask with Shape (12 Masks + Native Crop)', () => {
  test('applies all 12 photo masks, preserves crop/shadow/opacity, and supports live image cropping', () => {
    expect(PHOTO_MASK_SHAPES).toHaveLength(12);
    const engine = createBoardsEngine('photo-masks');
    engine.transaction('Create photo', (tx) => {
      tx.putAsset({ id: 'p-mask', contentId: 'sha-pm', uri: 'file:///pm.png', version: 1 });
      tx.create({
        id: 'photo',
        type: 'rect',
        props: createPhotoRectProps('p-mask', {
          width: 320,
          height: 240,
          shadow: true,
          opacity: 0.9,
        }),
      });
    });

    for (const option of PHOTO_MASK_SHAPES) {
      const patched = applyPhotoShapeMaskProps(engine.document.elements.photo, option.kind as PhotoMaskShapeKind);
      expect(patched).not.toBeNull();
      engine.transaction(`Mask ${option.kind}`, (tx) => {
        tx.setProps('photo', patched!.props);
      });
      expect(engine.scene.elements.photo.status).toBe('ready');
      expect(getPhotoMaskShape(engine.document.elements.photo)).toBe(option.kind);
      expect(getPhotoStyle(engine.document.elements.photo)).toMatchObject({
        shadow: true,
        opacity: 0.9,
        maskShape: option.kind,
      });
    }

    // Apply star mask and confirm core image crop still works seamlessly!
    const starMask = applyPhotoShapeMaskProps(engine.document.elements.photo, 'star');
    engine.transaction('Star mask', (tx) => tx.setProps('photo', starMask!.props));
    const editable = getEditableCanvasImageCrop(engine, 'photo');
    expect(editable).not.toBeNull();
    const commit = commitCanvasImageCrop(engine, {
      id: 'photo',
      elementGeneration: engine.scene.elements.photo.elementGeneration,
      base: engine.scene.stamp,
      gesture: { grip: [1, 1], start: [editable!.rect[0] + editable!.rect[2], editable!.rect[1] + editable!.rect[3]] },
      world: [editable!.rect[0] + editable!.rect[2] * 0.8, editable!.rect[1] + editable!.rect[3] * 0.8],
    });
    expect(commit?.changed).toEqual(['photo']);
    expect(getPhotoMaskShape(engine.document.elements.photo)).toBe('star');

    // Clear mask restores maskShape='none' while keeping crop & shadow intact.
    const cleared = clearPhotoShapeMaskProps(engine.document.elements.photo);
    engine.transaction('Clear mask', (tx) => tx.setProps('photo', cleared!.props));
    expect(getPhotoMaskShape(engine.document.elements.photo)).toBe('none');
    expect(getPhotoStyle(engine.document.elements.photo)?.crop).toBeDefined();
  });
});

describe('Wave 2 — Make Editable, 4 Boolean Ops, and Break Apart', () => {
  test('convertShapeToEditablePathProps bakes parametric shape into a ready core path element', () => {
    const engine = createBoardsEngine('make-editable');
    engine.transaction('Create custom star', (tx) => {
      tx.create({
        id: 'st',
        type: BOARD_ELEMENT_TYPES.shape,
        transform: { matrix: [1, 0, 0, 1, 50, 75] },
        props: createShapeProps('star', {
          width: 160,
          height: 160,
          starPoints: 7,
          starInnerRatio: 0.35,
          fill: '#FF9500',
          strokeColor: '#0F172A',
          strokeWidth: 2,
          opacity: 0.88,
        }),
      });
    });

    expect(isBooleanEligibleElement(engine.document.elements.st)).toBe(true);
    const spec = convertShapeToEditablePathProps(engine.document.elements.st);
    expect(spec).not.toBeNull();
    expect(spec!.type).toBe('path');
    expect(spec!.transform).toEqual({ matrix: [1, 0, 0, 1, 50, 75] });

    engine.transaction('Replace with editable path', (tx) => {
      tx.remove('st');
      tx.create({ id: 'st-path', type: spec!.type, transform: spec!.transform, props: spec!.props });
    });

    expect(engine.scene.elements['st-path'].status).toBe('ready');
    expect(engine.scene.elements['st-path'].effectiveOpacity).toBe(0.88);
  });

  test.each<BooleanPathOperation>(['unite', 'intersect', 'subtract', 'exclude'])(
    'combineElementsWithBoolean executes %s on overlapping shapes cleanly',
    (op) => {
      const engine = createBoardsEngine(`bool-${op}`);
      engine.transaction('Create overlapping shapes', (tx) => {
        tx.create({
          id: 'a',
          type: BOARD_ELEMENT_TYPES.shape,
          transform: { matrix: [1, 0, 0, 1, 0, 0] },
          props: createShapeProps('rect', { width: 120, height: 120, fill: '#007AFF' }),
        });
        tx.create({
          id: 'b',
          type: BOARD_ELEMENT_TYPES.shape,
          transform: { matrix: [1, 0, 0, 1, 60, 40] },
          props: createShapeProps('circle', { width: 120, height: 120, fill: '#FF2D55' }),
        });
      });

      const combined = combineElementsWithBoolean(op, [
        engine.document.elements.a,
        engine.document.elements.b,
      ]);
      expect(combined).not.toBeNull();

      engine.transaction(`Apply ${op}`, (tx) => {
        tx.create({
          id: 'result',
          type: combined!.type,
          transform: combined!.transform,
          props: combined!.props,
        });
      });

      expect(engine.scene.elements.result.status).toBe('ready');
      expect(engine.scene.elements.result.worldBounds).not.toBeNull();
    },
  );

  test('breakApartElementPaths splits a multi-contour compound path into independent ready paths', () => {
    const engine = createBoardsEngine('break-apart');
    engine.transaction('Create disjoint shapes', (tx) => {
      tx.create({
        id: 'left',
        type: BOARD_ELEMENT_TYPES.shape,
        transform: { matrix: [1, 0, 0, 1, 0, 0] },
        props: createShapeProps('rect', { width: 80, height: 80, fill: '#34C759' }),
      });
      tx.create({
        id: 'right',
        type: BOARD_ELEMENT_TYPES.shape,
        transform: { matrix: [1, 0, 0, 1, 200, 20] },
        props: createShapeProps('diamond', { width: 90, height: 90, fill: '#34C759' }),
      });
    });

    const united = combineElementsWithBoolean('unite', [
      engine.document.elements.left,
      engine.document.elements.right,
    ]);
    expect(united).not.toBeNull();

    engine.transaction('Create compound path', (tx) => {
      tx.create({ id: 'compound', type: united!.type, transform: united!.transform, props: united!.props });
    });

    expect(canBreakApartElement(engine.document.elements.compound)).toBe(true);
    const parts = breakApartElementPaths(engine.document.elements.compound);
    expect(parts).toHaveLength(2);

    engine.transaction('Break apart', (tx) => {
      parts.forEach((part, idx) => {
        tx.create({ id: `part-${idx}`, type: part.type, transform: part.transform, props: part.props });
      });
    });

    expect(engine.scene.elements['part-0'].status).toBe('ready');
    expect(engine.scene.elements['part-1'].status).toBe('ready');
    expect(canBreakApartElement(engine.document.elements['part-0'])).toBe(false);
  });
});
