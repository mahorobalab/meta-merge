import { isPathIgnored } from '../utils/ignoreFilter';
import type { FileEntry } from '../utils/diffMatcher';
import { computeHash } from '../utils/fileHasher';
import { invokeTauri, isTauriRuntime } from './platform';

export interface ScanOptions {
  ignorePatterns?: string[];
  computeHashes?: boolean;
  onProgress?: (scannedCount: number, currentPath: string) => void;
}

// Maximum file size for complete in-memory hashing (50 MB)
const MAX_HASH_SIZE_BYTES = 50 * 1024 * 1024;

/**
 * Prompts the user to select a directory using showDirectoryPicker().
 */
export async function openDirectoryWithPicker(): Promise<FileSystemDirectoryHandle | null> {
  if (typeof window === 'undefined' || !('showDirectoryPicker' in window)) {
    throw new Error('Your browser does not support the File System Access API (showDirectoryPicker).');
  }

  try {
    const handle = await (window as any).showDirectoryPicker();
    return handle;
  } catch (err: any) {
    if (err.name === 'AbortError') {
      return null; // User cancelled
    }
    throw err;
  }
}

/**
 * Recursively scans a FileSystemDirectoryHandle and collects FileEntry items.
 * Computes SHA-256 hashes off the main thread to enable strict content comparison.
 */
export async function scanDirectoryHandle(
  dirHandle: FileSystemDirectoryHandle,
  options: ScanOptions = {}
): Promise<FileEntry[]> {
  const entries: FileEntry[] = [];
  const shouldHash = options.computeHashes ?? true;
  let count = 0;

  async function traverse(currentDir: FileSystemDirectoryHandle, currentPath: string) {
    for await (const [name, handle] of (currentDir as any).entries()) {
      const relativePath = currentPath ? `${currentPath}/${name}` : name;

      // Check exclusion filter
      if (isPathIgnored(relativePath, options.ignorePatterns)) {
        continue;
      }

      if (handle.kind === 'directory') {
        await traverse(handle as FileSystemDirectoryHandle, relativePath);
      } else if (handle.kind === 'file') {
        const fileHandle = handle as FileSystemFileHandle;
        const file = await fileHandle.getFile();
        count++;

        if (options.onProgress && count % 5 === 0) {
          options.onProgress(count, relativePath);
        }

        let hash: string | undefined;
        if (shouldHash && file.size <= MAX_HASH_SIZE_BYTES) {
          try {
            hash = await computeHash(file);
          } catch (err) {
            console.warn(`Failed to compute hash for ${relativePath}:`, err);
          }
        }

        entries.push({
          path: relativePath,
          name: file.name,
          size: file.size,
          lastModified: file.lastModified,
          handle: fileHandle,
          hash,
        });
      }
    }
  }

  await traverse(dirHandle, '');
  if (options.onProgress) {
    options.onProgress(count, 'Done');
  }

  return entries;
}

interface NativeScannedEntry {
  path: string;
  name: string;
  fullPath: string;
  size: number;
  lastModified: number;
  hash?: string | null;
}

/**
 * Prompts the user to select a native directory path via Tauri dialog.
 */
export async function openDirectoryPathWithTauri(): Promise<string | null> {
  if (!isTauriRuntime()) {
    throw new Error('Tauri runtime is required to open native directory paths.');
  }
  return invokeTauri<string | null>('pick_directory');
}

export interface NativeCompareStats {
  totalPairs: number;
  shortCircuitedBySize: number;
  shortCircuitedByChunk: number;
  hashedPairs: number;
}

interface NativeDirectoryCompareResponse {
  leftEntries: NativeScannedEntry[];
  rightEntries: NativeScannedEntry[];
  elapsedMs: number;
  stats: NativeCompareStats;
}

export interface NativePathInfo {
  path: string;
  name: string;
  exists: boolean;
  isFile: boolean;
  isDir: boolean;
}

function mapNativeEntry(item: NativeScannedEntry): FileEntry {
  return {
    path: item.path,
    name: item.name,
    size: item.size,
    lastModified: item.lastModified,
    fullPath: item.fullPath,
    source: { kind: 'tauri-path', path: item.fullPath },
    hash: item.hash ?? undefined,
  };
}

