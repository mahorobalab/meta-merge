import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  detectRuntimePlatform,
  isTauriRuntime,
  isVsCodeRuntime,
  isWebRuntime,
  invokeTauri,
  extractBaseName,
  getFileSourceLabel,
  type FileSource,
} from './platform';

describe('platform adapter utilities', () => {
  afterEach(() => {
    if (typeof window !== 'undefined') {
      delete window.__TAURI_INTERNALS__;
      delete window.__METAMERGE_VSCODE__;
      delete window.acquireVsCodeApi;
    }
  });

  it('defaults to web runtime when no native globals are present', () => {
    expect(detectRuntimePlatform()).toBe('web');
    expect(isWebRuntime()).toBe(true);
    expect(isTauriRuntime()).toBe(false);
    expect(isVsCodeRuntime()).toBe(false);
  });

  it('detects tauri runtime when __TAURI_INTERNALS__.invoke is defined', () => {
    const mockInvoke = vi.fn().mockResolvedValue('ok');
    if (typeof window === 'undefined') {
      (globalThis as any).window = { __TAURI_INTERNALS__: { invoke: mockInvoke } };
    } else {
      window.__TAURI_INTERNALS__ = { invoke: mockInvoke };
    }

    expect(detectRuntimePlatform()).toBe('tauri');
    expect(isTauriRuntime()).toBe(true);
    expect(isWebRuntime()).toBe(false);
  });

  it('detects vscode runtime when __METAMERGE_VSCODE__ is true', () => {
    if (typeof window === 'undefined') {
      (globalThis as any).window = { __METAMERGE_VSCODE__: true };
    } else {
      window.__METAMERGE_VSCODE__ = true;
    }

    expect(detectRuntimePlatform()).toBe('vscode');
    expect(isVsCodeRuntime()).toBe(true);
  });

  it('invokes tauri command when available and throws when unavailable', async () => {
    if (typeof window !== 'undefined') {
      delete window.__TAURI_INTERNALS__;
    }
    await expect(invokeTauri('ping')).rejects.toThrow('Tauri runtime is not available');

    const mockInvoke = vi.fn().mockResolvedValue({ pong: true });
    if (typeof window === 'undefined') {
      (globalThis as any).window = { __TAURI_INTERNALS__: { invoke: mockInvoke } };
    } else {
      window.__TAURI_INTERNALS__ = { invoke: mockInvoke };
    }

    const res = await invokeTauri<{ pong: boolean }>('ping', { value: 1 });
    expect(res).toEqual({ pong: true });
    expect(mockInvoke).toHaveBeenCalledWith('ping', { value: 1 });
  });

  it('extracts basenames from Windows, POSIX paths, and URIs', () => {
    expect(extractBaseName('C:\\Users\\dev\\project\\index.ts')).toBe('index.ts');
    expect(extractBaseName('/home/dev/project/')).toBe('project');
    expect(extractBaseName('file:///workspace/src/App.tsx')).toBe('App.tsx');
    expect(extractBaseName('README.md')).toBe('README.md');
  });

  it('returns display labels for all FileSource kinds', () => {
    const tauriSource: FileSource = { kind: 'tauri-path', path: 'D:\\work\\a.json' };
    const vscodeSource: FileSource = { kind: 'vscode-uri', uri: 'file:///work/b.csv' };
    expect(getFileSourceLabel(tauriSource)).toBe('a.json');
    expect(getFileSourceLabel(vscodeSource)).toBe('b.csv');
  });
});
