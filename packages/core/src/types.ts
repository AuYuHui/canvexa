export type JsonValue = null | boolean | number | string | readonly JsonValue[] | JsonObject;

export interface JsonObject {
  readonly [key: string]: JsonValue;
}

export type Point = readonly [x: number, y: number];
export type Matrix2D = readonly [a: number, b: number, c: number, d: number, tx: number, ty: number];

export interface TransformData {
  readonly matrix: Matrix2D;
  readonly pivot?: Point;
}

export interface LayoutAxis {
  readonly anchor: 'absolute' | 'start' | 'center' | 'end';
  readonly offset?: number;
}

export type LayoutAlignment = 'start' | 'center' | 'end';

interface ContainerFlowPolicy {
  readonly autoSize?: 'width' | 'height' | 'both';
  readonly drag?: 'offset' | 'fixed';
}

type BuiltinFlowPlacement = {
  readonly padding?: number | readonly [top: number, right: number, bottom: number, left: number];
  readonly gap?: number | Point;
  readonly align?: LayoutAlignment;
} & (
  | { readonly mode: 'flex' | 'wrap'; readonly direction?: 'row' | 'column';
      readonly justify?: LayoutAlignment | 'space-between' }
  | { readonly mode: 'grid'; readonly columns: number }
);

export type BuiltinContainerFlow = BuiltinFlowPlacement & ContainerFlowPolicy;

export interface PluginContainerFlow extends ContainerFlowPolicy {
  readonly mode: 'plugin';
  readonly key: import('./layout-plugin.js').LayoutPluginKey;
  readonly version: number;
  readonly options: JsonValue;
  readonly fallback: BuiltinFlowPlacement;
}

export type ContainerFlow = BuiltinContainerFlow | PluginContainerFlow;

/** Item placement and an optional flow for its children are both author rules. */
export interface ElementLayout {
  readonly x?: LayoutAxis;
  readonly y?: LayoutAxis;
  readonly placement?: 'absolute';
  readonly flow?: ContainerFlow;
}

export interface ElementRecord {
  readonly id: string;
  readonly type: string;
  readonly version: number;
  readonly parentId: string | null;
  readonly order: string;
  readonly transform: TransformData;
  readonly layout?: ElementLayout;
  readonly animation?: import('./transform-timeline.js').TransformTimeline;
  readonly appearanceAnimation?: import('./appearance-timeline.js').CanvasAppearanceTimeline;
  readonly effect?: import('./effect-plugin.js').ElementEffect;
  readonly locked?: true;
  readonly collapsed?: true;
  readonly props: JsonValue;
}

export interface AssetRecord {
  readonly id: string;
  readonly contentId: string;
  readonly uri: string;
  readonly thumbnailUri?: string;
  readonly version: number;
  readonly audioWaveform?: readonly import('./audio-waveform.js').CanvasAudioPeak[];
}

export interface CanvasDocument {
  readonly id: string;
  readonly schemaVersion: 1;
  readonly documentRevision: number;
  readonly elements: Readonly<Record<string, ElementRecord>>;
  readonly assets: Readonly<Record<string, AssetRecord>>;
}

export interface CanvasDocumentSnapshot {
  readonly document: CanvasDocument;
  readonly documentGeneration: number;
}

export type Rect = readonly [x: number, y: number, width: number, height: number];

export type ConnectorRoute = import('./connector-route.js').BuiltinConnectorRoute | import('./connector-route.js').CustomConnectorRouteKey;

export interface ConnectorAnchor {
  readonly position: Point;
  readonly normal?: Point;
}

export type ConnectorMarker =
  | 'none'
  | 'arrow'
  | 'open-arrow'
  | 'barbed-arrow'
  | 'dot'
  | 'open-dot'
  | 'bar';

export type ConnectorStyle = {
  readonly color: string;
  readonly width: number;
  readonly cornerRadius: number;
  readonly arrowheads?: 'none' | 'source' | 'target' | 'both';
  readonly arrowSize?: number;
  readonly dash?: readonly number[];
  readonly startMarker?: ConnectorMarker;
  readonly endMarker?: ConnectorMarker;
  readonly labelBackground?: string;
  readonly labelColor?: string;
};

