import type { CompositeHit, DrawInstruction } from './types.js';
import { check, id } from './validation.js';

const canvasNode = Symbol('Canvas JSX node');
export const Fragment = Symbol('Canvas JSX fragment');

export type CanvasChild = CanvasJSXElement | readonly CanvasChild[] | null | undefined | false;
type VisualProps = { readonly key: string | number; readonly hit?: CompositeHit };
type Leaf<Tag extends DrawInstruction['kind']> = Omit<Extract<DrawInstruction, { kind: Tag }>, 'kind'> & VisualProps;

export namespace JSX {
  export type Element = CanvasJSXElement;
  export type ElementType = keyof IntrinsicElements;
  export interface ElementChildrenAttribute { children: unknown }
  export interface IntrinsicElements {
    rect: Leaf<'rect'>;
    text: Leaf<'text'>;
    image: Leaf<'image'>;
    line: Leaf<'line'>;
    path: Leaf<'path'>;
    shape: Leaf<'shape'>;
    group: { readonly key: string | number; readonly children?: CanvasChild };
  }
}

type CanvasTag = keyof JSX.IntrinsicElements;

export interface CanvasJSXElement {
  readonly [canvasNode]: true;
  readonly type: CanvasTag | typeof Fragment;
  readonly key?: string;
  readonly props: Readonly<Record<string, unknown>>;
}

export function jsx(type: CanvasTag | typeof Fragment, props: Record<string, unknown>, key?: string | number): CanvasJSXElement {
  const suppliedKey = key ?? props.key;
  const visualKey = typeof suppliedKey === 'number' && Number.isSafeInteger(suppliedKey) ? String(suppliedKey) : suppliedKey;
  if (visualKey !== undefined) id(visualKey, 'Canvas JSX key');
  return Object.freeze({ [canvasNode]: true as const, type, key: visualKey, props: Object.freeze({ ...props }) });
}

export const jsxs = jsx;
export const jsxDEV = jsx;

export function isCanvasVisual(value: unknown): value is CanvasJSXElement {
  return !!value && typeof value === 'object' && canvasNode in value && value[canvasNode] === true;
}

function visitLeaf(type: CanvasTag, props: CanvasJSXElement['props']): DrawInstruction {
  const { key: _key, hit: _hit, children: _children, ...fields } = props;
  check(_children === undefined, 'INVALID_COMPOSITE', 'Only Canvas JSX groups can contain children');
  check(type === 'rect' || type === 'text' || type === 'image' || type === 'line' || type === 'path' || type === 'shape',
    'INVALID_COMPOSITE', 'Unknown Canvas JSX primitive ' + String(type));
  return { ...fields, kind: type } as DrawInstruction;
}

function groupChildren(props: CanvasJSXElement['props']): unknown {
  check(Object.keys(props).every((name) => name === 'children' || name === 'key'),
    'INVALID_COMPOSITE', 'Canvas JSX groups accept keys and children');
  return props.children;
}

/** Resolves the JSX tree in the author runtime into bounded visual instructions. */
export function flattenCanvasVisuals(tree: CanvasChild) {
  const draw: DrawInstruction[] = [];
  const visualKeys: string[] = [];
  const hits: Array<{ readonly visualKey: string; readonly hit: unknown }> = [];
  const keys = new Set<string>();
  let remaining = 512;

  const visit = (child: unknown, parent: string, depth: number) => {
    check(--remaining >= 0 && depth <= 24, 'COMPOSITE_LIMIT', 'Canvas JSX tree exceeds its node or depth limit');
    if (child === null || child === undefined || child === false) return;
    if (Array.isArray(child)) {
      for (const item of child) visit(item, parent, depth + 1);
      return;
    }
    check(isCanvasVisual(child), 'INVALID_COMPOSITE', 'Expected a node produced by the Canvas JSX runtime');
    const { type, key, props } = child;
    if (type === Fragment && key === undefined) {
      visit(groupChildren(props), parent, depth + 1);
      return;
    }
    check(key !== undefined, 'INVALID_COMPOSITE', 'Canvas JSX nodes require stable keys');
    const visualKey = parent ? parent + '/' + key : key;
    check(!keys.has(visualKey), 'DUPLICATE_VISUAL_KEY', 'Duplicate Canvas JSX key ' + visualKey);
    keys.add(visualKey);
    if (type === 'group' || type === Fragment) {
      visit(groupChildren(props), visualKey, depth + 1);
      return;
    }
    check(draw.length < 128, 'COMPOSITE_LIMIT', 'Canvas JSX drawable limit exceeded');
    draw.push(visitLeaf(type, props));
    visualKeys.push(visualKey);
    if (props.hit !== undefined) hits.push({ visualKey, hit: props.hit });
  };
  visit(tree, '', 0);
  return { draw, visualKeys, hits };
}
