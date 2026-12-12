import type { NormalizeOptions } from './textNormalizer';
import type { PrediffFilterOptions, RegexReplaceRule } from './prediffFilters';

export const SETTINGS_STORAGE_KEY = 'metamerge_settings';
export const SETTINGS_SCHEMA_VERSION = 1;

export type WhitespaceMode = 'compare' | 'ignore-trim' | 'ignore-all';
export type FolderCompareMethod = 'content' | 'fast-metadata';
export type RenderWhitespaceOption = 'none' | 'selection' | 'boundary' | 'all';
export type WordWrapOption = 'off' | 'on';
export type TabSizeOption = 2 | 4 | 8;

export interface GithubPluginRepo {
  url: string;
  enabled: boolean;
}

export interface MetaMergeSettings {
  version: number;
  general: {
    autoRestoreSession: boolean;
  };
  compare: {
    whitespaceMode: WhitespaceMode;
    ignoreLineEndings: boolean;
    ignoreBlankLines: boolean;
    ignoreCase: boolean;
    showMovedBlocks: boolean;
    renderSideBySide: boolean;
  };
  folder: {
    compareMethod: FolderCompareMethod;
    respectGitIgnore: boolean;
    ignorePatterns: string[];
  };
  prediff: {
    ignoreCommentsC: boolean;
    ignoreLeadingLineNumbers: boolean;
    ignoreColumnsSpec: string;
    ignoreFieldsCommaSpec: string;
    ignoreFieldsTabSpec: string;
    regexReplaceRules: RegexReplaceRule[];
  };
  plugins: {
    enabled: boolean;
    localDir: string;
    disabledPluginIds: string[];
    githubRepos: GithubPluginRepo[];
  };
  editor: {
    renderWhitespace: RenderWhitespaceOption;
    wordWrap: WordWrapOption;
    tabSize: TabSizeOption;
    minimap: boolean;
  };
}

export const OFFICIAL_PLUGIN_REGISTRY_URL = 'https://github.com/mahorobalab/meta-merge-plugins';

export const DEFAULT_IGNORE_PATTERNS: readonly string[] = [
  '.git',
  'node_modules',
  'target',
  'dist',
  '.wrangler',
  '.DS_Store',
  'Thumbs.db',
];

export const DEFAULT_SETTINGS: MetaMergeSettings = {
  version: SETTINGS_SCHEMA_VERSION,
  general: {
    autoRestoreSession: true,
  },
  compare: {
    whitespaceMode: 'ignore-trim',
    ignoreLineEndings: true,
    ignoreBlankLines: false,
    ignoreCase: false,
    showMovedBlocks: false,
    renderSideBySide: true,
  },
  folder: {
    compareMethod: 'content',
    respectGitIgnore: true,
    ignorePatterns: [...DEFAULT_IGNORE_PATTERNS],
  },
  prediff: {
    ignoreCommentsC: false,
    ignoreLeadingLineNumbers: false,
    ignoreColumnsSpec: '',
    ignoreFieldsCommaSpec: '',
    ignoreFieldsTabSpec: '',
    regexReplaceRules: [],
  },
  plugins: {
    enabled: true,
    localDir: '',
    disabledPluginIds: [],
    githubRepos: [
      {
        url: OFFICIAL_PLUGIN_REGISTRY_URL,
        enabled: false,
      },
    ],
  },
  editor: {
    renderWhitespace: 'selection',
    wordWrap: 'off',
    tabSize: 2,
    minimap: true,
  },
};

const VALID_WHITESPACE_MODES: readonly WhitespaceMode[] = ['compare', 'ignore-trim', 'ignore-all'];
const VALID_FOLDER_METHODS: readonly FolderCompareMethod[] = ['content', 'fast-metadata'];
const VALID_RENDER_WHITESPACE: readonly RenderWhitespaceOption[] = ['none', 'selection', 'boundary', 'all'];
const VALID_WORD_WRAP: readonly WordWrapOption[] = ['off', 'on'];
const VALID_TAB_SIZES: readonly TabSizeOption[] = [2, 4, 8];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function pickEnum<T extends string | number>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

function pickBool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

/**
 * Normalizes and deduplicates an array of ignore patterns, removing empty entries.
 */
export function sanitizeIgnorePatterns(patterns: unknown): string[] {
  if (!Array.isArray(patterns)) {
    return [...DEFAULT_IGNORE_PATTERNS];
  }
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const item of patterns) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    cleaned.push(trimmed);
  }
  return cleaned;
}

