import type { CanvasEngine } from './engine.js';
import { captureExportScope, validateExportPlaceholders, type ExportScope, type ExportScopeOptions } from './export.js';
import { CanvasIoSlot, type CanvasIoJob, type CanvasIoSignal } from './io-job.js';
import { point } from './math.js';
import type { DuplicateResult, Point } from './types.js';
import { check, integer, isObject } from './validation.js';

export const CANVAS_IO_PLUGIN_LIMITS = Object.freeze({ inputSize: 16 * 1024 * 1024, outputSize: 16 * 1024 * 1024 });
export type CanvasIoPluginKey = `${string}.${string}`;
/** A text limit counts UTF-16 code units; a binary limit counts bytes. */
export type CanvasIoData = string | Uint8Array;

interface PluginIdentity {
  readonly key: CanvasIoPluginKey;
  readonly version: number;
}

export interface CanvasImportedFragment {
  readonly document: string;
  readonly roots: readonly string[];
  /** Discard resources staged by this decode if the fragment does not commit. */
  readonly discard?: () => void | Promise<void>;
}

export interface CanvasImporterPlugin extends PluginIdentity {
  readonly maxInputSize: number;
  decode(input: CanvasIoData, signal: CanvasIoSignal): CanvasImportedFragment | Promise<CanvasImportedFragment>;
}

export interface CanvasPluginExportSnapshot extends ExportScope {
  readonly pluginKey: CanvasIoPluginKey;
  readonly pluginVersion: number;
}

export interface CanvasEncodedExport {
  readonly data: CanvasIoData;
  readonly placeholderAssetIds?: readonly string[];
}

export interface CanvasExporterPlugin extends PluginIdentity {
  readonly mimeType: string;
  readonly maxOutputSize: number;
  readonly fonts?: readonly string[];
  encode(snapshot: CanvasPluginExportSnapshot, signal: CanvasIoSignal): CanvasEncodedExport | Promise<CanvasEncodedExport>;
}

export interface CanvasPluginExportResult {
  readonly data: CanvasIoData;
  readonly mimeType: string;
  readonly placeholderAssetIds: readonly string[];
  readonly snapshot: CanvasPluginExportSnapshot;
}

function validateIdentity({ key, version }: PluginIdentity): void {
  check(typeof key === 'string' && key.length <= 96 && /^[\w-]+(?:\.[\w-]+)+$/.test(key),
    'INVALID_IO_PLUGIN', 'Expected a namespaced I/O plugin key');
  integer(version, 1, 'I/O plugin version');
}

function copyData(data: unknown, limit: number, code: string): CanvasIoData {
  check((typeof data === 'string' || data instanceof Uint8Array) && data.length > 0, code, 'Expected nonempty text or bytes');
  check(data.length <= limit, code, 'I/O data exceeds the declared size limit');
  return typeof data === 'string' ? data : Uint8Array.from(data);
}

export class CanvasIoPlugins {
  readonly #importers = new Map<CanvasIoPluginKey, CanvasImporterPlugin>();
  readonly #exporters = new Map<CanvasIoPluginKey, CanvasExporterPlugin>();
  readonly #captured = new WeakMap<CanvasPluginExportSnapshot, CanvasExporterPlugin>();
  readonly #imports = new CanvasIoSlot();
  readonly #exports = new CanvasIoSlot();