export interface ConnectorOptions {
  readonly route?: ConnectorRoute;
  readonly routeControls?: readonly Point[];
  readonly style?: Partial<ConnectorStyle>;
  readonly label?: string;
}

export type PathSegment =
  | { readonly kind: 'line'; readonly to: Point }
  | { readonly kind: 'quad'; readonly control: Point; readonly to: Point }
  | { readonly kind: 'cubic'; readonly control1: Point; readonly control2: Point; readonly to: Point };

export interface StrokePath {
  readonly from: Point;
  readonly segments: readonly PathSegment[];
}

export interface ShapeContour extends StrokePath {
  readonly closed?: boolean;
}

export interface ShapeStroke {
  readonly color: string;
  readonly width: number;
  readonly alignment?: 'center' | 'inside' | 'outside';
  readonly cap?: 'butt' | 'round' | 'square';
  readonly join?: 'miter' | 'round' | 'bevel';
  readonly miterLimit?: number;
  readonly dash?: readonly number[];
  readonly dashOffset?: number;
}

export interface ImagePaint {
  readonly assetId: string;
  readonly fit?: 'stretch' | 'contain' | 'cover';
  readonly crop?: Rect;
  readonly placeholder?: string;
}

export interface ShapeGradientStop {
  readonly offset: number;
  readonly color: string;
}

export type ShapeGradient = { readonly stops: readonly ShapeGradientStop[]; readonly matrix?: Matrix2D } & (
  | { readonly kind: 'linear'; readonly from: Point; readonly to: Point }
  | { readonly kind: 'radial'; readonly center: Point; readonly radius: number }
);

export type BlendMode =
  | 'normal'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'darken'
  | 'lighten'
  | 'color-dodge'
  | 'color-burn'
  | 'hard-light'
  | 'soft-light'
  | 'difference'
  | 'exclusion';

export type ContainerIsolation = 'auto' | 'isolate';
export type BitmapMaskMode = 'alpha' | 'luminance';

export interface VectorShapeMask {
  readonly kind?: 'vector';
  readonly contours: readonly ShapeContour[];
  readonly fillRule: 'nonzero' | 'evenodd';
}

export interface BitmapShapeMask {
  readonly kind: 'bitmap';
  readonly assetId: string;
  readonly mode?: BitmapMaskMode;
  readonly bounds?: Rect;
  /** Always empty on bitmap masks so vector contour-walking callers stay type-safe. */
  readonly contours: readonly ShapeContour[];
  readonly fillRule: 'nonzero' | 'evenodd';
}

export type ShapeMask = VectorShapeMask | BitmapShapeMask;

export interface ShapeEffects {
  readonly blur?: number;
  readonly shadow?: { readonly offset: Point; readonly sigma: number; readonly color: string };
  readonly filter?: 'grayscale' | 'invert';
  /** A row-major 4 × 5 color matrix with an unchanged alpha row. */
  readonly colorMatrix?: readonly number[];
  readonly blend?: BlendMode;
}

export interface ShapeDraw {
  readonly kind: 'shape';
  readonly contours: readonly ShapeContour[];
  readonly fillRule: 'nonzero' | 'evenodd';
  readonly fill?: string;
  readonly gradientFill?: ShapeGradient;
  readonly imageFill?: ImagePaint;
  readonly stroke?: ShapeStroke;
  readonly strokeContours?: readonly ShapeContour[];
  readonly mask?: ShapeMask;
  readonly effects?: ShapeEffects;
  /** Prepared by the registered Skia adapter from a versioned author effect. */
  readonly shaderFill?: import('./shader-effect.js').PreparedShapeShader;
}

export type Arrowhead = readonly [left: Point, tip: Point, right: Point];

export interface ConnectorDecorations {
  readonly labelBounds: Rect | null;
  readonly arrows: readonly Arrowhead[];
}

export interface TextParagraphStyle {
  readonly fontFamilies?: readonly string[];
  readonly fontWeight?: number;
  readonly lineHeight?: number;
  readonly align?: 'left' | 'center' | 'right' | 'justify' | 'start' | 'end';
  readonly direction?: 'ltr' | 'rtl';
  readonly maxLines?: number;
}

