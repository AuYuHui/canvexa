import { expect, test } from 'vitest';
import {
  CanvasEngine,
  CanvasError,
  advanceTransformSlot,
  applyRichTextFormat,
  applyTextSpanFormat,
  clearTextSpanFormat,
  createRichTextFormatCommandDefinition,
  createTransformTimelineSlot,
  formatTextSelectionCommand,
  interruptTransformSlot,
  prepareTransformTimeline,
  resumeTransformTimeline,
  sampleTransformSlot,
} from '../src/index.ts';

const error = (code) => expect.objectContaining({ constructor: CanvasError, code });

test('applyTextSpanFormat and clearTextSpanFormat normalize, split, coalesce, and validate UTF-16 boundaries', () => {
  const text = 'Hello 👋🏽 world';
  // Apply bold + color to "Hello" [0, 5)
  const s1 = applyTextSpanFormat(text, [], [0, 5], { bold: true, color: '#ff0000' });
  expect(s1).toStrictEqual([{ start: 0, end: 5, style: { color: '#ff0000', fontWeight: 700 } }]);

  // Overlap italic + underline across [3, 10) (note emoji 👋🏽 occupies UTF-16 indices 6..10)
  const s2 = applyTextSpanFormat(text, s1, { start: 3, end: 10 }, { italic: true, underline: true });
  expect(s2).toStrictEqual([
    { start: 0, end: 3, style: { color: '#ff0000', fontWeight: 700 } },
    { start: 3, end: 5, style: { color: '#ff0000', fontWeight: 700, fontSlant: 'italic', decoration: 'underline' } },
    { start: 5, end: 10, style: { fontSlant: 'italic', decoration: 'underline' } },
  ]);

  // Removing italic + underline from [3, 5) coalesces [0, 3) and [3, 5) back into [0, 5)
  const s3 = applyTextSpanFormat(text, s2, [3, 5], { italic: null, underline: null });
  expect(s3).toStrictEqual([
    { start: 0, end: 5, style: { color: '#ff0000', fontWeight: 700 } },
    { start: 5, end: 10, style: { fontSlant: 'italic', decoration: 'underline' } },
  ]);

  // Font family & fontSize aliases work cleanly
  const s4 = applyTextSpanFormat(text, s3, [11, 16], { fontFamily: 'Inter', fontSize: 22 });
  expect(s4.at(-1)).toStrictEqual({ start: 11, end: 16, style: { size: 22, fontFamilies: ['Inter'] } });

  // Partial clearTextSpanFormat removes only the requested sub-range
  const s5 = clearTextSpanFormat(text, s4, [2, 12]);
  expect(s5).toStrictEqual([
    { start: 0, end: 2, style: { color: '#ff0000', fontWeight: 700 } },
    { start: 12, end: 16, style: { size: 22, fontFamilies: ['Inter'] } },
  ]);

  // Full clearTextSpanFormat clears all spans
  expect(clearTextSpanFormat(text, s5)).toStrictEqual([]);

  // Empty range is a no-op
  expect(applyTextSpanFormat(text, s1, [2, 2], { bold: true })).toStrictEqual(s1);

  // Mid-surrogate range (inside 👋 at index 7) is rejected
  expect(() => applyTextSpanFormat(text, [], [6, 7], { bold: true })).toThrow(error('INVALID_TEXT_RANGE'));

  // Conflicting aliases are rejected
  expect(() => applyTextSpanFormat(text, [], [0, 5], { bold: true, fontWeight: 600 })).toThrow(error('INVALID_TEXT_SPANS'));
  expect(() => applyTextSpanFormat(text, [], [0, 5], { size: 14, fontSize: 16 })).toThrow(error('INVALID_TEXT_SPANS'));
  expect(() => applyTextSpanFormat(text, [], [0, 5], { italic: true, fontStyle: 'italic' })).toThrow(error('INVALID_TEXT_SPANS'));
  expect(() => applyTextSpanFormat(text, [], [0, 5], { underline: true, decoration: 'underline' })).toThrow(error('INVALID_TEXT_SPANS'));
});

test('applyRichTextFormat and formatTextSelectionCommand commit atomic undoable transactions via Command Dispatcher', () => {
  const engine = new CanvasEngine('rich-format-cmd');
  engine.add('text', {
    id: 'note',
    x: 20,
    y: 30,
    width: 240,
    height: 60,
    label: 'Canvexa Rich Text',
    paragraph: { align: 'left', lineHeight: 24 },
  });

  const c1 = applyRichTextFormat(engine, 'note', [0, 7], { bold: true, color: '#2563eb' });
  expect(c1?.changed).toStrictEqual(['note']);
  expect(engine.scene.elements.note.draw[0].spans).toStrictEqual([
    { start: 0, end: 7, style: { color: '#2563eb', fontWeight: 700 } },
  ]);

  // Identical no-op formatting creates no history entry
  expect(applyRichTextFormat(engine, 'note', [0, 7], { bold: true, color: '#2563eb' })).toBeNull();

  // Clear formatting via formatTextSelectionCommand alias
  const c2 = formatTextSelectionCommand(engine, 'note', [0, 7], null);
  expect(c2?.changed).toStrictEqual(['note']);
  expect(engine.scene.elements.note.draw[0].spans).toBeUndefined();

  // Undo restores bold blue span; redo clears it again
  engine.undo();
  expect(engine.scene.elements.note.draw[0].spans).toStrictEqual([
    { start: 0, end: 7, style: { color: '#2563eb', fontWeight: 700 } },
  ]);
  engine.redo();
  expect(engine.scene.elements.note.draw[0].spans).toBeUndefined();

  // Locked element rejects formatting
  engine.set('note', { locked: true });
  expect(() => applyRichTextFormat(engine, 'note', [0, 7], { italic: true })).toThrow(error('ELEMENT_LOCKED'));
  engine.set('note', { locked: false });

  // Extension command definition dispatches cleanly through engine.dispatchCommand
  engine.registerCommand(createRichTextFormatCommandDefinition());
  const receipt = engine.dispatchCommand({
    originId: 'toolbar',
    sequence: 1,
    base: engine.scene.stamp,
    extensionRevision: engine.extensionRevision,
    key: 'text.format-selection',
    args: { elementId: 'note', start: 8, end: 12, patch: { italic: true, underline: true } },
  });
  expect(receipt.status).toBe('accepted');
  expect(engine.scene.elements.note.draw[0].spans).toStrictEqual([
    { start: 8, end: 12, style: { fontSlant: 'italic', decoration: 'underline' } },
  ]);
});

