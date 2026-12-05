export type BoardShapeCategory =
  | 'basic'
  | 'arrows'
  | 'flowchart'
  | 'callout'
  | 'stars'
  | 'geometry'
  | 'wireframe'
  | 'symbols';

export type BoardShapeKind =
  // basic (14)
  | 'rect'
  | 'rounded-rect'
  | 'ellipse'
  | 'circle'
  | 'capsule'
  | 'triangle'
  | 'right-triangle'
  | 'diamond'
  | 'parallelogram'
  | 'trapezoid'
  | 'pentagon'
  | 'hexagon'
  | 'octagon'
  | 'polygon'
  // arrows (8)
  | 'arrow-right'
  | 'arrow-left'
  | 'arrow-up'
  | 'arrow-down'
  | 'arrow-double'
  | 'arrow-double-vertical'
  | 'chevron-right'
  | 'arrow-bent-right'
  // flowchart (10)
  | 'cylinder'
  | 'document-wave'
  | 'terminator'
  | 'delay'
  | 'manual-input'
  | 'preparation'
  | 'display'
  | 'predefined-process'
  | 'internal-storage'
  | 'merge-triangle'
  // callout (6)
  | 'callout'
  | 'speech-round'
  | 'speech-bubble'
  | 'thought-bubble'
  | 'banner-ribbon'
  | 'tag-label'
  // stars (8)
  | 'star'
  | 'star-4'
  | 'star-6'
  | 'star-8'
  | 'star-12'
  | 'sparkle'
  | 'badge-seal'
  | 'burst-explosion'
  // geometry (6)
  | 'semicircle'
  | 'quarter-circle'
  | 'crescent'
  | 'cross-plus'
  | 'arch'
  | 'chamfer-rect'
  // wireframe (6)
  | 'phone-frame'
  | 'browser-window'
  | 'card-panel'
  | 'button-pill'
  | 'input-field'
  | 'folder-tab'
  // symbols (6)
  | 'heart'
  | 'cloud'
  | 'shield'
  | 'bookmark'
  | 'lightning'
  | 'drop-tear';

export interface BoardShapePreset {
  readonly kind: BoardShapeKind;
  readonly label: string;
  readonly category: BoardShapeCategory;
  readonly keywords: readonly string[];
  readonly defaultWidth: number;
  readonly defaultHeight: number;
  readonly parametric?: boolean;
}

export const BOARD_SHAPE_CATEGORIES: readonly { readonly id: BoardShapeCategory; readonly label: string }[] = Object.freeze([
  { id: 'basic', label: 'Basic' },
  { id: 'arrows', label: 'Arrows' },
  { id: 'flowchart', label: 'Flowchart' },
  { id: 'callout', label: 'Callouts' },
  { id: 'stars', label: 'Stars' },
  { id: 'geometry', label: 'Geometry' },
  { id: 'wireframe', label: 'UI' },
  { id: 'symbols', label: 'Symbols' },
]);

