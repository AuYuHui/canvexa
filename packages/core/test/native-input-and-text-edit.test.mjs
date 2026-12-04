import { expect, test } from 'vitest';
import {
  CanvasEngine, CanvasError, DEFERRED_COMPOSITION, defineElement, guardCompositionTransition, isJsonObject,
  matchesNativeInput, validateInPlaceNativeEligibility, validateTextEditDraft,
} from '../dist/index.js';

const error = (code) => expect.objectContaining({ constructor: CanvasError, code });

test('native-input supports screen + in-place modes, componentKind, InputPolicy, and rejects unsupported transforms/clips', () => {
  const engine = new CanvasEngine('native-input');

  // Legacy screen manifest remains 100% backwards-compatible
  const screenAdapter = engine.registerNativeInputAdapter({
    adapterKey: 'sdk.screen.v1',
    adapterVersion: 1,
    componentKey: 'sdk.screen.editor',
    regionKey: 'body',
    componentKind: 'rn-core',
    regionModel: 'native-child-rect',
    gestureBindingKey: 'screen-modal',
    supportedTransforms: ['screen'],
    supportedClips: ['none'],
    supportsOriginalTouchStream: true,
    supportEvidenceId: 'EV-SCREEN-01',
  });
  expect(screenAdapter.componentKind).toBe('rn-core');

  // New in-place manifest with rngh-wrapped + InputPolicy
  const inPlaceAdapter = engine.registerNativeInputAdapter({
    adapterKey: 'sdk.inplace.v1',
    adapterVersion: 1,
    componentKey: 'sdk.inplace.text',
    regionKey: 'label',
    mode: 'in-place',
    componentKind: 'rngh-wrapped',
    regionModel: 'native-child-rect',
    gestureBindingKey: 'in-place-static-camera',
    supportedTransforms: ['translate', 'uniform-scale'],
    supportedClips: ['none', 'axis-aligned-rect'],
    supportedPolicies: ['native', 'disabled'],
    supportsOriginalTouchStream: true,
    supportEvidenceId: 'EV-INPLACE-01',
  });

  const inPlaceDef = defineElement({
    type: 'app.inplace-note',
    version: 1,
    defaults: { width: 160, height: 48, label: 'Note' },
    schema: (v) => isJsonObject(v) && typeof v.width === 'number' && typeof v.height === 'number' && typeof v.label === 'string',
    textProperty: 'label',
    render: {
      mode: 'hybrid',
      skia: {
        prepare: (props) => ({
          bounds: [0, 0, props.width, props.height],
          draw: [{ kind: 'rect', rect: [0, 0, props.width, props.height], fill: '#ffffff' }],
        }),
      },
      native: {
        componentKey: 'sdk.inplace.text',
        inputAdapterKey: 'sdk.inplace.v1',
        regionKey: 'label',
        mode: 'in-place',
        policy: 'native',
      },
      policy: { nativeMount: 'editing' },
    },
  });
  engine.register(inPlaceDef);
  const note = engine.add('app.inplace-note', { id: 'n1', x: 40, y: 50 });
  expect(note.scene.nativeMount).toBe('editing');
  expect(matchesNativeInput(note.scene.nativeInput, inPlaceAdapter)).toBe(true);

  // Manifest strictly rejects unsupported in-place transforms and clips
  expect(() => engine.registerNativeInputAdapter({
    adapterKey: 'bad.rot', adapterVersion: 1, componentKey: 'bad.rot.c', regionKey: 'r',
    mode: 'in-place', componentKind: 'rn-core', regionModel: 'native-child-rect',
    gestureBindingKey: 'in-place-static-camera', supportedTransforms: ['translate', 'rotate'],
    supportedClips: ['none'], supportsOriginalTouchStream: true, supportEvidenceId: 'EV',
  })).toThrow(error('UNSUPPORTED_NATIVE_TRANSFORM'));

  expect(() => engine.registerNativeInputAdapter({
    adapterKey: 'bad.clip', adapterVersion: 1, componentKey: 'bad.clip.c', regionKey: 'r',
    mode: 'in-place', componentKind: 'custom-native', regionModel: 'native-child-rect',
    gestureBindingKey: 'in-place-static-camera', supportedTransforms: ['translate'],
    supportedClips: ['rounded-rect'], supportsOriginalTouchStream: true, supportEvidenceId: 'EV',
  })).toThrow(error('UNSUPPORTED_NATIVE_CLIP'));

  expect(() => engine.registerNativeInputAdapter({
    adapterKey: 'bad.panel', adapterVersion: 1, componentKey: 'bad.panel.c', regionKey: 'r',
    mode: 'in-place', inputKind: 'panel', componentKind: 'rn-core', regionModel: 'native-child-rect',
    gestureBindingKey: 'in-place-static-camera', supportedTransforms: ['translate'],
    supportedClips: ['none'], supportsOriginalTouchStream: true, supportEvidenceId: 'EV',
  })).toThrow(error('UNSUPPORTED_NATIVE_MODE'));

  // Runtime eligibility rejects rotation, skew, mirror, non-uniform scale, rounded/path clips, translucency
  const desc = note.scene.nativeInput;
  expect(validateInPlaceNativeEligibility(desc, inPlaceAdapter, { worldMatrix: [2, 0, 0, 2, 40, 50], clipChainCount: 1 }))
    .toStrictEqual({ eligible: true });
  expect(validateInPlaceNativeEligibility(desc, inPlaceAdapter, { worldMatrix: [0, 1, -1, 0, 0, 0] }))
    .toMatchObject({ eligible: false, reason: 'ROTATION_UNSUPPORTED', fallbackMode: 'screen' });
  expect(validateInPlaceNativeEligibility(desc, inPlaceAdapter, { worldMatrix: [-1, 0, 0, -1, 0, 0] }))
    .toMatchObject({ eligible: false, reason: 'ROTATION_UNSUPPORTED', fallbackMode: 'screen' });
  expect(validateInPlaceNativeEligibility(desc, inPlaceAdapter, { worldMatrix: [1, 0, 0.5, 1, 0, 0] }))
    .toMatchObject({ eligible: false, reason: 'SKEW_UNSUPPORTED', fallbackMode: 'screen' });
  expect(validateInPlaceNativeEligibility(desc, inPlaceAdapter, { worldMatrix: [-1, 0, 0, 1, 0, 0] }))
    .toMatchObject({ eligible: false, reason: 'MIRROR_UNSUPPORTED', fallbackMode: 'screen' });
  expect(validateInPlaceNativeEligibility(desc, inPlaceAdapter, { worldMatrix: [2, 0, 0, 1, 0, 0] }))
    .toMatchObject({ eligible: false, reason: 'NON_UNIFORM_SCALE_UNSUPPORTED', fallbackMode: 'screen' });
  expect(validateInPlaceNativeEligibility(desc, inPlaceAdapter, { worldMatrix: [1, 0, 0, 1, 0, 0], hasRoundedClip: true }))
    .toMatchObject({ eligible: false, reason: 'CLIP_SHAPE_UNSUPPORTED', fallbackMode: 'screen' });
  expect(validateInPlaceNativeEligibility(desc, inPlaceAdapter, { worldMatrix: [1, 0, 0, 1, 0, 0], hasClipShape: true }))
    .toMatchObject({ eligible: false, reason: 'CLIP_SHAPE_UNSUPPORTED', fallbackMode: 'screen' });
  expect(validateInPlaceNativeEligibility(desc, inPlaceAdapter, { worldMatrix: [1, 0, 0, 1, 0, 0], effectiveOpacity: 0.7 }))
    .toMatchObject({ eligible: false, reason: 'OPACITY_UNSUPPORTED', fallbackMode: 'screen' });
  expect(validateInPlaceNativeEligibility(desc, inPlaceAdapter, { worldMatrix: [1, 0, 0, 1, 0, 0], effectiveOpacity: Number.NaN }))
    .toMatchObject({ eligible: false, reason: 'OPACITY_UNSUPPORTED', fallbackMode: 'screen' });
});

