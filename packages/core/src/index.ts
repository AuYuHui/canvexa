export { CanvasEngine } from './engine.js';
export { COST_ENVELOPE_LIMITS, defineElement, type DefineElementInput, type NativeFallbackSpec, type RenderDefinition,
  type RenderDefinitionPolicy, type SkiaRenderSpec } from './define-element.js';
export type { ElementHandle, ElementPatch, ElementPredicate, ElementQuery, GroupOptions } from './handle.js';
export type { CanvasEngineOptions, CanvasIoCodecs, CanvasPlugin, EdgeTypeRegistration, NodeTypeRegistration } from './plugin.js';
export { QUALITY_STATES, isQualityState, type ElementGenerationRef, type PresentationCommitCoverage,
  type PresentationDependency, type QualityState, type ReadyPresentationUnit, type ReadyRenderRoute,
  type VersionedResourceRef } from './presentation.js';
export { EFFECT_PLUGIN_OPTION_LIMIT, type EffectPluginDefinition, type EffectPluginKey, type ElementEffect } from './effect-plugin.js';
export { CANVAS_SHADER_LIMITS, type CanvasShaderInstaller, type CanvasShaderProgram, type PreparedShapeShader, type ShaderEffectDefinition,
  type ShaderInstallReceipt, type ShaderUniform } from './shader-effect.js';
export { LAYOUT_PLUGIN_LIMITS, type LayoutPluginDefinition, type LayoutPluginInput, type LayoutPluginItem,
  type LayoutPluginKey, type LayoutPluginResult } from './layout-plugin.js';
export { getCanvasVideoTarget, getCanvasAudioTarget, type CanvasMediaTarget, type CanvasVideoTarget, type CanvasAudioTarget } from './media.js';
export { prepareCanvasAudioWaveform, MAX_CANVAS_AUDIO_PEAKS, type CanvasAudioPeak } from './audio-waveform.js';
export { CanvasAutosave, type CanvasAutosaveOptions, type CanvasAutosaveStatus } from './autosave.js';
export { CANVAS_JOURNAL_LIMITS, replayCanvasJournal, type CanvasJournalEntry, type CanvasJournalStore,
  type CanvasJournalWrite } from './document-journal.js';
export { CanvasFileJournal, type CanvasJournalFiles } from './file-journal.js';
export { captureCanvasFragment, type CanvasFragment } from './canvas-fragment.js';
export { CANVAS_PACKAGE_LIMITS, encodeCanvasPackage, importCanvasPackage, type CanvasAssetVariant, type CanvasPackageBlob,
  type CanvasPackageImport, type CanvasPackageImportOptions, type CanvasPackageSource, type CanvasPackageStorage, type CanvasResourceLease } from './canvas-package.js';
export type { ActiveCanvasTool, CanvasInputRouteDefinition, CanvasToolDefinition, CanvasToolGesture, CanvasToolTap, ExtensionCommandContext,
  ExtensionCommandDefinition, ExtensionCommandReceipt, ExtensionCommandRequest } from './extensions.js';
export { PREPARED_DEFINITION_ABI, normalizeRuntimeHit, sameRuntimeHit, type RuntimeHitDescriptor, type DefinitionInstallManifest,
  type DefinitionInstallReceipt, type PreparedDefinitionUpdate } from './definition-install.js';
export { AssetPinLedger, CanvasExporter, EXPORT_LIMITS, diagnoseExportElements, resolveElementExportPolicy,
  type AssetPinSummary, type ExportElementDiagnostic, type ExportOptions, type ExportSnapshot, type ExportSignal,
  type ExportRenderer, type ExportResult, type ExportJob, type ExportScope, type ExportScopeOptions } from './export.js';
export { CANVAS_IO_PLUGIN_LIMITS, type CanvasIoData, type CanvasIoPluginKey, type CanvasImporterPlugin, type CanvasImportedFragment,
  type CanvasExporterPlugin, type CanvasEncodedExport, type CanvasPluginExportSnapshot, type CanvasPluginExportResult } from './io-plugins.js';
export type { CanvasIoJob, CanvasIoSignal } from './io-job.js';
export { DEFERRED_COMPOSITION, guardCompositionTransition, validateTextEditDraft,
  type CompositionTransitionGuard, type ConflictDraftCopyOptions, type ConflictDraftCopyResult,
  type TextEditDraftCheckpoint, type TextEditSession, type TextEditSnapshot, type TextEditState, type TextInputUpdate } from './text-edit.js';
export { matchesNativeInput, resolveNativeAdapterMode, validateInPlaceNativeEligibility,
  type InputPolicy, type NativeClipCapability, type NativeComponentKind, type NativeGestureBindingKey,
  type NativeInPlaceEligibility, type NativeInPlaceEligibilityInput, type NativeInPlaceRejectionReason,
  type NativeInputAdapterManifest, type NativeInputDescriptor, type NativeInputMode,
  type NativeTransformCapability } from './native-input.js';
export { TransformSessions, type TransformPreview } from './transform-sessions.js';
export { normalizeTransformOperation, transformOperationMatrix } from './transform-commit.js';
export { connectorBounds, connectorDecorations, connectorPath, connectorPathMidpoint, hitConnector, hitLine, hitPath, pathBounds,
  resolveConnectorMarkers, sameEndpoint } from './connector.js';
export { resolveAutoPort, routeOrthogonalAvoidObstacles } from './connector-avoid.js';
export { commitCanvasConnectorControl, connectorControlHandles, solveConnectorControl,
  type ConnectorControlCommand, type ConnectorControlGeometry, type ConnectorControlHandle, type ConnectorControlPreview } from './connector-control-edit.js';
