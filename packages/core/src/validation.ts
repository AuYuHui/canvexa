import type { JsonObject, JsonValue } from './types.js';

export class CanvasError extends Error {
  constructor(readonly code: string, message: string, readonly details?: JsonValue) {
    super(message);
    this.name = 'CanvasError';
  }
}

export function check(condition: unknown, code: string, message: string): asserts condition {
  if (!condition) throw new CanvasError(code, message);
}

export function isObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

export function dictionary<T>(source?: Readonly<Record<string, T>>): Record<string, T> {
  return Object.assign(Object.create(null) as Record<string, T>, source);
}

export function isJsonObject(value: JsonValue): value is JsonObject {
  return isObject(value);
}

export function color(value: unknown): string {
  check(typeof value === 'string' && /^#(?:[a-fA-F0-9]{6}|[a-fA-F0-9]{8})$/.test(value),
    'INVALID_DEFINITION', 'Expected a six- or eight-digit hexadecimal color');
  return value;
}

export function id(value: unknown, field: string): asserts value is string {
  check(typeof value === 'string' && /^[a-zA-Z0-9_.-]{1,96}$/.test(value), 'INVALID_ID', `Invalid ${field}`);
}

export function integer(value: unknown, minimum: number, field: string): asserts value is number {
  check(typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum && value < Number.MAX_SAFE_INTEGER,
    'INVALID_VALUE', `Invalid ${field}`);
}

export function compareKeys(a: string, b: string) {
  return a < b ? -1 : Number(a > b);
}

export function copyJson(input: unknown): JsonValue {
  let budget = 250_000;
  let characters = 4_194_304;
  const path = new Set<object>();

  const clone = (value: unknown, depth: number): JsonValue => {
    budget -= 1;
    check(depth <= 64 && budget >= 0, 'JSON_LIMIT', 'JSON depth or value limit exceeded');
    if (value === null || typeof value === 'boolean') return value;
    if (typeof value === 'string') {
      characters -= value.length;
      check(characters >= 0, 'JSON_LIMIT', 'JSON string budget exceeded');
      return value;
    }
    if (typeof value === 'number') {
      check(Number.isFinite(value), 'INVALID_VALUE', 'JSON numbers must be finite');
      return value === 0 ? 0 : value;
    }
    check(Array.isArray(value) || isObject(value), 'INVALID_VALUE', 'Expected plain JSON data');
    check(!path.has(value), 'INVALID_VALUE', 'JSON contains a cycle');
    path.add(value);
    try {
      if (Array.isArray(value)) {
        check(value.length <= budget && Reflect.ownKeys(value).length === value.length + 1,
          'INVALID_VALUE', 'Expected a dense JSON array');
        return Object.freeze(Array.from({ length: value.length }, (_, index) => {
          const field = Object.getOwnPropertyDescriptor(value, String(index));
          check(field && 'value' in field, 'INVALID_VALUE', 'Expected a JSON array value');
          return clone(field.value, depth + 1);
        }));
      }

      const copy = dictionary<JsonValue>();
      for (const key of Reflect.ownKeys(value)) {
        check(typeof key === 'string', 'INVALID_VALUE', 'Expected JSON property names');
        characters -= key.length;
        check(characters >= 0, 'JSON_LIMIT', 'JSON string budget exceeded');
        const field = Object.getOwnPropertyDescriptor(value, key);
        check(field?.enumerable && 'value' in field, 'INVALID_VALUE', 'Expected a JSON property value');
        copy[key] = clone(field.value, depth + 1);
      }
      return Object.freeze(copy);
    } finally {
      path.delete(value);
    }
  };

  return clone(input, 0);
}