/**
 * Scans a local directory natively using the Tauri Rust backend (parallel walk + BLAKE3).
 */
export async function scanNativeDirectory(
  rootPath: string,
  options: ScanOptions = {}
): Promise<FileEntry[]> {
  const nativeEntries = await invokeTauri<NativeScannedEntry[]>('scan_directory', {
    rootPath,
    ignorePatterns: options.ignorePatterns ?? [],
    computeHashes: options.computeHashes ?? true,
  });

  if (options.onProgress) {
    options.onProgress(nativeEntries.length, 'Done');
  }

  return nativeEntries.map(mapNativeEntry);
}

/**
 * Compares two local directories in one parallel multi-stage short-circuit Rust call.
 */
export async function compareNativeDirectories(
  leftRoot: string,
  rightRoot: string,
  options: { ignorePatterns?: string[]; fastMetadataMode?: boolean } = {}
): Promise<{
  leftEntries: FileEntry[];
  rightEntries: FileEntry[];
  elapsedMs: number;
  stats: NativeCompareStats;
}> {
  const res = await invokeTauri<NativeDirectoryCompareResponse>('compare_directories', {
    leftRoot,
    rightRoot,
    ignorePatterns: options.ignorePatterns ?? [],
    fastMetadataMode: options.fastMetadataMode ?? false,
  });

  return {
    leftEntries: res.leftEntries.map(mapNativeEntry),
    rightEntries: res.rightEntries.map(mapNativeEntry),
    elapsedMs: res.elapsedMs,
    stats: res.stats,
  };
}

export async function copyNativeEntry(
  sourceRoot: string,
  targetRoot: string,
  relPath: string,
  isFolder: boolean
): Promise<void> {
  await invokeTauri<void>('copy_native_entry', {
    sourceRoot,
    targetRoot,
    relPath,
    isFolder,
  });
}

export async function deleteNativeEntry(
  rootPath: string,
  relPath: string,
  isFolder: boolean
): Promise<void> {
  await invokeTauri<void>('delete_native_entry', {
    rootPath,
    relPath,
    isFolder,
  });
}

export async function statNativePath(path: string): Promise<NativePathInfo> {
  return invokeTauri<NativePathInfo>('stat_path', { path });
}

export async function getNativeCliArgs(): Promise<string[]> {
  return invokeTauri<string[]>('get_cli_args');
}

/**
 * Parses a FileList (e.g. from <input type="file" webkitdirectory>) into FileEntry[]
 * Used as a fallback for browsers like Safari and Firefox that do not support directory pickers.
 */
export async function parseFileListAsync(files: FileList, options: ScanOptions = {}): Promise<FileEntry[]> {
  const entries: FileEntry[] = [];
  const shouldHash = options.computeHashes ?? true;

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    let relativePath = file.webkitRelativePath || file.name;
    const firstSlash = relativePath.indexOf('/');
    if (firstSlash !== -1) {
      relativePath = relativePath.slice(firstSlash + 1);
    }

    if (isPathIgnored(relativePath, options.ignorePatterns)) {
      continue;
    }

    let hash: string | undefined;
    if (shouldHash && file.size <= MAX_HASH_SIZE_BYTES) {
      try {
        hash = await computeHash(file);
      } catch (err) {
        console.warn(`Failed to compute hash for ${relativePath}:`, err);
      }
    }

    entries.push({
      path: relativePath,
      name: file.name,
      size: file.size,
      lastModified: file.lastModified,
      hash,
    });
  }

  return entries;
}

/**
 * Synchronous version for backwards compatibility
 */
export function parseFileList(files: FileList, options: ScanOptions = {}): FileEntry[] {
  const entries: FileEntry[] = [];

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    let relativePath = file.webkitRelativePath || file.name;
    const firstSlash = relativePath.indexOf('/');
    if (firstSlash !== -1) {
      relativePath = relativePath.slice(firstSlash + 1);
    }

    if (isPathIgnored(relativePath, options.ignorePatterns)) {
      continue;
    }

    entries.push({
      path: relativePath,
      name: file.name,
      size: file.size,
      lastModified: file.lastModified,
    });
  }

  return entries;
}
