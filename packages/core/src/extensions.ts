import type { CanvasDocument, CommandIdentity, Commit, JsonValue, Point, SceneSnapshot, SceneStamp, Transaction } from './types.js';
import { CanvasError, check, copyJson, id } from './validation.js';

export interface ExtensionCommandDefinition<P extends JsonValue> {
  readonly key: string;
  readonly label: string;
  readonly schema: (value: JsonValue) => value is P;
  readonly execute: (transaction: Transaction, args: P, context: ExtensionCommandContext) => void;
}

export interface ExtensionCommandContext {
  readonly document: CanvasDocument;
  readonly scene: SceneSnapshot;
}

export interface CanvasInputRouteDefinition {
  readonly key: string;
  readonly gesture: 'tap' | 'long-press';
  readonly targetType: string;
  readonly commandKey: string;
}

export interface CanvasToolDefinition {
  readonly key: string;
  readonly routeKey: string;
}

export interface ActiveCanvasTool extends CanvasToolDefinition {
  readonly epoch: number;
  readonly gesture: CanvasInputRouteDefinition['gesture'];
}

interface ExtensionEnvelope {
  readonly originId: string;
  readonly sequence: number;
  readonly base: SceneStamp;
  readonly extensionRevision: number;
}

export interface ExtensionCommandRequest extends ExtensionEnvelope {
  readonly key: string;
  readonly args: JsonValue;
}

export interface CanvasToolTap extends ExtensionEnvelope {
  readonly tool: ActiveCanvasTool;
  readonly elementId: string;
  readonly elementGeneration: number;
  readonly point: Point;
}

export interface CanvasToolGesture extends CanvasToolTap {
  readonly gesture: CanvasInputRouteDefinition['gesture'];
}

export type ExtensionCommandReceipt = CommandIdentity & { readonly kind: 'extension'; readonly commandId: string } & (
  | { readonly status: 'accepted'; readonly stamp: SceneStamp; readonly commit: Commit | null }
  | { readonly status: 'rejected'; readonly reason: string }
);

interface RegisteredCommand {
  readonly label: string;
  run(transaction: Transaction, input: JsonValue, context: ExtensionCommandContext): void;
}

export class CanvasExtensions {
  readonly #commands = new Map<string, RegisteredCommand>();
  readonly #routes = new Map<string, CanvasInputRouteDefinition>();
  readonly #tools = new Map<string, CanvasToolDefinition>();
  #active: ActiveCanvasTool | null = null;
  #epoch = 0;
  #revision = 0;

  get activeTool(): ActiveCanvasTool | null { return this.#active; }
  get revision(): number { return this.#revision; }

  hasTool(key: string): boolean { return this.#tools.has(key); }

  registerCommand<P extends JsonValue>({ key, label, schema, execute }: ExtensionCommandDefinition<P>): void {
    id(key, 'extension command key');
    check(!this.#commands.has(key), 'DUPLICATE_EXTENSION', 'Extension command key is already registered');
    check(typeof label === 'string' && label.length > 0 && label.length <= 256
      && typeof schema === 'function' && typeof execute === 'function' && execute.constructor?.name !== 'AsyncFunction',
    'INVALID_EXTENSION_COMMAND', 'Expected a command label, schema and synchronous handler');
    this.#commands.set(key, { label, run(transaction, input, context) {
      const args = copyJson(input);
      check(JSON.stringify(args).length <= 4096, 'EXTENSION_PAYLOAD_LIMIT', 'Extension arguments exceed the supported size');
      try {
        check(schema(args), 'INVALID_EXTENSION_ARGUMENTS', 'Extension arguments failed their schema');
        const result: unknown = execute(transaction, args, context);
        if (result instanceof Promise) void result.catch(() => {});
        check(result === undefined, 'INVALID_EXTENSION_COMMAND', 'Extension handlers must finish synchronously');
      } catch (error) {
        if (error instanceof CanvasError) throw error;
        throw new CanvasError('EXTENSION_COMMAND_FAILED', 'Extension command failed');
      }
    } });
    this.#revision += 1;
  }

  registerRoute({ key, gesture, targetType, commandKey }: CanvasInputRouteDefinition): void {
    id(key, 'input route key');
    id(targetType, 'route target type');
    id(commandKey, 'route command key');
    check(!this.#routes.has(key), 'DUPLICATE_EXTENSION', 'Input route key is already registered');
    check((gesture === 'tap' || gesture === 'long-press') && this.#commands.has(commandKey),
      'INVALID_INPUT_ROUTE', 'Expected a supported touch route with a registered command');
    this.#routes.set(key, Object.freeze({ key, gesture, targetType, commandKey }));
    this.#revision += 1;
  }

  registerTool({ key, routeKey }: CanvasToolDefinition): void {
    id(key, 'tool key');
    id(routeKey, 'tool route key');
    check(!this.#tools.has(key), 'DUPLICATE_EXTENSION', 'Tool key is already registered');
    check(this.#routes.has(routeKey), 'INVALID_TOOL', 'Tool references an unavailable input route');
    this.#tools.set(key, Object.freeze({ key, routeKey }));
    this.#revision += 1;
  }

  unregisterCommand(key: string): void {
    check(![...this.#routes.values()].some(({ commandKey }) => commandKey === key),
      'EXTENSION_IN_USE', 'Command is referenced by an input route');
    check(this.#commands.delete(key), 'UNKNOWN_EXTENSION_COMMAND', 'Extension command is not registered');
    this.#revision += 1;
  }

  unregisterRoute(key: string): void {
    check(![...this.#tools.values()].some(({ routeKey }) => routeKey === key),
      'EXTENSION_IN_USE', 'Input route is referenced by a tool');
    check(this.#routes.delete(key), 'UNKNOWN_INPUT_ROUTE', 'Input route is not registered');
    this.#revision += 1;
  }

  unregisterTool(key: string): void {
    check(this.#tools.delete(key), 'UNKNOWN_TOOL', 'Tool is not registered');
    this.#revision += 1;
    if (this.#active?.key === key) this.selectTool(null);
  }

  selectTool(key: string | null): ActiveCanvasTool | null {
    if (key === null) {
      this.#active = null;
      return null;
    }
    if (this.#active?.key === key) return this.#active;
    const tool = this.#tools.get(key);
    check(tool, 'UNKNOWN_TOOL', 'Tool is not registered');
    const route = this.#routes.get(tool.routeKey);
    check(route, 'UNKNOWN_INPUT_ROUTE', 'Input route is not registered');
    this.#active = Object.freeze({ ...tool, gesture: route.gesture, epoch: ++this.#epoch });
    return this.#active;
  }

  resolveToolRoute(tool: ActiveCanvasTool): CanvasInputRouteDefinition {
    check(this.#active?.key === tool.key && this.#active.epoch === tool.epoch && this.#active.routeKey === tool.routeKey,
      'STALE_TOOL_ROUTE', 'The active tool route has changed');
    const route = this.#routes.get(tool.routeKey);
    check(route, 'UNKNOWN_INPUT_ROUTE', 'Input route is not registered');
    return route;
  }

  command(key: string): RegisteredCommand {
    const command = this.#commands.get(key);
    check(command, 'UNKNOWN_EXTENSION_COMMAND', 'Extension command is not registered');
    return command;
  }
}