/**
 * Normalizes a GitHub repository reference (`user/repo` or `https://github.com/user/repo(.git)`).
 * Returns null if the input is not a valid GitHub repo reference.
 */
export function normalizeGithubRepoUrl(input: string): string | null {
  const trimmed = input.trim().replace(/\/+$/, '').replace(/\.git$/i, '');
  if (!trimmed) return null;

  // Short form: owner/repo
  const shortMatch = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(trimmed);
  if (shortMatch) {
    return `https://github.com/${shortMatch[1]}/${shortMatch[2]}`;
  }

  // Full HTTPS URL
  const urlMatch = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/i.exec(trimmed);
  if (urlMatch) {
    return `https://github.com/${urlMatch[1]}/${urlMatch[2]}`;
  }

  return null;
}

export function sanitizeGithubRepos(repos: unknown): GithubPluginRepo[] {
  if (!Array.isArray(repos)) return [];
  const seen = new Set<string>();
  const cleaned: GithubPluginRepo[] = [];
  for (const item of repos) {
    if (!isRecord(item) || typeof item.url !== 'string') continue;
    const normalized = normalizeGithubRepoUrl(item.url);
    if (!normalized || seen.has(normalized.toLowerCase())) continue;
    seen.add(normalized.toLowerCase());
    cleaned.push({
      url: normalized,
      enabled: typeof item.enabled === 'boolean' ? item.enabled : true,
    });
  }
  return cleaned;
}

export function sanitizeRegexRules(rules: unknown): RegexReplaceRule[] {
  if (!Array.isArray(rules)) return [];
  const cleaned: RegexReplaceRule[] = [];
  for (const item of rules) {
    if (!isRecord(item)) continue;
    if (typeof item.pattern !== 'string') continue;
    cleaned.push({
      enabled: typeof item.enabled === 'boolean' ? item.enabled : true,
      pattern: item.pattern,
      replacement: typeof item.replacement === 'string' ? item.replacement : '',
    });
  }
  return cleaned;
}

/**
 * Sanitizes any untrusted/partial input into a guaranteed valid, non-contradictory MetaMergeSettings object.
 */