  registerImporter(definition: CanvasImporterPlugin): void {
    validateIdentity(definition);
    const { key, version, maxInputSize, decode } = definition;
    check(!this.#importers.has(key), 'DUPLICATE_IMPORTER', 'Importer is already registered');
    check(Number.isInteger(maxInputSize) && maxInputSize > 0 && maxInputSize <= CANVAS_IO_PLUGIN_LIMITS.inputSize
      && typeof decode === 'function', 'INVALID_IO_PLUGIN', 'Expected a bounded importer and decoder');
    this.#importers.set(key, Object.freeze({ key, version, maxInputSize, decode }));
  }

  unregisterImporter(key: CanvasIoPluginKey): void {
    check(this.#importers.delete(key), 'UNKNOWN_IMPORTER', 'Importer is not registered');
  }

  registerExporter(definition: CanvasExporterPlugin): void {
    validateIdentity(definition);
    const { key, version, mimeType, maxOutputSize, fonts = [], encode } = definition;
    check(!this.#exporters.has(key), 'DUPLICATE_EXPORTER', 'Exporter is already registered');
    check(Number.isInteger(maxOutputSize) && maxOutputSize > 0 && maxOutputSize <= CANVAS_IO_PLUGIN_LIMITS.outputSize
      && typeof mimeType === 'string' && mimeType.length <= 96 && /^[\w.+-]+\/[\w.+-]+$/.test(mimeType)
      && Array.isArray(fonts) && fonts.length <= 32 && fonts.every((font) => typeof font === 'string' && font.length > 0 && font.length <= 96)
      && typeof encode === 'function', 'INVALID_IO_PLUGIN', 'Expected a bounded exporter with a MIME type and encoder');
    this.#exporters.set(key, Object.freeze({ key, version, mimeType, maxOutputSize, fonts: Object.freeze([...fonts]), encode }));
  }

  unregisterExporter(key: CanvasIoPluginKey): void {
    check(this.#exporters.delete(key), 'UNKNOWN_EXPORTER', 'Exporter is not registered');
  }

  startImport(engine: CanvasEngine, key: CanvasIoPluginKey, input: CanvasIoData, offset: Point = [0, 0]): CanvasIoJob<DuplicateResult> {
    const importer = this.#importers.get(key);
    check(importer, 'UNKNOWN_IMPORTER', 'Importer is not registered');
    const inputCopy = copyData(input, importer.maxInputSize, 'IMPORT_INPUT_LIMIT');
    const placement = point(offset, 'import offset');
    const expected = engine.captureDocument();
    const checkTarget = () => {
      check(this.#importers.get(key) === importer, 'IMPORTER_CHANGED', 'Importer changed before commit');
      check(engine.document === expected.document && engine.scene.stamp.documentGeneration === expected.documentGeneration,
        'IMPORT_CONFLICT', 'Document changed during import');
    };
    return this.#imports.start('IMPORT', 'An import is already running', async (signal, stopCancellation) => {
      checkTarget();
      const fragment = await importer.decode(inputCopy, signal);
      let applied = false;
      try {
        signal.throwIfAborted();
        checkTarget();
        check(isObject(fragment) && typeof fragment.document === 'string' && Array.isArray(fragment.roots)
          && (fragment.discard === undefined || typeof fragment.discard === 'function'),
        'INVALID_IMPORT_FRAGMENT', 'Importer must produce a serialized canvas fragment and root IDs');
        // A synchronous document observer can call cancel after publication starts.
        stopCancellation();
        const result = engine.pasteDocument(fragment.document, fragment.roots, placement, expected);
        applied = true;
        return result;
      } finally {
        if (!applied && typeof fragment?.discard === 'function') await fragment.discard();
      }
    });
  }

  captureExport(engine: CanvasEngine, key: CanvasIoPluginKey, options: ExportScopeOptions): CanvasPluginExportSnapshot {
    const exporter = this.#exporters.get(key);
    check(exporter, 'UNKNOWN_EXPORTER', 'Exporter is not registered');
    const scope = captureExportScope(engine, options, { id: key, fonts: exporter.fonts ?? [] });
    const snapshot = Object.freeze({ ...scope, pluginKey: key, pluginVersion: exporter.version });
    this.#captured.set(snapshot, exporter);
    return snapshot;
  }

  startExport(snapshot: CanvasPluginExportSnapshot): CanvasIoJob<CanvasPluginExportResult> {
    const exporter = this.#captured.get(snapshot);
    check(exporter, 'INVALID_EXPORT', 'Snapshot belongs to another exporter registry');
    return this.#exports.start('EXPORT', 'A plugin export is already running', async (signal) => {
      const encoded = await exporter.encode(snapshot, signal);
      signal.throwIfAborted();
      check(isObject(encoded), 'EXPORT_RENDER_FAILED', 'Exporter did not return an encoded result');
      const data = copyData(encoded.data, exporter.maxOutputSize, 'EXPORT_OUTPUT_LIMIT');
      const placeholderAssetIds = validateExportPlaceholders(snapshot, encoded.placeholderAssetIds);
      return Object.freeze({ data, mimeType: exporter.mimeType, snapshot, placeholderAssetIds });
    });
  }
}