export const SHAPE_PRESETS: readonly BoardShapePreset[] = Object.freeze([
  // Basic (14)
  { kind: 'rect', label: 'Rectangle', category: 'basic', keywords: ['box', 'square', 'quad', 'basic'], defaultWidth: 180, defaultHeight: 120 },
  { kind: 'rounded-rect', label: 'Rounded Box', category: 'basic', keywords: ['rectangle', 'round', 'card', 'corner'], defaultWidth: 180, defaultHeight: 120, parametric: true },
  { kind: 'ellipse', label: 'Ellipse', category: 'basic', keywords: ['oval', 'round', 'basic'], defaultWidth: 160, defaultHeight: 120 },
  { kind: 'circle', label: 'Circle', category: 'basic', keywords: ['round', 'dot', 'ring', 'disc'], defaultWidth: 140, defaultHeight: 140 },
  { kind: 'capsule', label: 'Capsule', category: 'basic', keywords: ['pill', 'stadium', 'lozenge', 'tag'], defaultWidth: 200, defaultHeight: 88 },
  { kind: 'triangle', label: 'Triangle', category: 'basic', keywords: ['delta', 'pyramid', '3-sided'], defaultWidth: 152, defaultHeight: 136 },
  { kind: 'right-triangle', label: 'Right Triangle', category: 'basic', keywords: ['corner', 'wedge', '90'], defaultWidth: 152, defaultHeight: 136 },
  { kind: 'diamond', label: 'Diamond', category: 'basic', keywords: ['rhombus', 'decision', 'flow'], defaultWidth: 164, defaultHeight: 128 },
  { kind: 'parallelogram', label: 'Parallelogram', category: 'basic', keywords: ['slant', 'skew', 'data', 'io'], defaultWidth: 184, defaultHeight: 112 },
  { kind: 'trapezoid', label: 'Trapezoid', category: 'basic', keywords: ['trapezium', 'funnel', 'tier'], defaultWidth: 184, defaultHeight: 116 },
  { kind: 'pentagon', label: 'Pentagon', category: 'basic', keywords: ['5-sided', 'polygon'], defaultWidth: 156, defaultHeight: 148, parametric: true },
  { kind: 'hexagon', label: 'Hexagon', category: 'basic', keywords: ['6-sided', 'honeycomb', 'polygon'], defaultWidth: 168, defaultHeight: 140, parametric: true },
  { kind: 'octagon', label: 'Octagon', category: 'basic', keywords: ['8-sided', 'stop', 'polygon'], defaultWidth: 152, defaultHeight: 152, parametric: true },
  { kind: 'polygon', label: 'Polygon', category: 'basic', keywords: ['ngon', 'sides', 'regular', 'parametric'], defaultWidth: 156, defaultHeight: 156, parametric: true },

  // Arrows (8)
  { kind: 'arrow-right', label: 'Right Arrow', category: 'arrows', keywords: ['next', 'forward', 'direction', 'pointer'], defaultWidth: 180, defaultHeight: 88, parametric: true },
  { kind: 'arrow-left', label: 'Left Arrow', category: 'arrows', keywords: ['back', 'previous', 'direction'], defaultWidth: 180, defaultHeight: 88, parametric: true },
  { kind: 'arrow-up', label: 'Up Arrow', category: 'arrows', keywords: ['north', 'upload', 'rise', 'direction'], defaultWidth: 92, defaultHeight: 176, parametric: true },
  { kind: 'arrow-down', label: 'Down Arrow', category: 'arrows', keywords: ['south', 'download', 'drop', 'direction'], defaultWidth: 92, defaultHeight: 176, parametric: true },
  { kind: 'arrow-double', label: 'Double Arrow', category: 'arrows', keywords: ['bidirectional', 'both', 'horizontal', 'swap'], defaultWidth: 204, defaultHeight: 88, parametric: true },
  { kind: 'arrow-double-vertical', label: 'Vertical Arrows', category: 'arrows', keywords: ['bidirectional', 'up-down', 'vertical'], defaultWidth: 92, defaultHeight: 196, parametric: true },
  { kind: 'chevron-right', label: 'Chevron', category: 'arrows', keywords: ['step', 'process', 'stage', 'pipeline'], defaultWidth: 184, defaultHeight: 96 },
  { kind: 'arrow-bent-right', label: 'Bent Arrow', category: 'arrows', keywords: ['turn', 'corner', 'elbow', 'return'], defaultWidth: 164, defaultHeight: 144 },

  // Flowchart (10)
  { kind: 'cylinder', label: 'Database', category: 'flowchart', keywords: ['db', 'storage', 'drum', 'data'], defaultWidth: 140, defaultHeight: 156 },
  { kind: 'document-wave', label: 'Document', category: 'flowchart', keywords: ['file', 'report', 'page', 'wave'], defaultWidth: 180, defaultHeight: 132 },
  { kind: 'terminator', label: 'Start / End', category: 'flowchart', keywords: ['terminal', 'pill', 'begin', 'stop'], defaultWidth: 184, defaultHeight: 84 },
  { kind: 'delay', label: 'Delay', category: 'flowchart', keywords: ['wait', 'timer', 'd-shape', 'queue'], defaultWidth: 176, defaultHeight: 112 },
  { kind: 'manual-input', label: 'Manual Input', category: 'flowchart', keywords: ['keyboard', 'form', 'entry'], defaultWidth: 184, defaultHeight: 112 },
  { kind: 'preparation', label: 'Preparation', category: 'flowchart', keywords: ['setup', 'init', 'hexagon', 'loop'], defaultWidth: 184, defaultHeight: 112 },
  { kind: 'display', label: 'Display', category: 'flowchart', keywords: ['screen', 'output', 'monitor'], defaultWidth: 184, defaultHeight: 112 },
  { kind: 'predefined-process', label: 'Subprocess', category: 'flowchart', keywords: ['routine', 'function', 'module'], defaultWidth: 184, defaultHeight: 120 },
  { kind: 'internal-storage', label: 'Internal Storage', category: 'flowchart', keywords: ['memory', 'ram', 'cache', 'buffer'], defaultWidth: 168, defaultHeight: 128 },
  { kind: 'merge-triangle', label: 'Merge', category: 'flowchart', keywords: ['combine', 'inverted', 'funnel'], defaultWidth: 152, defaultHeight: 132 },

  // Callout (6)
  { kind: 'callout', label: 'Callout', category: 'callout', keywords: ['speech', 'comment', 'annotation', 'bubble'], defaultWidth: 200, defaultHeight: 140, parametric: true },
  { kind: 'speech-round', label: 'Speech Oval', category: 'callout', keywords: ['talk', 'quote', 'dialog', 'bubble'], defaultWidth: 200, defaultHeight: 144, parametric: true },
  { kind: 'speech-bubble', label: 'Speech Bubble', category: 'callout', keywords: ['chat', 'message', 'dialog', 'tail'], defaultWidth: 204, defaultHeight: 144, parametric: true },
  { kind: 'thought-bubble', label: 'Thought Bubble', category: 'callout', keywords: ['idea', 'think', 'dream', 'cloud'], defaultWidth: 208, defaultHeight: 148 },
  { kind: 'banner-ribbon', label: 'Banner', category: 'callout', keywords: ['ribbon', 'header', 'flag', 'title'], defaultWidth: 216, defaultHeight: 84 },
  { kind: 'tag-label', label: 'Tag', category: 'callout', keywords: ['label', 'price', 'ticket', 'badge'], defaultWidth: 188, defaultHeight: 96 },

  // Stars (8)
  { kind: 'star', label: 'Star', category: 'stars', keywords: ['5-point', 'favorite', 'rating', 'parametric'], defaultWidth: 148, defaultHeight: 148, parametric: true },
  { kind: 'star-4', label: '4-Point Star', category: 'stars', keywords: ['diamond-star', 'compass', 'spark'], defaultWidth: 148, defaultHeight: 148 },
  { kind: 'star-6', label: '6-Point Star', category: 'stars', keywords: ['hexagram', 'asterisk', 'badge'], defaultWidth: 148, defaultHeight: 148 },
  { kind: 'star-8', label: '8-Point Star', category: 'stars', keywords: ['octagram', 'seal', 'burst'], defaultWidth: 148, defaultHeight: 148 },
  { kind: 'star-12', label: 'Starburst', category: 'stars', keywords: ['12-point', 'sun', 'sticker', 'promo'], defaultWidth: 152, defaultHeight: 152 },
  { kind: 'sparkle', label: 'Sparkle', category: 'stars', keywords: ['ai', 'magic', 'twinkle', 'glint'], defaultWidth: 140, defaultHeight: 140 },
  { kind: 'badge-seal', label: 'Seal Badge', category: 'stars', keywords: ['award', 'stamp', 'verified', 'scallop'], defaultWidth: 156, defaultHeight: 156 },
  { kind: 'burst-explosion', label: 'Action Burst', category: 'stars', keywords: ['comic', 'boom', 'highlight', 'zap'], defaultWidth: 184, defaultHeight: 144 },

  // Geometry (6)
  { kind: 'semicircle', label: 'Semicircle', category: 'geometry', keywords: ['half', 'dome', 'arc'], defaultWidth: 168, defaultHeight: 92 },
  { kind: 'quarter-circle', label: 'Quarter Circle', category: 'geometry', keywords: ['pie', 'wedge', 'sector', 'corner'], defaultWidth: 140, defaultHeight: 140 },
  { kind: 'crescent', label: 'Crescent', category: 'geometry', keywords: ['moon', 'arc', 'night'], defaultWidth: 144, defaultHeight: 144 },
  { kind: 'cross-plus', label: 'Plus', category: 'geometry', keywords: ['add', 'cross', 'medical', 'math'], defaultWidth: 140, defaultHeight: 140 },
  { kind: 'arch', label: 'Arch', category: 'geometry', keywords: ['doorway', 'portal', 'tombstone', 'window'], defaultWidth: 148, defaultHeight: 164 },
  { kind: 'chamfer-rect', label: 'Chamfer Box', category: 'geometry', keywords: ['bevel', 'cut-corner', 'tech', 'frame'], defaultWidth: 180, defaultHeight: 120 },

  // Wireframe / UI (6)
  { kind: 'phone-frame', label: 'Mobile Frame', category: 'wireframe', keywords: ['iphone', 'device', 'screen', 'ui', 'mockup'], defaultWidth: 136, defaultHeight: 236 },
  { kind: 'browser-window', label: 'Browser', category: 'wireframe', keywords: ['web', 'desktop', 'window', 'ui', 'mockup'], defaultWidth: 232, defaultHeight: 164 },
  { kind: 'card-panel', label: 'UI Card', category: 'wireframe', keywords: ['panel', 'container', 'modal', 'ui'], defaultWidth: 200, defaultHeight: 140 },
  { kind: 'button-pill', label: 'Button', category: 'wireframe', keywords: ['cta', 'action', 'pill', 'ui'], defaultWidth: 176, defaultHeight: 56 },
  { kind: 'input-field', label: 'Input Field', category: 'wireframe', keywords: ['text-input', 'form', 'search', 'ui'], defaultWidth: 216, defaultHeight: 52 },
  { kind: 'folder-tab', label: 'Folder', category: 'wireframe', keywords: ['directory', 'group', 'files', 'tab'], defaultWidth: 196, defaultHeight: 140 },

  // Symbols (6)
  { kind: 'heart', label: 'Heart', category: 'symbols', keywords: ['love', 'like', 'favorite', 'health'], defaultWidth: 152, defaultHeight: 140 },
  { kind: 'cloud', label: 'Cloud', category: 'symbols', keywords: ['weather', 'sky', 'server', 'saas'], defaultWidth: 204, defaultHeight: 132 },
  { kind: 'shield', label: 'Shield', category: 'symbols', keywords: ['security', 'guard', 'protect', 'badge'], defaultWidth: 144, defaultHeight: 168 },
  { kind: 'bookmark', label: 'Bookmark', category: 'symbols', keywords: ['save', 'flag', 'ribbon', 'mark'], defaultWidth: 124, defaultHeight: 168 },
  { kind: 'lightning', label: 'Lightning', category: 'symbols', keywords: ['bolt', 'fast', 'power', 'energy', 'flash'], defaultWidth: 120, defaultHeight: 168 },
  { kind: 'drop-tear', label: 'Teardrop', category: 'symbols', keywords: ['water', 'pin', 'drop', 'rain'], defaultWidth: 132, defaultHeight: 164 },
]);

export const BOARD_SHAPE_KINDS: readonly BoardShapeKind[] = Object.freeze(
  SHAPE_PRESETS.map((preset) => preset.kind),
);

const SHAPE_KIND_SET = new Set<string>(BOARD_SHAPE_KINDS);

export function isBoardShapeKind(value: unknown): value is BoardShapeKind {
  return typeof value === 'string' && SHAPE_KIND_SET.has(value);
}

export function searchShapePresets(
  query: string,
  category: BoardShapeCategory | 'all' = 'all',
): readonly BoardShapePreset[] {
  const pool = category === 'all'
    ? SHAPE_PRESETS
    : SHAPE_PRESETS.filter((preset) => preset.category === category);
  const needle = query.trim().toLowerCase();
  if (!needle) return pool;
  return pool.filter((preset) =>
    preset.label.toLowerCase().includes(needle)
    || preset.kind.toLowerCase().includes(needle)
    || preset.category.toLowerCase().includes(needle)
    || preset.keywords.some((kw) => kw.toLowerCase().includes(needle)),
  );
}
