import { useEffect, useRef } from 'react';
import { isTauriRuntime, listenTauriEvent } from '../core/platform';
import { getNativeCliArgs, statNativePath } from '../core/directoryScanner';
import { readFileFromNativePath, type OpenedFile } from '../core/fileStorage';

interface TauriDragDropPayload {
  paths?: string[];
  position?: { x: number; y: number };
}

interface UseTauriDesktopIntegrationOptions {
  onOpenNativeFile: (side: 'left' | 'right', opened: OpenedFile) => void;
  onCompareNativeFiles: (left: OpenedFile, right: OpenedFile) => void;
  onCompareNativeFolders: (leftPath: string, rightPath: string) => Promise<void> | void;
  showToast: (message: string, type?: 'success' | 'warning' | 'error' | 'info') => void;
  locale: string;
}

/**
 * Handles Tauri desktop-native integrations:
 * 1. CLI arguments on startup (`metamerge <left> <right>` for files or directories / Git difftool)
 * 2. Native OS Drag & Drop (`tauri://drag-drop`) with full paths and direct save support
 */
export function useTauriDesktopIntegration({
  onOpenNativeFile,
  onCompareNativeFiles,
  onCompareNativeFolders,
  showToast,
  locale,
}: UseTauriDesktopIntegrationOptions) {
  const cliHandledRef = useRef(false);

  // 1. CLI argument startup (e.g. `metamerge left.ts right.ts` or `metamerge dirA dirB`)
  useEffect(() => {
    if (!isTauriRuntime() || cliHandledRef.current) return;
    cliHandledRef.current = true;

    const handleCliArgs = async () => {
      try {
        const rawArgs = await getNativeCliArgs();
        const pathArgs = rawArgs.filter((arg) => arg && !arg.startsWith('-'));
        if (pathArgs.length < 2) return;

        const [leftArg, rightArg] = pathArgs;
        const [leftStat, rightStat] = await Promise.all([
          statNativePath(leftArg),
          statNativePath(rightArg),
        ]);

        if (!leftStat.exists || !rightStat.exists) return;

        if (leftStat.isDir && rightStat.isDir) {
          await onCompareNativeFolders(leftStat.path, rightStat.path);
        } else if (leftStat.isFile && rightStat.isFile) {
          const [leftOpened, rightOpened] = await Promise.all([
            readFileFromNativePath(leftStat.path),
            readFileFromNativePath(rightStat.path),
          ]);
          onCompareNativeFiles(leftOpened, rightOpened);
        }
      } catch (err: any) {
        showToast(
          locale === 'ja'
            ? `CLI 引数の読み込みに失敗しました: ${err.message}`
            : `Failed to open CLI arguments: ${err.message}`,
          'error'
        );
      }
    };

    void handleCliArgs();
  }, [onCompareNativeFiles, onCompareNativeFolders, showToast, locale]);

  // 2. Native OS Drag & Drop (`tauri://drag-drop`)
  useEffect(() => {
    if (!isTauriRuntime()) return;

    let unlisten: (() => void) | undefined;
    let cancelled = false;

    const setupDropListener = async () => {
      const fn = await listenTauriEvent<TauriDragDropPayload>('tauri://drag-drop', async (payload) => {
        const paths = payload?.paths ?? [];
        if (paths.length === 0) return;

        try {
          if (paths.length >= 2) {
            const [leftStat, rightStat] = await Promise.all([
              statNativePath(paths[0]),
              statNativePath(paths[1]),
            ]);

            if (leftStat.isDir && rightStat.isDir) {
              await onCompareNativeFolders(leftStat.path, rightStat.path);
              return;
            }
            if (leftStat.isFile && rightStat.isFile) {
              const [leftOpened, rightOpened] = await Promise.all([
                readFileFromNativePath(leftStat.path),
                readFileFromNativePath(rightStat.path),
              ]);
              onCompareNativeFiles(leftOpened, rightOpened);
              return;
            }
          }

          // Single dropped file -> place on left or right based on drop X position
          const singleStat = await statNativePath(paths[0]);
          if (singleStat.isFile) {
            const dropX = payload?.position?.x ?? 0;
            const side: 'left' | 'right' =
              typeof window !== 'undefined' && dropX > window.innerWidth / 2 ? 'right' : 'left';
            const opened = await readFileFromNativePath(singleStat.path);
            onOpenNativeFile(side, opened);
          } else if (singleStat.isDir) {
            showToast(
              locale === 'ja'
                ? 'フォルダ比較を開始するには、2つのフォルダを同時にドラッグ＆ドロップするか「開く...」から選択してください'
                : 'Drop two folders together or use "Open..." to start folder comparison',
              'info'
            );
          }
        } catch (err: any) {
          showToast(
            locale === 'ja'
              ? `ドロップされたパスの読み込みに失敗しました: ${err.message}`
              : `Failed to load dropped path: ${err.message}`,
            'error'
          );
        }
      });

      if (cancelled) {
        fn();
      } else {
        unlisten = fn;
      }
    };

    void setupDropListener();

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [onOpenNativeFile, onCompareNativeFiles, onCompareNativeFolders, showToast, locale]);
}
