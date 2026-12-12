import { invokeTauri, isTauriRuntime } from './platform';

export type PluginKind = 'unpack' | 'prediff' | 'script';

export interface DiscoveredPlugin {
  id: string;
  name: string;
  kind: PluginKind;
  description: string;
  version: string;
  extensions: string[];
  command: string;
  args: string[];
  workingDir: string;
  source: 'manifest' | 'zero-config' | 'github-installed' | string;
}

export interface PluginRunResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  exitCode: number;
}

export async function getDefaultPluginsDir(): Promise<string> {
  if (!isTauriRuntime()) return '';
  return invokeTauri<string>('get_default_plugins_dir');
}

export async function discoverNativePlugins(dirPath?: string): Promise<DiscoveredPlugin[]> {
  if (!isTauriRuntime()) return [];
  return invokeTauri<DiscoveredPlugin[]>('discover_plugins', {
    dirPath: dirPath?.trim() ? dirPath.trim() : null,
  });
}

export async function openNativePluginsFolder(dirPath?: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invokeTauri<void>('open_plugins_folder', {
    dirPath: dirPath?.trim() ? dirPath.trim() : null,
  });
}

export async function runNativePlugin(
  plugin: DiscoveredPlugin,
  filePath?: string,
  stdinText?: string
): Promise<PluginRunResult> {
  return invokeTauri<PluginRunResult>('run_plugin', {
    plugin,
    filePath: filePath ?? null,
    stdinText: stdinText ?? null,
  });
}