test('TextEditSession supports committing state, DEFERRED_COMPOSITION guard, and draft checkpoint export/restore', () => {
  const engine = new CanvasEngine('text-hardening');
  engine.add('text', { id: 't1', x: 10, y: 20, label: 'Initial' });

  const session = engine.beginTextEdit('t1');
  const epoch = session.snapshot.routeEpoch;

  // DEFERRED_COMPOSITION while composing is active or unknown
  session.receive({ routeEpoch: epoch, sequence: 1, text: 'Pin', selection: [3, 3], composing: 'active' });
  expect(session.isComposing).toBe(true);
  expect(session.guardTransition()).toStrictEqual({ allowed: false, reason: DEFERRED_COMPOSITION, composing: 'active' });
  expect(session.requestSuspend()).toBe(DEFERRED_COMPOSITION);
  expect(session.snapshot.state).toBe('editing');

  session.receive({ routeEpoch: epoch, sequence: 2, text: 'Piny', selection: [4, 4], composing: 'unknown' });
  expect(guardCompositionTransition(session.snapshot)).toStrictEqual({
    allowed: false, reason: DEFERRED_COMPOSITION, composing: 'unknown',
  });
  expect(session.requestSuspend()).toBe(DEFERRED_COMPOSITION);

  // Checkpoint export + restore in a recovered session
  const checkpoint = session.exportDraft();
  expect(validateTextEditDraft(JSON.parse(JSON.stringify(checkpoint)))).toMatchObject({
    version: 1, elementId: 't1', draft: 'Piny', selection: [4, 4], composing: 'unknown',
  });

  // Finalize composing so requestSuspend succeeds
  session.receive({ routeEpoch: epoch, sequence: 3, text: '拼音', selection: [2, 2], composing: 'inactive' });
  expect(session.guardTransition()).toStrictEqual({ allowed: true });
  expect(session.requestSuspend()).toBe('suspended');

  // Recover in a new edit session via restoreDraft()
  const recovered = engine.beginTextEdit('t1');
  expect(recovered.restoreDraft(checkpoint)).toBe(true);
  expect(recovered.snapshot.draft).toBe('Piny');
  expect(recovered.snapshot.composing).toBe('inactive');

  // Observe 'committing' state during commit transaction
  const observedStates = [];
  const unsubscribe = engine.subscribeDocument(() => {
    observedStates.push(recovered.snapshot.state);
  });
  const commit = recovered.commit();
  unsubscribe();
  expect(commit).toBeTruthy();
  expect(observedStates).toStrictEqual(['committing']);
  expect(recovered.snapshot.state).toBe('committed');
  expect(engine.document.elements.t1.props.label).toBe('Piny');
  expect(recovered.restoreDraft(checkpoint)).toBe(false);

  // Restoring a shorter plain-text checkpoint onto a rich-text session drops stale spans cleanly
  engine.add('text', {
    id: 't-rich', x: 0, y: 0, label: 'Hello world', spans: [{ start: 6, end: 11, style: { fontWeight: 700 } }],
  });
  const richSession = engine.beginTextEdit('t-rich');
  const richCheckpoint = richSession.exportDraft();
  expect(richSession.restoreDraft({ ...richCheckpoint, draft: 'Hi', selection: [2, 2], spans: undefined })).toBe(true);
  expect(richSession.snapshot.spans).toStrictEqual([]);
  expect(richSession.commit()).toBeTruthy();
  expect(engine.document.elements['t-rich'].props.label).toBe('Hi');
  expect(engine.document.elements['t-rich'].props.spans).toStrictEqual([]);
});

