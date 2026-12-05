import { CanvasEngine, type ShapeDraw } from '@canvexa/core';
import { describe, expect, test } from 'vitest';

import {
  BOARD_ELEMENT_TYPES,
  DEFAULT_PHOTO_CORNER_RADIUS,
  DEFAULT_PHOTO_SHADOW,
  applyPhotoStylePatch,
  boardsPlugin,
  classifyClipboardPayload,
  createFileCardProps,
  createLinkCardProps,
  createPhotoRectProps,
  getPhotoStyle,
  resetPhotoOriginalSizeProps,
} from '../src/elements/index';

function createBoardsEngine(id: string): CanvasEngine {
  return new CanvasEngine({ id, plugins: [boardsPlugin] });
}

describe('Wave 1 — Rich Link Card & File/PDF Card upgrades', () => {
  test('link-card renders cover artwork, muted footer strip, roundedCorners/shadow toggles, and altText semantics', () => {
    const engine = createBoardsEngine('wave1-link');
    engine.transaction('Create link cards', (tx) => {
      tx.putAsset({ id: 'og-cover', contentId: 'sha-og', uri: 'file:///cache/og.png', version: 1 });
      tx.create({
        id: 'cover-link',
        type: BOARD_ELEMENT_TYPES.linkCard,
        props: createLinkCardProps('https://canvexa.dev/roadmap', {
          title: 'Canvexa 2026 Roadmap',
          imageAssetId: 'og-cover',
          altText: 'Roadmap preview card',
        }),
      });
      tx.create({
        id: 'flat-sharp-link',
        type: BOARD_ELEMENT_TYPES.linkCard,
        props: createLinkCardProps('https://example.org/docs', {
          title: 'Docs',
          description: 'API reference',
          roundedCorners: false,
          shadow: false,
        }),
      });
    });

    const cover = engine.scene.elements['cover-link'];
    expect(cover.status).toBe('ready');
    expect(cover.semantics?.label).toBe('Roadmap preview card');
    expect(cover.draw.some((d) => d.kind === 'image' && d.assetId === 'og-cover')).toBe(true);
    expect(cover.draw.some((d) => d.kind === 'shape' && d.fill === '#F8FAFC')).toBe(true);
    expect(cover.draw.some((d) => d.kind === 'line' && d.color === '#E2E8F0')).toBe(true);
    expect(cover.draw.some((d) => d.kind === 'text' && d.text === 'Canvexa 2026 Roadmap')).toBe(true);
    expect(cover.draw.some((d) => d.kind === 'text' && d.text === 'canvexa.dev')).toBe(true);

    const flat = engine.scene.elements['flat-sharp-link'];
    expect(flat.status).toBe('ready');
    expect(flat.semantics?.label).toContain('API reference');
    // No shadow draws when shadow=false -> first draw is the white card itself with sharp 4-vertex contour.
    const firstCard = flat.draw[0] as ShapeDraw;
    expect(firstCard.kind).toBe('shape');
    expect(firstCard.fill).toBe('#FFFFFF');
    expect(firstCard.contours[0].segments).toHaveLength(3);
  });

  test('file-card renders PDF page-1 preview, 1/N multi-page pill, muted footer, roundedCorners/shadow toggles, and description', () => {
    const engine = createBoardsEngine('wave1-file');
    engine.transaction('Create PDF & file cards', (tx) => {
      tx.putAsset({ id: 'pdf-p1', contentId: 'sha-p1', uri: 'file:///cache/p1.png', version: 1 });
      tx.create({
        id: 'pdf-multi',
        type: BOARD_ELEMENT_TYPES.fileCard,
        props: createFileCardProps('Design-Spec.pdf', 'file:///spec.pdf', {
          fileSizeBytes: 1_048_576,
          pageCount: 12,
          previewAssetId: 'pdf-p1',
          description: 'Q4 visual architecture specification',
        }),
      });
      tx.create({
        id: 'pdf-single',
        type: BOARD_ELEMENT_TYPES.fileCard,
        props: createFileCardProps('OnePager.pdf', 'file:///one.pdf', {
          pageCount: 1,
          previewAssetId: 'pdf-p1',
          roundedCorners: false,
          shadow: false,
        }),
      });
    });

    const multi = engine.scene.elements['pdf-multi'];
    expect(multi.status).toBe('ready');
    expect(multi.semantics?.label).toContain('Q4 visual architecture specification');
    expect(multi.draw.some((d) => d.kind === 'image' && d.assetId === 'pdf-p1')).toBe(true);
    expect(multi.draw.some((d) => d.kind === 'text' && d.text === '1 / 12')).toBe(true);
    expect(multi.draw.some((d) => d.kind === 'shape' && d.fill === '#F8FAFC')).toBe(true);
    expect(multi.draw.some((d) => d.kind === 'text' && d.text === 'PDF · 1 MB · 12 pages')).toBe(true);

    const single = engine.scene.elements['pdf-single'];
    expect(single.status).toBe('ready');
    expect(single.draw.some((d) => d.kind === 'text' && d.text === '1 / 1')).toBe(false);
    const cardShape = single.draw[0] as ShapeDraw;
    expect(cardShape.fill).toBe('#FFFFFF');
    expect(cardShape.contours[0].segments).toHaveLength(3);
  });
});

