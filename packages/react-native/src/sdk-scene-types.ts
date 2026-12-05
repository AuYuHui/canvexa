import type {
  AssetRecord, CanvasEngine, CanvasImageCrop, CanvasLodThresholds,
  CompositeHitRegion, ConnectorAnchor, ConnectorDecorations, ConnectorRoute,
  ConnectorControlPreview, ConnectorRoutePlan, ConnectorStyle, Endpoint,
  ImageCropPreview, ImagePaint, Matrix2D, PathControlDefinition,
  PathControlPreview, Point, Rect, RuntimeHitDescriptor, SceneStamp,
  ShapeContour, ShapeDraw, ShapeEffects, ShapeMask, SnapGuideSegment, StrokePath,
  TransformGuard,
} from '@canvexa/core';
import { type SkColor, type SkImage, type SkPath, type SkPicture, type SkShader, type SkTypefaceFontProvider } from 'react-native-skia';
import { type AnimatedImageSnapshot, type AnimatedImageSource } from './animated-image-playback.js';
import type { ConnectPreview, ReconnectPreview, SceneConnectionPort } from './sdk-reconnect.js';
import { type ImageSnapshot } from './sdk-image-cache.js';
import { type CanvasAppearancePreview } from './sdk-appearance-playback.js';
import { type CanvasRasterFrame, type CanvasRasterSource } from './sdk-raster-plan.js';
import { type CanvasLodState } from './sdk-render-lod.js';
import { type SelectionAffine, type SnapGuides } from './sdk-selection-transform.js';
import type { CanvasHoverFeedback } from './canvas-hover-cursor.js';
import type { CanvasParametricHandleDescriptor } from './canvas-view-special-handles.js';
import type { CanvasRulerRenderState } from './canvas-straightedge.js';
import type { PathEditFrameState } from './sdk-path-edit.js';
import { type CanvasTextRange, type CanvasTextSelectionLayout } from './sdk-text-selection.js';
import { type ViewIndex } from './sdk-view-index.js';
import { type UiHitProgram } from './ui-hit-runtime.js';

export interface Connection {
  readonly route: ConnectorRoute;
  readonly routePlan?: ConnectorRoutePlan;
  readonly anchors: readonly [ConnectorAnchor, ConnectorAnchor];
  readonly source: Endpoint;
  readonly target: Endpoint;
  readonly path: StrokePath;
  readonly decorations: ConnectorDecorations;
  readonly preparedPath: SkPath | null;
  readonly label?: string;
  readonly labelPicture: SkPicture | null;
  readonly sourceIndex: number;
  readonly targetIndex: number;
  readonly visibleHandles: readonly [boolean, boolean];
  readonly color: SkColor;
  readonly style: ConnectorStyle;
}

export interface Node {
  readonly id: string;
  readonly elementGeneration: number;
  readonly group: boolean;
  readonly locked?: true;
  readonly hasLockedDescendant?: true;
  readonly parentIndex: number;
  readonly matrix: Matrix2D;
  readonly bounds: Rect | null;
  readonly worldBounds: Rect | null;
  readonly cullBounds: Rect | null;
  readonly selectionBounds?: Rect;
  readonly transformBounds?: Rect;
  readonly snapTarget?: true;
  readonly clipChain: readonly number[];
  readonly opacity: number;
  readonly blend?: ShapeEffects['blend'];
  readonly clip: { readonly bounds: Rect; readonly worldBounds: Rect; readonly path: SkPath; readonly shape?: ShapeMask } | null;
  readonly picture: SkPicture | null;
  readonly batchId?: number;
  readonly lod?: readonly (CanvasLodThresholds & { readonly picture: SkPicture })[];
  readonly rasterSource?: CanvasRasterSource;
  readonly imageParts: readonly ImagePart[] | null;
  readonly shape: ShapeDraw | null;
  readonly pathEditable?: true;
  readonly previewShader?: SkShader;
  readonly pathControls?: readonly PathControlDefinition[];
  readonly imageCrop?: CanvasImageCrop;
  readonly ports: readonly Point[];
  readonly connection: Connection | null;
  readonly connectionIndices: readonly number[];
  readonly guard: TransformGuard | null;
  readonly textEditable: boolean;
  readonly visualHits?: readonly CompositeHitRegion[];
  readonly runtimeHit?: RuntimeHitDescriptor;
}

export type ImagePart = { readonly kind: 'picture'; readonly picture: SkPicture } | {
  readonly kind: 'image'; readonly key: string; readonly bootstrap: SkImage | null;
  readonly originalKey?: string;
  readonly animatedKey?: string;
  readonly rect: Rect; readonly clip: SkPath | null; readonly fit?: ImagePaint['fit'];
  readonly crop?: Rect; readonly placeholder: SkColor;
};

export interface StaticCellBatch {
  readonly origin: Point;
  readonly bounds: Rect;
  readonly picture: SkPicture;
  readonly nodeIndices: readonly number[];
}

export interface SdkScene {
  readonly stamp: SceneStamp;
  readonly nodes: readonly Node[];
  readonly reconnectPorts: readonly SceneConnectionPort[];
  readonly hasVisualRegions: boolean;
  readonly lodNodes?: readonly number[];
  readonly rasterNodes?: readonly number[];
  readonly imageNodes?: readonly number[];
  readonly viewIndex?: ViewIndex;
  readonly staticBatches?: readonly (StaticCellBatch | null)[];
  readonly animatedImages?: readonly { readonly index: number; readonly source: AnimatedImageSource }[];
  readonly runtimeHits?: readonly RuntimeHitDescriptor[];
  readonly uiHitPrograms?: readonly UiHitProgram[];
}