export interface TextParagraph extends TextParagraphStyle {
  readonly width: number;
  readonly height: number;
}

export type TextSpanStyle = {
  readonly color?: string;
  readonly size?: number;
  readonly fontFamilies?: readonly string[];
  readonly fontWeight?: number;
  readonly fontSlant?: 'normal' | 'italic';
  readonly decoration?: 'none' | 'underline' | 'line-through';
};

/** Half-open UTF-16 offsets in the element's text. */
export type TextSpan = {
  readonly start: number;
  readonly end: number;
  readonly style: TextSpanStyle;
};

export type DrawInstruction =
  | { readonly kind: 'rect'; readonly rect: Rect; readonly fill: string }
  | { readonly kind: 'text'; readonly at: Point; readonly text: string; readonly color: string;
    readonly size: number; readonly maxWidth?: number; readonly paragraph?: TextParagraph; readonly spans?: readonly TextSpan[] }
  | ({ readonly kind: 'image'; readonly rect: Rect } & ImagePaint)
  | { readonly kind: 'line'; readonly from: Point; readonly to: Point; readonly color: string; readonly width: number }
  | ({ readonly kind: 'path'; readonly color: string; readonly width: number } & StrokePath)
  | ShapeDraw;

export interface PortDefinition extends ConnectorAnchor {
  readonly id: string;
  readonly direction: 'input' | 'output' | 'both';
  readonly maxConnections?: number;
}

export type Endpoint = { readonly elementId: string; readonly portId: string } | { readonly point: Point };

export type CanvasSemanticAction = 'select' | 'edit';
export type CanvasSemanticRole = 'button' | 'image' | 'text' | 'header';

export interface ElementSemantics {
  readonly label: string;
  readonly role?: CanvasSemanticRole;
  readonly state?: { readonly disabled?: boolean; readonly checked?: boolean | 'mixed'; readonly expanded?: boolean };
  readonly actions?: readonly CanvasSemanticAction[];
  readonly readingOrder?: number;
  readonly relatedIds?: readonly string[];
}

export interface CompositeHit {
  readonly bounds: Rect;
  readonly action: 'select' | 'edit';
}

export interface CompositeHitRegion extends CompositeHit {
  readonly visualKey: string;
}

export interface PreparedElement {
  readonly bounds: Rect | null;
  readonly draw: readonly DrawInstruction[];
  readonly clip?: Rect;
  readonly clipShape?: ShapeMask;
  readonly opacity?: number;
  readonly isolation?: ContainerIsolation;
  readonly blend?: BlendMode;
  readonly mask?: ShapeMask;
  readonly ports?: readonly PortDefinition[];
  readonly semantics?: ElementSemantics;
  readonly media?: { readonly kind: 'video' | 'animated-image'; readonly assetId: string }
    | { readonly kind: 'audio'; readonly assetId: string; readonly waveformColor: string };
}

export type CanvasPictureCachePolicy = 'auto' | 'none' | 'picture';
export type CanvasCachePolicy = CanvasPictureCachePolicy | 'raster';
export type ElementExportPolicy = 'skia-fallback' | 'export-renderer' | 'unsupported';
export type ElementRenderMode = 'skia' | 'native' | 'hybrid';
export type NativeMountPolicy = 'always' | 'visible' | 'selected' | 'editing' | 'manual';

export interface ElementCapabilities {
  readonly selectable?: boolean;
  readonly draggable?: boolean;
  readonly resizable?: boolean;
  readonly rotatable?: boolean;
  readonly connectable?: boolean;
  readonly editable?: boolean;
  readonly groupable?: boolean;
  readonly exportable?: boolean;
}

export interface PreparedCostEnvelope {
  readonly maxPathPoints?: number;
  readonly maxSubtreeNodes?: number;
  readonly maxHitPrimitives?: number;
  readonly maxResources?: number;
  readonly maxRealtimeDurationMs?: number;
}

export interface CameraConstraints {
  readonly minZoom: number;
  readonly maxZoom: number;
}

export interface CanvasLodThresholds {
  readonly enterBelowDp: number;
  readonly exitAboveDp: number;
}

export interface CanvasLodRule<P extends JsonValue> extends CanvasLodThresholds {
  readonly prepare: (props: P, context: PreparationContext) => readonly DrawInstruction[];
}

