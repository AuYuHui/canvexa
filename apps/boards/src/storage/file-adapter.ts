import { Directory, File, Paths } from 'expo-file-system';

import type { BoardFileAdapter } from './types';

function normalizeRelativePath(rawPath: string): string {
  const trimmed = rawPath.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!trimmed) return '';
  const parts = trimmed.split('/');
  const clean: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      throw new Error(`Path traversal is not allowed: ${rawPath}`);
    }
    clean.push(part);
  }
  return clean.join('/');
}

function splitSegments(normalized: string): string[] {
  return normalized ? normalized.split('/') : [];
}

function parentDirOf(normalized: string): string {
  const index = normalized.lastIndexOf('/');
  return index === -1 ? '' : normalized.slice(0, index);
}

export function createExpoBoardFileAdapter(rootFolder = 'canvexa-boards'): BoardFileAdapter {
  const root = new Directory(Paths.document, rootFolder);

  const ensureRoot = () => {
    root.create({ idempotent: true, intermediates: true });
  };

  const toDirectory = (normalized: string): Directory => {
    const segs = splitSegments(normalized);
    return segs.length === 0 ? root : new Directory(root, ...segs);
  };

  const toFile = (normalized: string): File => {
    const segs = splitSegments(normalized);
    if (segs.length === 0) {
      throw new Error('Expected a file path, received root directory');
    }
    return new File(root, ...segs);
  };

  return {
    async ensureDir(path: string): Promise<void> {
      ensureRoot();
      const normalized = normalizeRelativePath(path);
      toDirectory(normalized).create({ idempotent: true, intermediates: true });
    },

    async exists(path: string): Promise<boolean> {
      const normalized = normalizeRelativePath(path);
      if (!normalized) return root.exists;
      return toFile(normalized).exists || toDirectory(normalized).exists;
    },

    async readText(path: string): Promise<string> {
      const normalized = normalizeRelativePath(path);
      const file = toFile(normalized);
      if (!file.exists) {
        throw new Error(`File not found: ${path}`);
      }
      return file.text();
    },

    async writeText(path: string, content: string): Promise<void> {
      ensureRoot();
      const normalized = normalizeRelativePath(path);
      const parent = parentDirOf(normalized);
      if (parent) {
        toDirectory(parent).create({ idempotent: true, intermediates: true });
      }
      const file = toFile(normalized);
      if (!file.exists) {
        file.create({ intermediates: true });
      }
      await file.write(content);
    },

    async deletePath(path: string): Promise<void> {
      const normalized = normalizeRelativePath(path);
      if (!normalized) {
        if (root.exists) root.delete();
        return;
      }
      const file = toFile(normalized);
      if (file.exists) {
        file.delete();
        return;
      }
      const dir = toDirectory(normalized);
      if (dir.exists) {
        dir.delete();
      }
    },

    async listDir(path: string): Promise<readonly string[]> {
      const normalized = normalizeRelativePath(path);
      const dir = toDirectory(normalized);
      if (!dir.exists) return Object.freeze([]);
      const names = dir.list().map((entry) => entry.name).sort();
      return Object.freeze(names);
    },

    async renamePath(from: string, to: string): Promise<void> {
      ensureRoot();
      const fromNorm = normalizeRelativePath(from);
      const toNorm = normalizeRelativePath(to);
      const source = toFile(fromNorm);
      if (!source.exists) {
        throw new Error(`Source file not found: ${from}`);
      }
      const target = toFile(toNorm);
      if (target.exists) {
        throw new Error(`Destination already exists: ${to}`);
      }
      const fromParent = parentDirOf(fromNorm);
      const toParent = parentDirOf(toNorm);
      if (fromParent === toParent) {
        const nextName = splitSegments(toNorm).at(-1);
        if (!nextName) {
          throw new Error(`Invalid destination path: ${to}`);
        }
        source.rename(nextName);
      } else {
        if (toParent) {
          toDirectory(toParent).create({ idempotent: true, intermediates: true });
        }
        await source.move(target);
      }
    },

    async readBase64(path: string): Promise<string> {
      const normalized = normalizeRelativePath(path);
      const file = toFile(normalized);
      if (!file.exists) {
        throw new Error(`File not found: ${path}`);
      }
      return file.base64();
    },

    async writeBase64(path: string, base64: string): Promise<void> {
      ensureRoot();
      const normalized = normalizeRelativePath(path);
      const parent = parentDirOf(normalized);
      if (parent) {
        toDirectory(parent).create({ idempotent: true, intermediates: true });
      }
      const file = toFile(normalized);
      if (!file.exists) {
        file.create({ intermediates: true });
      }
      await file.write(base64, { encoding: 'base64' });
    },

    resolveUri(path: string): string {
      const normalized = normalizeRelativePath(path);
      return normalized ? toFile(normalized).uri : root.uri;
    },
  };
}