test('TextEditSession explicit conflict resolution helpers (keepDraftCopy and reapplyDraft)', () => {
  const engine = new CanvasEngine('text-conflicts');
  engine.add('text', { id: 't1', x: 10, y: 20, label: 'Original' });
  engine.add('text', { id: 't2', x: 10, y: 80, label: 'Second' });

  // Case 1: external update during active composition -> keep draft copy
  const s1 = engine.beginTextEdit('t1');
  s1.receive({ routeEpoch: s1.snapshot.routeEpoch, sequence: 1, text: 'User Draft', selection: [10, 10], composing: 'active' });
  engine.set('t1', { label: 'External Edit' });
  expect(s1.snapshot.state).toBe('conflicted');

  const copy = s1.resolveConflictKeepDraftCopy({ id: 't1-copy', offset: [30, 40] });
  expect(copy.elementId).toBe('t1-copy');
  expect(engine.document.elements.t1.props.label).toBe('External Edit');
  expect(engine.document.elements['t1-copy'].props.label).toBe('User Draft');
  expect(engine.document.elements['t1-copy'].transform.matrix.slice(4)).toStrictEqual([40, 60]);
  expect(s1.snapshot.state).toBe('committed');

  // Case 2: external update -> explicitly reapply draft
  const s2 = engine.beginTextEdit('t2');
  s2.receive({ routeEpoch: s2.snapshot.routeEpoch, sequence: 1, text: 'Reapplied Draft', selection: [15, 15], composing: 'inactive' });
  engine.set('t2', { label: 'Remote Version' });
  expect(s2.snapshot.state).toBe('conflicted');
  const applied = s2.resolveConflictReapplyDraft();
  expect(applied).toBeTruthy();
  expect(engine.document.elements.t2.props.label).toBe('Reapplied Draft');
  expect(s2.snapshot.state).toBe('committed');

  // Undo restores Remote Version cleanly
  engine.undo();
  expect(engine.document.elements.t2.props.label).toBe('Remote Version');
});