export interface CanvasRenderPolicy<P extends JsonValue> {
  readonly cache?: CanvasCachePolicy;
  /** Coarser levels in descending order of their screen size thresholds. */
  readonly lod?: readonly CanvasLodRule<P>[];
}

export interface PreparedCanvasRenderPolicy {
  readonly cache: CanvasCachePolicy;
  readonly lod?: readonly (CanvasLodThresholds & { readonly draw: readonly DrawInstruction[] })[];
}

export interface ElementDefinition<P extends JsonValue> {
  readonly type: string;
  readonly version: number;
  readonly defaults: P;
  readonly schema: (value: JsonValue) => value is P;
  readonly prepare: (props: P, context: PreparationContext) => PreparedElement;
  readonly capabilities?: ElementCapabilities;
  readonly renderMode?: ElementRenderMode;
  readonly nativeMount?: NativeMountPolicy;
  readonly exportPolicy?: ElementExportPolicy;
  readonly cost?: PreparedCostEnvelope;
  readonly renderPolicy?: CanvasRenderPolicy<P>;
  readonly inspector?: import('./inspector.js').CanvasInspectorDefinition<Extract<keyof P, string>>;
  readonly migrate?: (props: JsonValue, fromVersion: number) => P;
  readonly textProperty?: string;
  readonly textSpansProperty?: string;
  readonly runtimeHit?: import('./definition-install.js').RuntimeHitDescriptor;
  readonly nativeInput?: import('./native-input.js').NativeInputDescriptor;
  readonly pathControls?: readonly import('./path-edit.js').PathControlDefinition[];
}

export interface CompositeElementDefinition<P extends JsonValue> extends Omit<ElementDefinition<P>, 'prepare'> {
  readonly pathControls?: never;
  readonly geometry: (props: P, context: PreparationContext) => Omit<PreparedElement, 'draw'>;
  readonly compose: (props: P, context: PreparationContext) => import('./jsx-runtime.js').CanvasChild;
}

export type ElementMeasurement = readonly [width: number, height: number];

export interface PreparationContext {
  readonly measurement?: ElementMeasurement;
}

export interface SceneStamp {
  readonly documentId: string;
  readonly documentGeneration: number;
  readonly documentRevision: number;
  readonly sceneRevision: number;
  readonly registryRevision: number;
  readonly metricsRevision: number;
}

export interface SceneElement extends PreparedElement {
  readonly id: string;
  readonly parentId: string | null;
  readonly capabilities?: ElementCapabilities;
  readonly renderMode?: ElementRenderMode;
  readonly nativeMount?: NativeMountPolicy;
  readonly exportPolicy?: ElementExportPolicy;
  readonly cost?: PreparedCostEnvelope;
  readonly renderPolicy?: PreparedCanvasRenderPolicy;
  readonly inspector?: import('./inspector.js').CanvasInspectorDefinition;
  readonly runtimeHit?: import('./definition-install.js').RuntimeHitDescriptor;
  readonly nativeInput?: import('./native-input.js').NativeInputDescriptor;
  readonly pathControls?: readonly import('./path-edit.js').PathControlDefinition[];
  readonly connection?: {
    readonly source: Endpoint;
    readonly target: Endpoint;
    readonly route: ConnectorRoute;
    readonly routePlan?: import('./connector-route.js').ConnectorRoutePlan;
    readonly style: ConnectorStyle;
    readonly label?: string;
    readonly decorations?: ConnectorDecorations;
    readonly anchors?: readonly [ConnectorAnchor, ConnectorAnchor];
  };
  readonly elementGeneration: number;
  readonly worldMatrix: Matrix2D;
  readonly layoutMatrix?: Matrix2D;
  readonly layoutDragDisabled?: true;
  readonly layoutPluginUnavailable?: true;
  readonly effectPluginUnavailable?: true;
  readonly worldBounds: Rect | null;
  readonly visualKeys?: readonly string[];
  readonly visualHits?: readonly CompositeHitRegion[];
  readonly worldClipBounds?: Rect;
  readonly clipChain?: readonly string[];
  readonly effectiveOpacity?: number;
  readonly collapsed?: true;
  readonly hiddenByCollapse?: true;
  readonly locked?: true;
  readonly hasLockedDescendant?: true;
  readonly ports: readonly PortDefinition[];
  readonly textEditable: boolean;
  readonly status: 'ready' | 'unknown' | 'waiting-for-port';
}