export function createMemoryBoardFileAdapter(): BoardFileAdapter {
  const files = new Map<string, string>();
  const dirs = new Set<string>(['']);

  const ensureAncestors = (dirPath: string) => {
    dirs.add('');
    if (!dirPath) return;
    const parts = splitSegments(dirPath);
    let current = '';
    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      dirs.add(current);
    }
  };

  return {
    async ensureDir(path: string): Promise<void> {
      ensureAncestors(normalizeRelativePath(path));
    },

    async exists(path: string): Promise<boolean> {
      const normalized = normalizeRelativePath(path);
      return files.has(normalized) || dirs.has(normalized);
    },

    async readText(path: string): Promise<string> {
      const normalized = normalizeRelativePath(path);
      const content = files.get(normalized);
      if (content === undefined) {
        throw new Error(`File not found: ${path}`);
      }
      return content;
    },

    async writeText(path: string, content: string): Promise<void> {
      const normalized = normalizeRelativePath(path);
      if (!normalized) {
        throw new Error('Cannot write text to root directory');
      }
      ensureAncestors(parentDirOf(normalized));
      files.set(normalized, content);
    },

    async deletePath(path: string): Promise<void> {
      const normalized = normalizeRelativePath(path);
      if (!normalized) {
        files.clear();
        dirs.clear();
        dirs.add('');
        return;
      }
      if (files.delete(normalized)) {
        return;
      }
      const prefix = `${normalized}/`;
      dirs.delete(normalized);
      for (const filePath of [...files.keys()]) {
        if (filePath.startsWith(prefix)) {
          files.delete(filePath);
        }
      }
      for (const dirPath of [...dirs]) {
        if (dirPath.startsWith(prefix)) {
          dirs.delete(dirPath);
        }
      }
    },

    async listDir(path: string): Promise<readonly string[]> {
      const normalized = normalizeRelativePath(path);
      if (!dirs.has(normalized)) {
        return Object.freeze([]);
      }
      const prefix = normalized ? `${normalized}/` : '';
      const entries = new Set<string>();
      for (const filePath of files.keys()) {
        if (!filePath.startsWith(prefix)) continue;
        const remainder = filePath.slice(prefix.length);
        if (!remainder) continue;
        const slash = remainder.indexOf('/');
        entries.add(slash === -1 ? remainder : remainder.slice(0, slash));
      }
      for (const dirPath of dirs) {
        if (!dirPath || dirPath === normalized || !dirPath.startsWith(prefix)) continue;
        const remainder = dirPath.slice(prefix.length);
        if (!remainder) continue;
        const slash = remainder.indexOf('/');
        entries.add(slash === -1 ? remainder : remainder.slice(0, slash));
      }
      return Object.freeze([...entries].sort());
    },

    async renamePath(from: string, to: string): Promise<void> {
      const fromNorm = normalizeRelativePath(from);
      const toNorm = normalizeRelativePath(to);
      const content = files.get(fromNorm);
      if (content === undefined) {
        throw new Error(`Source file not found: ${from}`);
      }
      if (files.has(toNorm)) {
        throw new Error(`Destination already exists: ${to}`);
      }
      ensureAncestors(parentDirOf(toNorm));
      files.set(toNorm, content);
      files.delete(fromNorm);
    },

    resolveUri(path: string): string {
      const normalized = normalizeRelativePath(path);
      return `memory-board://${normalized}`;
    },
  };
}
