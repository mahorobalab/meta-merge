/**
 * Runtime platform detection and unified FileSource / DirectorySource abstractions
 * enabling MetaMerge to run from a single codebase across:
 * - Web browsers (File System Access API / FileList fallback)
 * - Desktop via Tauri v2 (Rust native filesystem & parallel engine)
 * - VS Code Extension Webview (Extension Host URI bridge)
 */

export type RuntimePlatform = 'web' | 'tauri' | 'vscode';

export type FileSource =
  | { kind: 'web-handle'; handle: FileSystemFileHandle }
  | { kind: 'web-file'; file: File }
  | { kind: 'tauri-path'; path: string }
  | { kind: 'vscode-uri'; uri: string };

export type DirectorySource =
  | { kind: 'web-handle'; handle: FileSystemDirectoryHandle }
  | { kind: 'tauri-path'; path: string }
  | { kind: 'vscode-uri'; uri: string };

interface TauriInternals {
  invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  transformCallback?: <T = unknown>(callback: (event: T) => void, once?: boolean) => number;
}

declare global {
  interface Window {
    __TAURI_INTERNALS__?: TauriInternals;
    __METAMERGE_VSCODE__?: boolean;
    acquireVsCodeApi?: () => unknown;
  }
}

/**
 * Detects the active runtime platform safely in both browser and SSR/test environments.
 */
export function detectRuntimePlatform(): RuntimePlatform {
  if (typeof window === 'undefined') {
    return 'web';
  }
  if (typeof window.__TAURI_INTERNALS__?.invoke === 'function') {
    return 'tauri';
  }
  if (window.__METAMERGE_VSCODE__ || typeof window.acquireVsCodeApi === 'function') {
    return 'vscode';
  }
  return 'web';
}

export function isTauriRuntime(): boolean {
  return detectRuntimePlatform() === 'tauri';
}

export function isVsCodeRuntime(): boolean {
  return detectRuntimePlatform() === 'vscode';
}

export function isWebRuntime(): boolean {
  return detectRuntimePlatform() === 'web';
}

/**
 * Invokes a Tauri backend command without requiring a hard runtime dependency
 * when running in pure Web or Vitest environments.
 */
export async function invokeTauri<T>(
  cmd: string,
  args?: Record<string, unknown>
): Promise<T> {
  if (typeof window === 'undefined' || typeof window.__TAURI_INTERNALS__?.invoke !== 'function') {
    throw new Error(`Tauri runtime is not available (attempted to invoke "${cmd}").`);
  }
  return window.__TAURI_INTERNALS__.invoke<T>(cmd, args);
}

/**
 * Subscribes to a Tauri v2 event (e.g. "tauri://drag-drop") without a hard runtime bundle dependency.
 * Returns an async unlisten function.
 */
export async function listenTauriEvent<T>(
  eventName: string,
  handler: (payload: T) => void
): Promise<() => void> {
  const internals = typeof window !== 'undefined' ? window.__TAURI_INTERNALS__ : undefined;
  if (!internals?.invoke || !internals?.transformCallback) {
    return () => {};
  }

  const callbackId = internals.transformCallback<{ payload: T }>((event) => {
    handler(event.payload);
  });

  const eventId = await internals.invoke<number>('plugin:event|listen', {
    event: eventName,
    target: { kind: 'Any' },
    handler: callbackId,
  });

  return () => {
    void internals
      .invoke('plugin:event|unlisten', {
        event: eventName,
        eventId,
      })
      .catch(() => {});
  };
}

/**
 * Returns a human-readable display label (file name or path) for any FileSource.
 */
export function getFileSourceLabel(source: FileSource): string {
  switch (source.kind) {
    case 'web-handle':
      return source.handle.name;
    case 'web-file':
      return source.file.name;
    case 'tauri-path':
      return extractBaseName(source.path);
    case 'vscode-uri':
      return extractBaseName(source.uri);
  }
}

/**
 * Extracts the basename from a POSIX or Windows path or URI.
 */
export function extractBaseName(pathOrUri: string): string {
  const normalized = pathOrUri.replace(/\\/g, '/').replace(/\/+$/, '');
  const idx = normalized.lastIndexOf('/');
  return idx === -1 ? normalized : normalized.slice(idx + 1);
}