export function sanitizeSettings(raw: unknown): MetaMergeSettings {
  if (!isRecord(raw)) {
    return {
      ...DEFAULT_SETTINGS,
      general: { ...DEFAULT_SETTINGS.general },
      compare: { ...DEFAULT_SETTINGS.compare },
      folder: { ...DEFAULT_SETTINGS.folder, ignorePatterns: [...DEFAULT_SETTINGS.folder.ignorePatterns] },
      prediff: { ...DEFAULT_SETTINGS.prediff, regexReplaceRules: [] },
      plugins: {
        ...DEFAULT_SETTINGS.plugins,
        disabledPluginIds: [],
        githubRepos: DEFAULT_SETTINGS.plugins.githubRepos.map((r) => ({ ...r })),
      },
      editor: { ...DEFAULT_SETTINGS.editor },
    };
  }

  const rawGeneral = isRecord(raw.general) ? raw.general : {};
  const rawCompare = isRecord(raw.compare) ? raw.compare : {};
  const rawFolder = isRecord(raw.folder) ? raw.folder : {};
  const rawPrediff = isRecord(raw.prediff) ? raw.prediff : {};
  const rawPlugins = isRecord(raw.plugins) ? raw.plugins : {};
  const rawEditor = isRecord(raw.editor) ? raw.editor : {};

  return {
    version: SETTINGS_SCHEMA_VERSION,
    general: {
      autoRestoreSession: pickBool(rawGeneral.autoRestoreSession, DEFAULT_SETTINGS.general.autoRestoreSession),
    },
    compare: {
      whitespaceMode: pickEnum(rawCompare.whitespaceMode, VALID_WHITESPACE_MODES, DEFAULT_SETTINGS.compare.whitespaceMode),
      ignoreLineEndings: pickBool(rawCompare.ignoreLineEndings, DEFAULT_SETTINGS.compare.ignoreLineEndings),
      ignoreBlankLines: pickBool(rawCompare.ignoreBlankLines, DEFAULT_SETTINGS.compare.ignoreBlankLines),
      ignoreCase: pickBool(rawCompare.ignoreCase, DEFAULT_SETTINGS.compare.ignoreCase),
      showMovedBlocks: pickBool(rawCompare.showMovedBlocks, DEFAULT_SETTINGS.compare.showMovedBlocks),
      renderSideBySide: pickBool(rawCompare.renderSideBySide, DEFAULT_SETTINGS.compare.renderSideBySide),
    },
    folder: {
      compareMethod: pickEnum(rawFolder.compareMethod, VALID_FOLDER_METHODS, DEFAULT_SETTINGS.folder.compareMethod),
      respectGitIgnore: pickBool(rawFolder.respectGitIgnore, DEFAULT_SETTINGS.folder.respectGitIgnore),
      ignorePatterns:
        rawFolder.ignorePatterns !== undefined
          ? sanitizeIgnorePatterns(rawFolder.ignorePatterns)
          : [...DEFAULT_SETTINGS.folder.ignorePatterns],
    },
    prediff: {
      ignoreCommentsC: pickBool(rawPrediff.ignoreCommentsC, DEFAULT_SETTINGS.prediff.ignoreCommentsC),
      ignoreLeadingLineNumbers: pickBool(
        rawPrediff.ignoreLeadingLineNumbers,
        DEFAULT_SETTINGS.prediff.ignoreLeadingLineNumbers
      ),
      ignoreColumnsSpec: typeof rawPrediff.ignoreColumnsSpec === 'string' ? rawPrediff.ignoreColumnsSpec.trim() : '',
      ignoreFieldsCommaSpec:
        typeof rawPrediff.ignoreFieldsCommaSpec === 'string' ? rawPrediff.ignoreFieldsCommaSpec.trim() : '',
      ignoreFieldsTabSpec:
        typeof rawPrediff.ignoreFieldsTabSpec === 'string' ? rawPrediff.ignoreFieldsTabSpec.trim() : '',
      regexReplaceRules: sanitizeRegexRules(rawPrediff.regexReplaceRules),
    },
    plugins: {
      enabled: pickBool(rawPlugins.enabled, DEFAULT_SETTINGS.plugins.enabled),
      localDir: typeof rawPlugins.localDir === 'string' ? rawPlugins.localDir.trim() : '',
      disabledPluginIds: Array.isArray(rawPlugins.disabledPluginIds)
        ? Array.from(
            new Set(
              rawPlugins.disabledPluginIds
                .filter((id): id is string => typeof id === 'string')
                .map((id) => id.trim())
                .filter(Boolean)
            )
          )
        : [],
      githubRepos:
        rawPlugins.githubRepos !== undefined
          ? sanitizeGithubRepos(rawPlugins.githubRepos)
          : DEFAULT_SETTINGS.plugins.githubRepos.map((r) => ({ ...r })),
    },
    editor: {
      renderWhitespace: pickEnum(rawEditor.renderWhitespace, VALID_RENDER_WHITESPACE, DEFAULT_SETTINGS.editor.renderWhitespace),
      wordWrap: pickEnum(rawEditor.wordWrap, VALID_WORD_WRAP, DEFAULT_SETTINGS.editor.wordWrap),
      tabSize: pickEnum(rawEditor.tabSize, VALID_TAB_SIZES, DEFAULT_SETTINGS.editor.tabSize),
      minimap: pickBool(rawEditor.minimap, DEFAULT_SETTINGS.editor.minimap),
    },
  };
}

/**
 * Pure mapper from MetaMergeSettings to PrediffFilterOptions.
 */
export function buildPrediffOptions(settings: MetaMergeSettings): PrediffFilterOptions {
  return {
    ignoreCommentsC: settings.prediff.ignoreCommentsC,
    ignoreLeadingLineNumbers: settings.prediff.ignoreLeadingLineNumbers,
    ignoreColumnsSpec: settings.prediff.ignoreColumnsSpec,
    ignoreFieldsCommaSpec: settings.prediff.ignoreFieldsCommaSpec,
    ignoreFieldsTabSpec: settings.prediff.ignoreFieldsTabSpec,
    regexReplaceRules: settings.prediff.regexReplaceRules,
  };
}

/**
 * Pure mapper from MetaMergeSettings to textNormalizer NormalizeOptions.
 * Guarantees mutually exclusive whitespace flags (never sets both ignoreAllWhitespace and ignoreLeadingTrailingWhitespace).
 */
export function buildNormalizeOptions(settings: MetaMergeSettings): NormalizeOptions {
  const { whitespaceMode, ignoreLineEndings, ignoreBlankLines, ignoreCase } = settings.compare;
  return {
    ignoreLineEndings,
    ignoreBlankLines,
    ignoreCase,
    ignoreAllWhitespace: whitespaceMode === 'ignore-all',
    ignoreLeadingTrailingWhitespace: whitespaceMode === 'ignore-trim',
  };
}