test('interruptTransformSlot cancels animation with autoResume=false and explicit resume policies behave per §4.5/§8.4', () => {
  const timeline = prepareTransformTimeline({
    kind: 'tween',
    durationMs: 1000,
    to: { translation: [100, 40] },
    easing: 'linear',
  });
  const origin = [1, 0, 0, 1, 10, 20];

  // Start playing and advance to 400ms -> visible position is (50, 36)
  let slot = createTransformTimelineSlot(timeline, 'card-1', origin, 0);
  slot = advanceTransformSlot(slot, 400);
  const visibleAt400 = sampleTransformSlot(slot);
  expect(visibleAt400).toStrictEqual([1, 0, 0, 1, 50, 36]);

  // Gesture interrupts mid-flight -> captures visible matrix, autoResume is strictly false
  const interrupted = interruptTransformSlot(slot, 'card-1', visibleAt400, 'gesture');
  expect(interrupted.status).toBe('interrupted');
  expect(interrupted.autoResume).toBe(false);
  expect(interrupted.interrupted).toStrictEqual({
    atMs: 400,
    capturedMatrix: visibleAt400,
    reason: 'gesture',
  });

  // Subsequent clock ticks NEVER auto-resume or overwrite the gesture capture
  const ticked = advanceTransformSlot(interrupted, 900);
  expect(ticked).toBe(interrupted);
  expect(sampleTransformSlot(interrupted, 900)).toStrictEqual(visibleAt400);

  // Suppose gesture moved the element to (200, 80) on pointer-up
  const afterGesture = [1, 0, 0, 1, 200, 80];

  // Policy 1: 'from-current' replays full relative timeline anchored at afterGesture (200, 80) -> (300, 120)
  const fromCurrent = resumeTransformTimeline(interrupted, 'card-1', 'from-current', { currentMatrix: afterGesture });
  expect(fromCurrent.status).toBe('playing');
  expect(fromCurrent.elapsedMs).toBe(0);
  expect(sampleTransformSlot(fromCurrent, 0)).toStrictEqual(afterGesture);
  expect(sampleTransformSlot(fromCurrent, 500)).toStrictEqual([1, 0, 0, 1, 250, 100]);
  expect(sampleTransformSlot(fromCurrent, 1000)).toStrictEqual([1, 0, 0, 1, 300, 120]);

  // Policy 2: 'restart' restarts from t=0 at original origin (10, 20) -> (110, 60)
  const restarted = resumeTransformTimeline(interrupted, 'card-1', 'restart');
  expect(restarted.status).toBe('playing');
  expect(restarted.elapsedMs).toBe(0);
  expect(sampleTransformSlot(restarted, 0)).toStrictEqual(origin);
  expect(sampleTransformSlot(restarted, 1000)).toStrictEqual([1, 0, 0, 1, 110, 60]);

  // Policy 3: 'continue-remaining' resumes from 400ms anchored continuously at afterGesture (200, 80)
  // with ZERO jump at 400ms and applies remaining 60% delta (+60, +24) -> (260, 104) at 1000ms
  const continued = resumeTransformTimeline(interrupted, 'card-1', 'continue-remaining', { currentMatrix: afterGesture });
  expect(continued.status).toBe('playing');
  expect(continued.elapsedMs).toBe(400);
  expect(sampleTransformSlot(continued, 400)).toStrictEqual(afterGesture);
  expect(sampleTransformSlot(continued, 700)).toStrictEqual([1, 0, 0, 1, 230, 92]);
  expect(sampleTransformSlot(continued, 1000)).toStrictEqual([1, 0, 0, 1, 260, 104]);

  // Direct PreparedTransformTimeline form also works, and invalid policy/elementId throws INVALID_TIMELINE
  const directInterrupted = interruptTransformSlot(timeline, 'card-2', afterGesture, 'external-edit', 500);
  expect(directInterrupted.status).toBe('interrupted');
  expect(resumeTransformTimeline(timeline, 'card-2', 'from-current', { currentMatrix: afterGesture }).originMatrix)
    .toStrictEqual(afterGesture);
  expect(() => resumeTransformTimeline(interrupted, 'wrong-id', 'restart')).toThrow(error('INVALID_TIMELINE'));
  expect(() => resumeTransformTimeline(interrupted, 'card-1', 'auto')).toThrow(error('INVALID_TIMELINE'));
});
