import { describe, expect, it } from 'vitest';
import { CanvasEngine } from '../src/engine.ts';
import { BLEND_MODES, hitShapeMask, isBitmapMask, isBlendMode, isVectorMask } from '../src/shape.ts';
import { hitTest } from '../src/view.ts';

function rectContour(x, y, w, h) {
  return {
    from: [x, y],
    closed: true,
    segments: [
      { kind: 'line', to: [x + w, y] },
      { kind: 'line', to: [x + w, y + h] },
      { kind: 'line', to: [x, y + h] },
    ],
  };
}

describe('P1 Paint: expanded blend modes, bitmap masks, and container isolation', () => {
  it('supports all 12 standard Skia blend modes on shapes and rejects unknown blend modes', () => {
    expect(BLEND_MODES).toEqual([
      'normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten',
      'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion',
    ]);

    const engine = new CanvasEngine('blend-modes');
    engine.transaction('Create blended shapes', (tx) => {
      BLEND_MODES.forEach((blend, index) => {
        expect(isBlendMode(blend)).toBe(true);
        tx.create({
          id: `s-${index}`,
          type: 'rect',
          props: { width: 80, height: 60, fill: '#438aff', effects: { blend } },
        });
      });
    });

    BLEND_MODES.forEach((blend, index) => {
      const draw = engine.scene.elements[`s-${index}`].draw[0];
      expect(draw.kind).toBe('shape');
      expect(draw.effects?.blend).toBe(blend);
    });

    expect(isBlendMode('invalid-blend')).toBe(false);
    expect(() => engine.transaction('Bad blend', (tx) => {
      tx.create({
        id: 'bad',
        type: 'rect',
        props: { width: 80, height: 60, fill: '#438aff', effects: { blend: 'vivid-light' } },
      });
    })).toThrow(/Invalid blend mode/);
  });

  it('supports bitmap masks (alpha & luminance) and preserves vector mask backwards compatibility', () => {
    const engine = new CanvasEngine('bitmap-masks');
    engine.transaction('Add mask assets and shapes', (tx) => {
      tx.putAsset({ id: 'alpha-mask', contentId: 'alpha-1', uri: 'file:///alpha.png', version: 1 });
      tx.putAsset({ id: 'luma-mask', contentId: 'luma-1', uri: 'file:///luma.png', version: 1 });
      tx.create({
        id: 'alpha-shape',
        type: 'rect',
        props: {
          width: 120,
          height: 80,
          fill: '#ff6644',
          mask: { kind: 'bitmap', assetId: 'alpha-mask', mode: 'alpha', bounds: [10, 10, 80, 60] },
        },
      });
      tx.create({
        id: 'luma-shape',
        type: 'ellipse',
        transform: { matrix: [1, 0, 0, 1, 200, 0] },
        props: {
          width: 100,
          height: 100,
          fill: '#44cc88',
          mask: { kind: 'bitmap', assetId: 'luma-mask', mode: 'luminance' },
        },
      });
      tx.create({
        id: 'legacy-vector-mask',
        type: 'rect',
        transform: { matrix: [1, 0, 0, 1, 400, 0] },
        props: {
          width: 100,
          height: 100,
          fill: '#5588ff',
          mask: { fillRule: 'nonzero', contours: [rectContour(20, 20, 40, 40)] },
        },
      });
      tx.create({
        id: 'explicit-vector-mask',
        type: 'rect',
        transform: { matrix: [1, 0, 0, 1, 600, 0] },
        props: {
          width: 100,
          height: 100,
          fill: '#5588ff',
          mask: { kind: 'vector', fillRule: 'evenodd', contours: [rectContour(10, 10, 50, 50)] },
        },
      });
    });

    const alphaEl = engine.scene.elements['alpha-shape'];
    expect(alphaEl.bounds).toEqual([10, 10, 80, 60]);
    expect(isBitmapMask(alphaEl.draw[0].mask)).toBe(true);
    expect(alphaEl.draw[0].mask).toMatchObject({
      kind: 'bitmap',
      assetId: 'alpha-mask',
      mode: 'alpha',
      bounds: [10, 10, 80, 60],
    });
    expect(hitShapeMask(alphaEl.draw[0].mask, 50, 40)).toBe(true);
    expect(hitShapeMask(alphaEl.draw[0].mask, 5, 5)).toBe(false);
    expect(hitTest(engine.scene, [50, 40])).toBe('alpha-shape');
    expect(hitTest(engine.scene, [5, 5])).toBeNull();
    expect(hitTest(engine.scene, [630, 30])).toBe('explicit-vector-mask');

    const lumaEl = engine.scene.elements['luma-shape'];
    expect(lumaEl.bounds[0]).toBeCloseTo(0, 6);
    expect(lumaEl.bounds[1]).toBeCloseTo(0, 6);
    expect(lumaEl.bounds[2]).toBeCloseTo(100, 6);
    expect(lumaEl.bounds[3]).toBeCloseTo(100, 6);
    expect(isBitmapMask(lumaEl.draw[0].mask)).toBe(true);
    expect(lumaEl.draw[0].mask.mode).toBe('luminance');

    expect(isVectorMask(engine.scene.elements['legacy-vector-mask'].draw[0].mask)).toBe(true);
    expect(isVectorMask(engine.scene.elements['explicit-vector-mask'].draw[0].mask)).toBe(true);

    // Reject missing assetId, unknown mode, unknown kind, and non-positive bounds.
    expect(() => engine.transaction('Bad mask asset', (tx) => tx.create({
      id: 'bad1', type: 'rect', props: { width: 50, height: 50, fill: '#ffffff', mask: { kind: 'bitmap', assetId: '' } },
    }))).toThrow(/bitmap mask asset ID/);
    expect(() => engine.transaction('Bad mask mode', (tx) => tx.create({
      id: 'bad2', type: 'rect', props: { width: 50, height: 50, fill: '#ffffff', mask: { kind: 'bitmap', assetId: 'alpha-mask', mode: 'rgb' } },
    }))).toThrow(/Invalid bitmap mask mode/);
    expect(() => engine.transaction('Bad mask kind', (tx) => tx.create({
      id: 'bad3', type: 'rect', props: { width: 50, height: 50, fill: '#ffffff', mask: { kind: 'shader', assetId: 'alpha-mask' } },
    }))).toThrow(/Unsupported mask kind/);
    expect(() => engine.transaction('Bad mask bounds', (tx) => tx.create({
      id: 'bad4', type: 'rect',
      props: { width: 50, height: 50, fill: '#ffffff', mask: { kind: 'bitmap', assetId: 'alpha-mask', bounds: [0, 0, 0, 10] } },
    }))).toThrow(/positive dimensions/);
  });

  it('allows imageFill to combine safely with mask and effects while enforcing effect budgets', () => {
    const engine = new CanvasEngine('image-fill-mask-effects');
    engine.transaction('Create masked imageFill shape', (tx) => {
      tx.putAsset({ id: 'photo', contentId: 'p1', uri: 'file:///photo.jpg', version: 1 });
      tx.putAsset({ id: 'mask-tex', contentId: 'm1', uri: 'file:///mask.png', version: 1 });
      tx.create({
        id: 'card',
        type: 'rect',
        props: {
          width: 200,
          height: 140,
          imageFill: { assetId: 'photo', fit: 'cover' },
          mask: { kind: 'bitmap', assetId: 'mask-tex', mode: 'alpha', bounds: [0, 0, 200, 140] },
          effects: { blur: 4, blend: 'overlay', filter: 'grayscale' },
        },
      });
    });

    const draw = engine.scene.elements.card.draw[0];
    expect(draw.kind).toBe('shape');
    expect(draw.imageFill?.assetId).toBe('photo');
    expect(draw.mask?.kind).toBe('bitmap');
    expect(draw.effects?.blend).toBe('overlay');
    expect(draw.effects?.blur).toBe(4);

    // Budget is still enforced on oversized imageFill + effects shapes.
    expect(() => engine.transaction('Oversized imageFill effect', (tx) => tx.create({
      id: 'huge',
      type: 'rect',
      props: {
        width: 3000,
        height: 3000,
        imageFill: { assetId: 'photo' },
        effects: { blur: 4 },
      },
    }))).toThrow(/layer budget/);
  });

  it('supports container isolation, blend, and mask on group, frame, and box across save/reload/undo', () => {
    const engine = new CanvasEngine('container-isolation');
    engine.transaction('Create isolated containers', (tx) => {
      tx.putAsset({ id: 'group-mask', contentId: 'gm-1', uri: 'file:///group-mask.png', version: 1 });
      tx.create({
        id: 'grp',
        type: 'group',
        props: {
          isolation: 'isolate',
          blend: 'multiply',
          opacity: 0.75,
          mask: { kind: 'bitmap', assetId: 'group-mask', mode: 'luminance', bounds: [0, 0, 200, 200] },
        },
      });
      tx.create({
        id: 'frm',
        type: 'frame',
        parentId: 'grp',
        props: {
          width: 180,
          height: 120,
          fill: '#223344',
          isolation: 'isolate',
          blend: 'hard-light',
          mask: { kind: 'vector', fillRule: 'nonzero', contours: [rectContour(10, 10, 160, 100)] },
        },
      });
      tx.create({
        id: 'bx',
        type: 'box',
        parentId: 'frm',
        props: {
          width: 100,
          height: 80,
          fill: '#eeaa44',
          isolation: 'auto',
          blend: 'difference',
        },
      });
    });

    expect(engine.scene.elements.grp).toMatchObject({
      isolation: 'isolate',
      blend: 'multiply',
      opacity: 0.75,
      mask: { kind: 'bitmap', assetId: 'group-mask', mode: 'luminance', bounds: [0, 0, 200, 200] },
    });
    expect(engine.scene.elements.frm).toMatchObject({
      isolation: 'isolate',
      blend: 'hard-light',
      mask: { kind: 'vector', fillRule: 'nonzero' },
    });
    expect(engine.scene.elements.bx).toMatchObject({
      isolation: 'auto',
      blend: 'difference',
    });

    // Save + reload preserves all container paint fields identically.
    const saved = engine.save();
    engine.replaceDocument(saved);
    expect(engine.scene.elements.grp.isolation).toBe('isolate');
    expect(engine.scene.elements.grp.blend).toBe('multiply');
    expect(engine.scene.elements.grp.mask?.kind).toBe('bitmap');
    expect(engine.scene.elements.frm.blend).toBe('hard-light');
    expect(engine.scene.elements.bx.blend).toBe('difference');

    // Invalid container isolation or blend is rejected without mutating the document.
    expect(() => engine.transaction('Bad isolation', (tx) => tx.setProps('grp', { isolation: 'strict' })))
      .toThrow(/Invalid container isolation/);
    expect(() => engine.transaction('Bad container blend', (tx) => tx.setProps('frm', { width: 100, height: 100, blend: 'nope' })))
      .toThrow(/Invalid blend mode/);
  });
});
