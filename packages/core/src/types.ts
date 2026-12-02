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

export interface ElementRecord {
  readonly id: string;
  readonly type: string;
  readonly version: number;
  readonly parentId: string | null;
  readonly order: string;
  readonly transform: TransformData;
  readonly props: JsonValue;
}

export interface AssetRecord {
  readonly id: string;
  readonly contentId: string;
  readonly uri: string;
  readonly version: number;
}

export interface CanvasDocument {
  readonly id: string;
  readonly schemaVersion: 1;
  readonly documentRevision: number;
  readonly elements: Readonly<Record<string, ElementRecord>>;
  readonly assets: Readonly<Record<string, AssetRecord>>;
}

export type Rect = readonly [x: number, y: number, width: number, height: number];

export type ConnectorRoute = 'straight' | 'bezier' | 'step' | 'smoothstep';

export interface ConnectorAnchor {
  readonly position: Point;
  readonly normal?: Point;
}

export type ConnectorStyle = {
  readonly color: string;
  readonly width: number;
  readonly cornerRadius: number;
  readonly arrowheads?: 'none' | 'source' | 'target' | 'both';
  readonly arrowSize?: number;
};

export interface ConnectorOptions {
  readonly route?: ConnectorRoute;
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

export interface ShapeDraw {
  readonly kind: 'shape';
  readonly contours: readonly ShapeContour[];
  readonly fillRule: 'nonzero' | 'evenodd';
  readonly fill?: string;
  readonly stroke?: { readonly color: string; readonly width: number };
}

export type Arrowhead = readonly [left: Point, tip: Point, right: Point];

export interface ConnectorDecorations {
  readonly labelBounds: Rect | null;
  readonly arrows: readonly Arrowhead[];
}

export type DrawInstruction =
  | { readonly kind: 'rect'; readonly rect: Rect; readonly fill: string }
  | { readonly kind: 'text'; readonly at: Point; readonly text: string; readonly color: string;
    readonly size: number; readonly maxWidth?: number }
  | { readonly kind: 'image'; readonly rect: Rect; readonly assetId: string }
  | { readonly kind: 'line'; readonly from: Point; readonly to: Point; readonly color: string; readonly width: number }
  | ({ readonly kind: 'path'; readonly color: string; readonly width: number } & StrokePath)
  | ShapeDraw;

export interface PortDefinition extends ConnectorAnchor {
  readonly id: string;
  readonly direction: 'input' | 'output' | 'both';
  readonly maxConnections?: number;
}

export type Endpoint = { readonly elementId: string; readonly portId: string } | { readonly point: Point };

export interface PreparedElement {
  readonly bounds: Rect | null;
  readonly draw: readonly DrawInstruction[];
  readonly ports?: readonly PortDefinition[];
  readonly semantics?: { readonly label: string };
}

export interface ElementDefinition<P extends JsonValue> {
  readonly type: string;
  readonly version: number;
  readonly defaults: P;
  readonly schema: (value: JsonValue) => value is P;
  readonly prepare: (props: P, context: PreparationContext) => PreparedElement;
  readonly migrate?: (props: JsonValue, fromVersion: number) => P;
  readonly textProperty?: string;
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
  readonly connection?: {
    readonly source: Endpoint;
    readonly target: Endpoint;
    readonly route: ConnectorRoute;
    readonly style: ConnectorStyle;
    readonly label?: string;
    readonly decorations?: ConnectorDecorations;
    readonly anchors?: readonly [ConnectorAnchor, ConnectorAnchor];
  };
  readonly elementGeneration: number;
  readonly worldMatrix: Matrix2D;
  readonly worldBounds: Rect | null;
  readonly ports: readonly PortDefinition[];
  readonly textEditable: boolean;
  readonly status: 'ready' | 'unknown' | 'waiting-for-port';
}

export interface SceneSnapshot {
  readonly stamp: SceneStamp;
  readonly elements: Readonly<Record<string, SceneElement>>;
  readonly order: readonly string[];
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
  readonly props?: JsonValue;
}

export interface Transaction {
  create(element: ElementInput): void;
  setProps(id: string, props: JsonValue): void;
  setTransform(id: string, transform: TransformData): void;
  reparent(id: string, parentId: string | null, order?: string): void;
  remove(id: string): void;
  connect(id: string, source: Endpoint, target: Endpoint, order?: string, options?: ConnectorOptions): void;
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

export interface TransformCommand {
  readonly originId: string;
  readonly sequence: number;
  readonly guard: TransformGuard;
  readonly delta: Point;
}

export type ConnectorSide = 'source' | 'target';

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
  | { readonly status: 'accepted' | 'rebased'; readonly stamp: SceneStamp; readonly target: TransformGuard }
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
  readonly reconnectCoverage?: readonly {
    readonly receipt: Extract<ReconnectReceipt, { status: 'accepted' }>;
    readonly disposition: 'incorporated' | 'superseded';
  }[];
}