/**
 * Returns whether the toolbar "Ignore Whitespace" toggle should appear active.
 */
export function isWhitespaceIgnoredInToolbar(settings: MetaMergeSettings): boolean {
  return settings.compare.whitespaceMode !== 'compare';
}

/**
 * Toggles whitespace mode from the quick toolbar button without losing consistency.
 */
export function toggleToolbarWhitespaceMode(current: WhitespaceMode): WhitespaceMode {
  return current === 'compare' ? 'ignore-trim' : 'compare';
}

/**
 * Pure mapper from MetaMergeSettings to Monaco DiffEditor options.
 * Preserves critical invariants (no inline auto-collapse, no noisy IDE diagnostics, no ligature offset).
 */
export function buildMonacoDiffOptions(
  settings: MetaMergeSettings,
  runtime: {
    leftReadOnly?: boolean;
    rightReadOnly?: boolean;
    fontSize?: number;
    lineHeight?: number;
  } = {}
) {
  return {
    readOnly: runtime.rightReadOnly ?? false,
    originalEditable: !(runtime.leftReadOnly ?? false),
    renderSideBySide: settings.compare.renderSideBySide,
    useInlineViewWhenSpaceIsLimited: false,
    ignoreTrimWhitespace: settings.compare.whitespaceMode !== 'compare',
    automaticLayout: true,
    fontSize: runtime.fontSize ?? 13,
    lineHeight: runtime.lineHeight ?? 18,
    fontFamily: "'JetBrains Mono', Consolas, 'Courier New', monospace",
    fontLigatures: false,
    renderWhitespace: settings.editor.renderWhitespace,
    wordWrap: settings.editor.wordWrap,
    tabSize: settings.editor.tabSize,
    minimap: { enabled: settings.editor.minimap },
    scrollBeyondLastLine: false,
    diffCodeLens: true,
    renderValidationDecorations: 'off' as const,
    experimental: {
      showMoves: settings.compare.showMovedBlocks,
    },
    contextmenu: false,
    mouseWheelZoom: false,
  };
}

/**
 * Pure mapper from MetaMergeSettings to folder compare execution config (Web + Rust).
 */
export function buildFolderCompareConfig(settings: MetaMergeSettings): {
  fastMetadataMode: boolean;
  respectGitIgnore: boolean;
  ignorePatterns: string[];
} {
  return {
    fastMetadataMode: settings.folder.compareMethod === 'fast-metadata',
    respectGitIgnore: settings.folder.respectGitIgnore,
    ignorePatterns: sanitizeIgnorePatterns(settings.folder.ignorePatterns),
  };
}

function getLocalStorage(): Storage | null {
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  return null;
}

export function loadSettings(customStorage?: Storage | null): MetaMergeSettings {
  try {
    const storage = customStorage !== undefined ? customStorage : getLocalStorage();
    if (!storage) return sanitizeSettings(null);
    const raw = storage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return sanitizeSettings(null);
    const parsed = JSON.parse(raw);
    return sanitizeSettings(parsed);
  } catch {
    return sanitizeSettings(null);
  }
}

export function saveSettings(settings: MetaMergeSettings, customStorage?: Storage | null): void {
  try {
    const storage = customStorage !== undefined ? customStorage : getLocalStorage();
    if (!storage) return;
    const sanitized = sanitizeSettings(settings);
    storage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(sanitized));
  } catch {
    // Ignore storage errors (e.g. private browsing / quota exceeded)
  }
}

export function resetSettings(customStorage?: Storage | null): MetaMergeSettings {
  const defaults = sanitizeSettings(null);
  try {
    const storage = customStorage !== undefined ? customStorage : getLocalStorage();
    storage?.removeItem(SETTINGS_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
  return defaults;
}

export function exportSettingsJson(settings: MetaMergeSettings): string {
  return JSON.stringify(sanitizeSettings(settings), null, 2);
}

export function importSettingsJson(jsonText: string): { ok: true; settings: MetaMergeSettings } | { ok: false; error: string } {
  try {
    const parsed = JSON.parse(jsonText);
    if (!isRecord(parsed)) {
      return { ok: false, error: 'Settings JSON must be an object.' };
    }
    return { ok: true, settings: sanitizeSettings(parsed) };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Invalid JSON format.' };
  }
}