export interface SdkPreparationCache {
  pictures: ReadonlyMap<string, SkPicture>;
  strokes: ReadonlyMap<string, SkPath>;
  policyPictures?: ReadonlyMap<string, SkPicture>;
}

export interface SdkPreparationCounts {
  readonly pictureBuilds: number;
  readonly strokeBuilds: number;
  readonly visualPictureBuilds: number;
  readonly visualPicturesReused: number;
  readonly policyPicturesReused: number;
}

export type CanvasSelectionStyle = 'classic' | 'freeform';
export type CanvasElementHandleMode = 'default' | 'textbox' | 'rounded-rect' | 'four-corner';

export interface SdkRenderFrame {
  readonly scene: SdkScene;
  readonly moved: readonly boolean[];
  readonly movedIndices: readonly number[];
  readonly delta: Point;
  readonly dragActive: boolean;
  readonly selectedConnection: string | null;
  readonly showPorts?: boolean | 'selected';
  readonly selectionStyle?: CanvasSelectionStyle;
  readonly showRotationHandle?: boolean;
  readonly selectionEdgeHandles?: boolean;
  readonly selectionHandleMode?: CanvasElementHandleMode;
  readonly selectionLocked?: boolean;
  readonly parentGroupBounds?: Rect;
  readonly cornerRadiusKnob?: Point;
  readonly parametricHandles?: readonly CanvasParametricHandleDescriptor[];
  readonly freeformPathEdit?: PathEditFrameState;
  readonly lassoPoints?: readonly Point[];
  readonly hoverFeedback?: CanvasHoverFeedback;
  readonly renderCustomHoverCursor?: boolean;
  readonly selectedElements?: Readonly<Record<string, true>>;
  readonly hoveredIndex?: number;
  readonly marquee?: Rect;
  readonly transformBox?: Rect;
  readonly skewHandles?: true;
  readonly affine?: SelectionAffine;
  readonly appearance?: CanvasAppearancePreview;
  readonly penPreview?: { readonly origin: Point } & (
    | { readonly path: StrokePath; readonly contours?: readonly ShapeContour[]; readonly width: number; readonly color: string }
    | { readonly shape: ShapeDraw; readonly tail: Point }
  );
  readonly ruler?: CanvasRulerRenderState;
  readonly pixelEraserCursor?: { readonly center: Point; readonly radius: number };
  readonly pathControls?: { readonly index: number; readonly preview?: PathControlPreview };
  readonly textSelection?: { readonly layout: CanvasTextSelectionLayout; readonly range?: CanvasTextRange };
  readonly connectorControls?: { readonly id: string; readonly preview?: ConnectorControlPreview };
  readonly cropControls?: { readonly index: number; readonly preview?: ImageCropPreview };
  readonly snapGuides?: SnapGuides;
  readonly snapGuideSegments?: readonly SnapGuideSegment[];
  readonly reconnect: ReconnectPreview | null;
  readonly connecting?: ConnectPreview;
  readonly zoom: number;
  readonly revision: number;
  readonly imageAtlas?: ImageSnapshot<SkImage>;
  readonly animatedImageAtlas?: AnimatedImageSnapshot<SkImage>;
  readonly viewport?: Rect;
  readonly imageDensityScale?: number;
  readonly preferImageThumbnails?: boolean;
  readonly contentOnly?: true;
  readonly lod?: CanvasLodState;
  readonly raster?: CanvasRasterFrame;
  readonly topology?: {
    readonly active: boolean;
    readonly movedNodes: number;
    readonly affectedRoutes: number;
    readonly dependencyMs: number;
    readonly inputAt: number | null;
    readonly validationMs: number;
  };
}

export interface CanvasToolbarTarget {
  readonly id: string;
  readonly documentId: string;
  readonly documentGeneration: number;
  readonly elementGeneration: number;
}

export interface SdkDrawCounts {
  readonly rasterDraws?: number;
  readonly rebuiltRoutes: number;
  readonly reusedRoutes: number;
  readonly candidateNodes: number;
  readonly paintedNodes: number;
  readonly imageDraws: number;
  readonly originalDraws: number;
  readonly placeholderDraws: number;
  readonly imageDensities?: Readonly<Record<string, number>>;
}

export interface MovedNodes {
  readonly mask: readonly boolean[];
  readonly indices: readonly number[];
  readonly connections: readonly number[];
}

export const noMovedNodes: MovedNodes = { mask: [], indices: [], connections: [] };

export type CanvasSceneSource = Pick<CanvasEngine, 'document' | 'scene'> & Partial<Pick<CanvasEngine, 'getConnections' | 'captureTransform'>>;

export interface CanvasSceneOptions {
  readonly bootstrapImage?: (asset: AssetRecord) => SkImage | null;
  /** A provider shared by the scene's paragraphs. Treat registrations as immutable after preparation. */
  readonly paragraphFonts?: SkTypefaceFontProvider;
  readonly indexViewport?: boolean;
  readonly selectionTools?: boolean;
  readonly prepareLod?: boolean;
  readonly prepareRaster?: boolean;
  readonly cache?: SdkPreparationCache;
  readonly report?: (counts: SdkPreparationCounts) => void;
}