describe('Wave 1 — Photo Freeform defaults, Original Size, and Alt Description', () => {
  test('defaults to rounded corners (12) + shadow (true) and restores natural dimensions cleanly', () => {
    const engine = createBoardsEngine('wave1-photo');
    engine.transaction('Create photos', (tx) => {
      tx.putAsset({ id: 'img-hi', contentId: 'sha-hi', uri: 'file:///hi.png', version: 1 });
      tx.putAsset({ id: 'img-sm', contentId: 'sha-sm', uri: 'file:///sm.png', version: 1 });
      tx.create({
        id: 'photo-hi',
        type: 'rect',
        props: createPhotoRectProps('img-hi', {
          width: 320,
          height: 240,
          naturalWidth: 2400,
          naturalHeight: 1600,
          description: 'Whiteboard brainstorm snapshot',
        }),
      });
      tx.create({
        id: 'photo-sm',
        type: 'rect',
        props: createPhotoRectProps('img-sm', {
          width: 200,
          height: 200,
          naturalWidth: 640,
          naturalHeight: 480,
          shadow: false,
          cornerRadius: 0,
        }),
      });
    });

    const hiStyle = getPhotoStyle(engine.document.elements['photo-hi']);
    expect(hiStyle).toMatchObject({
      assetId: 'img-hi',
      cornerRadius: DEFAULT_PHOTO_CORNER_RADIUS,
      shadow: DEFAULT_PHOTO_SHADOW,
      naturalWidth: 2400,
      naturalHeight: 1600,
      description: 'Whiteboard brainstorm snapshot',
    });

    // High-res photo scales proportionally to maxSide=960 -> 960 x 640, preserving style & description.
    const resetHi = resetPhotoOriginalSizeProps(engine.document.elements['photo-hi'], 960);
    expect(resetHi?.type).toBe('rect');
    engine.transaction('Reset hi-res original size', (tx) => {
      tx.setProps('photo-hi', resetHi!.props);
    });
    expect(getPhotoStyle(engine.document.elements['photo-hi'])).toMatchObject({
      width: 960,
      height: 640,
      naturalWidth: 2400,
      naturalHeight: 1600,
      cornerRadius: 12,
      shadow: true,
      description: 'Whiteboard brainstorm snapshot',
    });

    // Smaller photo restores exact natural 640 x 480 without upscaling.
    const resetSm = resetPhotoOriginalSizeProps(engine.document.elements['photo-sm'], 960);
    engine.transaction('Reset small original size', (tx) => {
      tx.setProps('photo-sm', resetSm!.props);
    });
    expect(getPhotoStyle(engine.document.elements['photo-sm'])).toMatchObject({
      width: 640,
      height: 480,
      cornerRadius: 0,
      shadow: false,
    });

    // Description updates & clears via applyPhotoStylePatch.
    const clearedDesc = applyPhotoStylePatch(engine.document.elements['photo-hi'], { description: '' });
    engine.transaction('Clear description', (tx) => {
      tx.setProps('photo-hi', clearedDesc!.props);
    });
    expect(getPhotoStyle(engine.document.elements['photo-hi'])?.description).toBeUndefined();
  });
});

describe('Wave 1 — Smart Clipboard Payload Classifier', () => {
  test('classifies canvexa-package, .tboard, raw CanvasFragment, bitmap image, strict URLs, plain text, and empty', () => {
    const corePackage = JSON.stringify({
      format: 'canvexa-package',
      version: 1,
      kind: 'selection',
      roots: ['n1'],
      document: { id: 'b1', schemaVersion: 1, documentRevision: 1, elements: {}, assets: {} },
      blobs: {},
    });
    expect(classifyClipboardPayload({ text: corePackage, hasImage: true })).toEqual({
      kind: 'canvexa-fragment',
      text: corePackage,
    });

    const tboard = JSON.stringify({
      format: 'canvexa-tboard',
      version: 1,
      packagePayload: corePackage,
    });
    expect(classifyClipboardPayload({ text: tboard })).toEqual({
      kind: 'canvexa-fragment',
      text: tboard,
    });

    const rawFragment = JSON.stringify({
      kind: 'selection',
      roots: ['a'],
      document: { elements: {} },
    });
    expect(classifyClipboardPayload({ text: rawFragment })).toEqual({
      kind: 'canvexa-fragment',
      text: rawFragment,
    });

    // Bitmap image takes precedence over normal text / empty text.
    expect(classifyClipboardPayload({ hasImage: true, text: '' })).toEqual({ kind: 'image' });
    expect(classifyClipboardPayload({ hasImage: true, text: 'https://canvexa.dev' })).toEqual({ kind: 'image' });

    // Strict http/https URLs.
    expect(classifyClipboardPayload({ text: '  https://canvexa.dev/docs?tab=sdk#top  ' })).toEqual({
      kind: 'url',
      url: 'https://canvexa.dev/docs?tab=sdk#top',
      text: 'https://canvexa.dev/docs?tab=sdk#top',
    });
    expect(classifyClipboardPayload({ text: 'http://localhost:8081/board' })).toEqual({
      kind: 'url',
      url: 'http://localhost:8081/board',
      text: 'http://localhost:8081/board',
    });

    // Non-HTTP schemes, arbitrary JSON, and multi-word text fall back to plain-text.
    expect(classifyClipboardPayload({ text: 'javascript:alert(1)' })).toEqual({
      kind: 'plain-text',
      text: 'javascript:alert(1)',
    });
    expect(classifyClipboardPayload({ text: '{"hello":"world"}' })).toEqual({
      kind: 'plain-text',
      text: '{"hello":"world"}',
    });
    expect(classifyClipboardPayload({ text: 'Check https://canvexa.dev tomorrow' })).toEqual({
      kind: 'plain-text',
      text: 'Check https://canvexa.dev tomorrow',
    });

    // Empty / whitespace-only.
    expect(classifyClipboardPayload({ text: '   \n\t  ', hasImage: false })).toEqual({ kind: 'empty' });
    expect(classifyClipboardPayload({})).toEqual({ kind: 'empty' });
  });
});