export type { BuiltinConnectorRoute, ConnectorGroupRoute, ConnectorRouteBoundary, ConnectorRouteDefinition,
  ConnectorRoutePlan, CustomConnectorRouteKey } from './connector-route.js';
export { shapeBounds, shapeLayerBounds } from './shape.js';
export { commitCanvasImageCrop, getEditableCanvasImageCrop, imageCropGripWorld, imageCropHandles, imageCropRect, solveImageCrop,
  type CanvasImageCrop, type ImageCropCommand, type ImageCropGesture, type ImageCropGrip, type ImageCropPreview } from './image-crop.js';
export { commitCanvasPathControl, getEditableCanvasPath, pathControlHandles, solvePathControl,
  type PathControlAddress, type PathControlCommand, type PathControlDefinition, type PathControlHandle, type PathControlPreview } from './path-edit.js';
export {
  booleanCombineContourSets, booleanPathOp, breakApartPathContours, flattenContourToPolygons,
  type BooleanPathOperation, type BooleanPathOptions,
} from './path-boolean.js';
export {
  appendPenSample, beginPenDraft, erasePenStrokeByCircle, erasePenStrokeBySegment, isPenBrushKind,
  MAX_PEN_DRAFT_POINTS, MAX_PEN_POINTS, PEN_BRUSH_KINDS, penCalligraphyShape, penPressureShape,
  penStroke, penStrokeContours, simplifyPenPoints,
  type PenBrushKind, type PenDraft, type PenStrokeFragment,
} from './pen.js';
export { buildPenBrushDraws, withHexAlpha, type PenBrushDrawOptions } from './pen-brushes.js';
export { computeAutoFitFontSize, type AutoFitFontOptions } from './text-fit.js';
export { aroundPoint, canProjectAffine, multiply as multiplyMatrix2D } from './math.js';
export { CAMERA_TRANSITION_MS, beginCameraInertia, boundCamera, cameraPinch, interpolateCamera, sampleCameraInertia,
  type CameraInertia } from './camera-motion.js';
export { CAMERA_RULER_MAX_TICKS, cameraOverviewCenter, cameraOverviewMap, cameraOverviewViewport, cameraRulerTicks,
  cameraScrollCenter, cameraScrollRange, centerCameraAt, prepareCameraOverview,
  type CameraCenter, type CameraOverview, type CameraScrollRange } from './camera-projection.js';
export { prepareCameraTimeline, sampleCameraTimeline, type CameraCue, type PreparedCameraTimeline } from './camera-timeline.js';
export { SELECTION_ARRANGEMENT_LABELS, type SelectionArrangement, type SelectionArrangementOperation } from './selection-arrangement.js';
export { sampleTransformTransition, type TransformTransition } from './transform-motion.js';
export {
  advanceTransformSlot, createTransformTimelineSlot, interruptTransformSlot, prepareTransformTimeline,
  resumeTransformTimeline, sampleTransformSlot, sampleTransformTimeline,
  type PreparedTransformTimeline, type ResumeTransformTimelineOptions, type TimelineEasing,
  type TransformSlotInterruptReason, type TransformSlotInterruption, type TransformSlotStatus,
  type TransformTimeline, type TransformTimelineResumePolicy, type TransformTimelineSlot,
} from './transform-timeline.js';
export {
  applyRichTextFormat, applyTextSpanFormat, clearTextSpanFormat, createRichTextFormatCommandDefinition,
  formatTextSelectionCommand, normalizeTextSpans, updateTextSpans,
  type RichTextFormatCommandArgs, type RichTextFormatOptions, type TextSpanFormatPatch,
  type TextSpanRange, type TextSpanRangeInput,
} from './text-spans.js';
export { CANVAS_APPEARANCE_LIMITS, sampleCanvasAppearance, type CanvasAppearanceCommit, type CanvasAppearanceKeyframe,
  type CanvasAppearanceSample, type CanvasAppearanceTime, type CanvasAppearanceTimeline, type PreparedCanvasAppearance } from './appearance-timeline.js';
export { getCanvasSemanticNode, getCanvasSemanticRelations, isCanvasDescendant, locateCanvasSemanticCursor, navigateCanvasSemanticCursor,
  projectCanvasSemantics, type CanvasSemanticCursor, type CanvasSemanticIdentity, type CanvasSemanticNavigation, type CanvasSemanticNode } from './semantics.js';
export { createSnapEdges, createSmartSnap, snapAxis, solveResizeSizeSnap, solveSmartSnap, SNAP_TOLERANCE_DP,
  type CanvasSnap, type SnapEdges, type SnapGuideSegment, type SnapMatch, type SnapOptions } from './snap.js';
export { exportCanvasPagesPdf, exportCanvasPdf, type CanvasPdfExportOptions, type CanvasPdfPageInput } from './pdf.js';
export {
  CAMERA_MAX_ZOOM, CAMERA_MIN_ZOOM, affinePreview, fitCameraToBounds, getElementDrawBounds, getSceneBounds,
  hitAffineClip, hitAffineRect, hitAffineShape, hitCompositeRegion, hitTest, isScenePointVisible, localPoint, panCamera, screenToWorld, singleShape, zoomCameraAt,
} from './view.js';
export { CanvasError, isJsonObject } from './validation.js';
export type * from './types.js';
export { canvasInspectorCommand, canvasInspectorRequest, getCanvasInspector, isCanvasInspectorValue,
  type CanvasInspectorDefinition, type CanvasInspectorField, type CanvasInspectorModel, type CanvasInspectorValue } from './inspector.js';