export interface SceneSnapshot {
  readonly stamp: SceneStamp;
  readonly elements: Readonly<Record<string, SceneElement>>;
  readonly order: readonly string[];
  readonly imageAssetIds?: readonly string[];
  readonly runtimeHits?: readonly import('./definition-install.js').RuntimeHitDescriptor[];
}

export interface CameraPose {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

export interface ElementInput {
  readonly id: string;
  readonly type: string;
  readonly parentId?: string | null;
  readonly order?: string;
  readonly transform?: TransformData;
  readonly layout?: ElementLayout;
  readonly animation?: import('./transform-timeline.js').TransformTimeline;
  readonly appearanceAnimation?: import('./appearance-timeline.js').CanvasAppearanceTimeline;
  readonly effect?: import('./effect-plugin.js').ElementEffect;
  readonly locked?: boolean;
  readonly collapsed?: boolean;
  readonly props?: JsonValue;
}

export interface CreateElementSugarInput {
  readonly id?: string;
  readonly x?: number;
  readonly y?: number;
  readonly parentId?: string | null;
  readonly order?: string;
  readonly transform?: TransformData;
  readonly layout?: ElementLayout;
  readonly animation?: import('./transform-timeline.js').TransformTimeline;
  readonly appearanceAnimation?: import('./appearance-timeline.js').CanvasAppearanceTimeline;
  readonly effect?: import('./effect-plugin.js').ElementEffect;
  readonly locked?: boolean;
  readonly collapsed?: boolean;
  readonly props?: JsonValue;
  readonly [prop: string]: unknown;
}

export interface ConnectSugarInput extends ConnectorOptions {
  readonly id?: string;
  readonly source: Endpoint;
  readonly target: Endpoint;
  readonly order?: string;
}

export interface DuplicateResult {
  readonly roots: readonly string[];
  readonly ids: Readonly<Record<string, string>>;
}

export interface TransactionOptions {
  readonly coalesceKey?: string;
  readonly coalesceWindowMs?: number;
  readonly timestampMs?: number;
}

export interface Transaction {
  create(element: ElementInput): void;
  create(type: string, input?: CreateElementSugarInput): string;
  setProps(id: string, props: JsonValue): void;
  setTransform(id: string, transform: TransformData): void;
  setLayout(id: string, layout?: ElementLayout): void;
  setAnimation(id: string, animation?: import('./transform-timeline.js').TransformTimeline): void;
  setAppearanceAnimation(id: string, animation?: import('./appearance-timeline.js').CanvasAppearanceTimeline): void;
  setEffect(id: string, effect?: import('./effect-plugin.js').ElementEffect): void;
  /** Hide or reveal a Frame, Box or Group's descendants and their attached connectors. */
  setCollapsed(id: string, collapsed: boolean): void;
  /** Bake the current item placement and any direct flow managed by this element. */
  applyLayout(id: string): void;
  /** Applies one world-space affine operation around an optional common pivot. */
  transformSelection(elementIds: readonly string[], matrix: Matrix2D, pivot?: Point): void;
  setLocked(elementIds: string | readonly string[], locked: boolean): void;
  reparent(id: string, parentId: string | null, order?: string): void;
  /** Inserts an identity Group at the frontmost selected sibling's position. */
  group(id: string, elementIds: readonly string[]): void;
  /** Removes a plain Group and returns its children in stacking order. */
  ungroup(id: string): readonly string[];
  /** Duplicates selected subtrees and their internal connectors, with an optional world-space offset. */
  duplicate(elementIds: readonly string[], worldOffset?: Point): DuplicateResult;
  remove(id: string): void;
  /** Removes the selected subtrees and connectors attached to their deleted elements. */
  removeMany(elementIds: readonly string[]): void;
  connect(id: string, source: Endpoint, target: Endpoint, order?: string, options?: ConnectorOptions): void;
  connect(input: ConnectSugarInput): string;
  reconnect(id: string, side: 'source' | 'target', next: Endpoint): void;
  putAsset(asset: AssetRecord): void;
  removeAsset(id: string): void;
}

export interface Commit {
  readonly label: string;
  readonly stamp: SceneStamp;
  readonly changed: readonly string[];
  readonly assetsChanged: readonly string[];
  readonly revoked: readonly { readonly id: string; readonly elementGeneration: number }[];
}

export interface TransformGuard {
  readonly documentId: string;
  readonly documentGeneration: number;
  readonly documentRevision: number;
  readonly registryRevision: number;
  readonly metricsRevision: number;
  readonly chain: readonly {
    readonly id: string;
    readonly elementGeneration: number;
    readonly transform: TransformData;
    readonly geometryKey: string;
  }[];
}

export type TransformOperation =
  | { readonly kind: 'translate'; readonly delta: Point }
  | { readonly kind: 'scale'; readonly sx: number; readonly sy: number; readonly pivot?: Point }
  | { readonly kind: 'rotate'; readonly radians: number; readonly pivot?: Point }
  | { readonly kind: 'matrix'; readonly matrix: Matrix2D; readonly pivot?: Point };

export interface TransformCommand {
  readonly originId: string;
  readonly sequence: number;
  readonly guard: TransformGuard;
  readonly guards?: readonly TransformGuard[];
  readonly delta?: Point;
  readonly operation?: TransformOperation;
}

export type ConnectorSide = 'source' | 'target';

export interface ConnectPort {
  readonly endpoint: Extract<Endpoint, { readonly elementId: string }>;
  readonly elementGeneration: number;
}

export interface ConnectCommand {
  readonly originId: string;
  readonly sequence: number;
  readonly base: SceneStamp;
  readonly connectorId: string;
  readonly source: ConnectPort;
  readonly target: ConnectPort;
}

export type ConnectConstraint = (source: ConnectPort['endpoint'], target: ConnectPort['endpoint'],
  document: CanvasDocument) => boolean;

export interface ReconnectCommand {
  readonly originId: string;
  readonly sequence: number;
  readonly base: SceneStamp;
  readonly connectorId: string;
  readonly elementGeneration: number;
  readonly side: ConnectorSide;
  readonly next: Endpoint;
}

export interface CommandIdentity {
  readonly originId: string;
  readonly sequence: number;
  readonly documentGeneration: number;
}

export type TransformReceipt = CommandIdentity & { readonly commandId: string } & (
  | {
    readonly status: 'accepted' | 'rebased';
    readonly stamp: SceneStamp;
    readonly target: TransformGuard;
    readonly targets?: readonly TransformGuard[];
  }
  | { readonly status: 'rejected'; readonly reason: string }
);

export type ConnectReceipt = CommandIdentity & { readonly kind: 'connect'; readonly commandId: string } & (
  | { readonly status: 'accepted'; readonly stamp: SceneStamp; readonly connectorId: string;
    readonly elementGeneration: number; readonly source: ConnectPort['endpoint']; readonly target: ConnectPort['endpoint'] }
  | { readonly status: 'rejected'; readonly reason: string }
);

export type ReconnectReceipt = CommandIdentity & { readonly kind: 'reconnect'; readonly commandId: string } & (
  | { readonly status: 'accepted'; readonly stamp: SceneStamp; readonly connectorId: string;
    readonly elementGeneration: number; readonly side: ConnectorSide; readonly endpoint: Endpoint }
  | { readonly status: 'rejected'; readonly reason: string }
);

export interface ScenePublication {
  readonly scene: SceneSnapshot;
  readonly coverage: readonly {
    readonly receipt: Extract<TransformReceipt, { status: 'accepted' | 'rebased' }>;
    readonly disposition: 'incorporated' | 'superseded';
  }[];
  readonly connectCoverage?: readonly {
    readonly receipt: Extract<ConnectReceipt, { status: 'accepted' }>;
    readonly disposition: 'incorporated' | 'superseded';
  }[];
  readonly reconnectCoverage?: readonly {
    readonly receipt: Extract<ReconnectReceipt, { status: 'accepted' }>;
    readonly disposition: 'incorporated' | 'superseded';
  }[];
}
