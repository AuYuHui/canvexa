import {
  CanvasEngine,
  commitCanvasImageCrop,
  getEditableCanvasImageCrop,
} from '@canvexa/core';
import { describe, expect, test } from 'vitest';

import {
  BOARD_ELEMENT_TYPES,
  applyBatchStylePatch,
  applyPhotoStylePatch,
  boardsPlugin,
  changeShapeKindProps,
  createPhotoRectProps,
  createShapeProps,
  createStickyProps,
  createTextBoxProps,
  getPhotoStyle,
  getSharedSelectionStyle,
  isPhotoElement,
} from '../src/elements/index';

function createBoardsEngine(id: string): CanvasEngine {
  return new CanvasEngine({ id, plugins: [boardsPlugin] });
}

describe('Batch 1 helpers — changeShapeKindProps, batch styling, and photo styles', () => {
  test('changeShapeKindProps swaps contour in-place while preserving text, styling, bounds, and connectors', () => {
    const engine = createBoardsEngine('change-shape-kind');
    engine.transaction('Create connected shapes', (tx) => {
      tx.create({
        id: 'source',
        type: BOARD_ELEMENT_TYPES.shape,
        transform: { matrix: [1, 0, 0, 1, 20, 20] },
        props: createShapeProps('rounded-rect', {
          width: 240,
          height: 150,
          text: 'Auth Gate',
          fill: '#007AFF',
          textColor: '#FFFFFF',
          strokeStyle: 'dashed',
          strokeColor: '#1E293B',
          strokeWidth: 3,
          cornerRadius: 20,
          shadow: true,
          opacity: 0.9,
          fontFamily: 'Georgia',
          fontWeight: 700,
          italic: true,
          align: 'right',
          vAlign: 'bottom',
          spans: [{ start: 0, end: 4, style: { decoration: 'underline' } }],
        }),
      });
      tx.create({
        id: 'target',
        type: BOARD_ELEMENT_TYPES.sticky,
        transform: { matrix: [1, 0, 0, 1, 360, 20] },
        props: createStickyProps({ text: 'Next' }),
      });
      tx.connect('edge', { elementId: 'source', portId: 'right' }, { elementId: 'target', portId: 'left' });
    });

    const beforeProps = engine.document.elements.source.props;
    const swapped = changeShapeKindProps(beforeProps as Record<string, never>, 'diamond');

    engine.transaction('Change shape to diamond', (tx) => {
      tx.setProps('source', swapped);
    });

    const after = engine.scene.elements.source;
    expect(after.status).toBe('ready');
    expect(after.bounds).toEqual([0, 0, 240, 150]);
    expect(engine.document.elements.source.props).toMatchObject({
      kind: 'diamond',
      width: 240,
      height: 150,
      text: 'Auth Gate',
      fill: '#007AFF',
      textColor: '#FFFFFF',
      strokeStyle: 'dashed',
      strokeColor: '#1E293B',
      strokeWidth: 3,
      cornerRadius: 20,
      shadow: true,
      opacity: 0.9,
      fontFamily: 'Georgia',
      fontWeight: 700,
      italic: true,
      align: 'right',
      vAlign: 'bottom',
      spans: [{ start: 0, end: 4, style: { decoration: 'underline' } }],
    });
    expect(engine.scene.elements.edge.status).toBe('ready');
    expect(engine.scene.elements.edge.connection?.anchors?.[0].position).toEqual([260, 95]);
  });

  test('getSharedSelectionStyle and applyBatchStylePatch handle mixed selections and lassoed pen strokes', () => {
    const engine = createBoardsEngine('batch-style');
    engine.transaction('Create mixed items and pen strokes', (tx) => {
      tx.create({
        id: 'st1',
        type: BOARD_ELEMENT_TYPES.sticky,
        props: createStickyProps({ text: 'One', fontSize: 18, fill: '#FCE272', textColor: '#3B2800' }),
      });
      tx.create({
        id: 'sh1',
        type: BOARD_ELEMENT_TYPES.shape,
        props: createShapeProps('rect', {
          text: 'Two',
          fontSize: 18,
          fill: '#FCE272',
          gradientFill: {
            kind: 'linear',
            from: [0, 0],
            to: [180, 120],
            stops: [
              { offset: 0, color: '#007AFF' },
              { offset: 1, color: '#5856D6' },
            ],
          },
        }),
      });
      tx.create({
        id: 'tb1',
        type: BOARD_ELEMENT_TYPES.textbox,
        props: createTextBoxProps({ text: 'Three', fontSize: 18 }),
      });
      tx.create({
        id: 'pen1',
        type: 'pen',
        props: { points: [[0, 0], [40, 20], [80, 10]], stroke: { color: '#0F172A', width: 3 } },
      });
      tx.create({
        id: 'pen2',
        type: 'pen',
        props: { points: [[10, 40], [50, 60]], stroke: { color: '#0F172A', width: 4 } },
      });
    });

    const mixedSummary = getSharedSelectionStyle([
      engine.document.elements.st1,
      engine.document.elements.sh1,
      engine.document.elements.tb1,
    ]);
    expect(mixedSummary).toMatchObject({
      count: 3,
      hasFill: true,
      hasText: true,
      hasStroke: true,
      hasShadow: true,
      allPen: false,
      commonFontSize: 18,
    });
    expect(mixedSummary.commonFill).toBeUndefined();

    engine.transaction('Batch style mixed', (tx) => {
      for (const id of ['st1', 'sh1', 'tb1']) {
        const next = applyBatchStylePatch(engine.document.elements[id], {
          fill: '#93D5FF',
          fontSizeDelta: 4,
          fontWeight: 700,
          align: 'center',
          italic: true,
        });
        if (next) tx.setProps(id, next);
      }
    });

    expect(engine.document.elements.st1.props).toMatchObject({
      fill: '#93D5FF',
      textColor: '#0C2D48',
      fontSize: 22,
      fontWeight: 700,
      align: 'center',
      italic: true,
    });
    expect(engine.document.elements.sh1.props).toMatchObject({
      fill: '#93D5FF',
      fontSize: 22,
      fontWeight: 700,
      align: 'center',
      italic: true,
    });
    expect((engine.document.elements.sh1.props as Record<string, unknown>).gradientFill).toBeUndefined();
    expect(engine.document.elements.tb1.props).toMatchObject({
      backgroundColor: '#93D5FF',
      fontSize: 22,
      fontWeight: 700,
      align: 'center',
      italic: true,
    });

    const penSummary = getSharedSelectionStyle([engine.document.elements.pen1, engine.document.elements.pen2]);
    expect(penSummary).toMatchObject({
      count: 2,
      allPen: true,
      hasFill: false,
      hasText: false,
      hasStroke: true,
      commonStrokeColor: '#0F172A',
    });

    engine.transaction('Recolor lassoed pen strokes', (tx) => {
      for (const id of ['pen1', 'pen2']) {
        const next = applyBatchStylePatch(engine.document.elements[id], { fill: '#FF3B30', strokeWidth: 5 });
        if (next) tx.setProps(id, next);
      }
    });

    expect(engine.scene.elements.pen1.status).toBe('ready');
    expect(engine.document.elements.pen1.props).toMatchObject({ stroke: { color: '#FF3B30', width: 5 } });
    expect(engine.document.elements.pen2.props).toMatchObject({ stroke: { color: '#FF3B30', width: 5 } });
  });

  test('photo rect helpers support cornerRadius, shadow, opacity, replace, legacy upgrade, and native crop', () => {
    const engine = createBoardsEngine('photo-style-test');
    engine.transaction('Create styled photo and legacy image', (tx) => {
      tx.putAsset({ id: 'photo-a', contentId: 'sha-a', uri: 'file:///a.png', version: 1 });
      tx.putAsset({ id: 'photo-b', contentId: 'sha-b', uri: 'file:///b.png', version: 1 });
      tx.create({
        id: 'styled-photo',
        type: 'rect',
        props: createPhotoRectProps('photo-a', {
          width: 300,
          height: 200,
          cornerRadius: 16,
          shadow: true,
          opacity: 0.92,
        }),
      });
      tx.create({
        id: 'legacy-img',
        type: 'image',
        props: { width: 260, height: 180, assetId: 'photo-a', fit: 'cover' },
      });
    });

    expect(isPhotoElement(engine.document.elements['styled-photo'])).toBe(true);
    expect(isPhotoElement(engine.document.elements['legacy-img'])).toBe(true);
    expect(engine.scene.elements['styled-photo'].status).toBe('ready');
    expect(getPhotoStyle(engine.document.elements['styled-photo'])).toMatchObject({
      assetId: 'photo-a',
      width: 300,
      height: 200,
      cornerRadius: 16,
      shadow: true,
      opacity: 0.92,
    });

    const editable = getEditableCanvasImageCrop(engine, 'styled-photo');
    expect(editable).not.toBeNull();
    expect(editable?.kind).toBe('fill');
    const cropCommit = commitCanvasImageCrop(engine, {
      id: 'styled-photo',
      elementGeneration: engine.scene.elements['styled-photo'].elementGeneration,
      base: engine.scene.stamp,
      gesture: { grip: [1, 1], start: [editable!.rect[0] + editable!.rect[2], editable!.rect[1] + editable!.rect[3]] },
      world: [editable!.rect[0] + editable!.rect[2] * 0.75, editable!.rect[1] + editable!.rect[3] * 0.8],
    });
    expect(cropCommit?.changed).toEqual(['styled-photo']);
    expect(getPhotoStyle(engine.document.elements['styled-photo'])?.crop).toBeDefined();

    const replaced = applyPhotoStylePatch(engine.document.elements['styled-photo'], {
      assetId: 'photo-b',
      crop: null,
      shadow: false,
      cornerRadius: 24,
    });
    expect(replaced?.type).toBe('rect');
    expect(replaced?.convertedToRect).toBe(false);
    engine.transaction('Replace styled photo', (tx) => {
      tx.setProps('styled-photo', replaced!.props);
    });
    expect(getPhotoStyle(engine.document.elements['styled-photo'])).toMatchObject({
      assetId: 'photo-b',
      cornerRadius: 24,
      shadow: false,
    });
    expect(getPhotoStyle(engine.document.elements['styled-photo'])?.crop).toBeUndefined();

    const opacityOnly = applyPhotoStylePatch(engine.document.elements['legacy-img'], { opacity: 0.75 });
    expect(opacityOnly).toMatchObject({ type: 'image', convertedToRect: false });

    const upgraded = applyPhotoStylePatch(engine.document.elements['legacy-img'], { cornerRadius: 12, shadow: true });
    expect(upgraded).toMatchObject({ type: 'rect', convertedToRect: true });
  });
});
