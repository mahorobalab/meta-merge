import { describe, it, expect, beforeEach } from 'vitest';
import {
  DEFAULT_SETTINGS,
  SETTINGS_STORAGE_KEY,
  SETTINGS_SCHEMA_VERSION,
  sanitizeSettings,
  sanitizeIgnorePatterns,
  buildNormalizeOptions,
  isWhitespaceIgnoredInToolbar,
  toggleToolbarWhitespaceMode,
  buildMonacoDiffOptions,
  buildFolderCompareConfig,
  loadSettings,
  saveSettings,
  resetSettings,
  exportSettingsJson,
  importSettingsJson,
  normalizeGithubRepoUrl,
  OFFICIAL_PLUGIN_REGISTRY_URL,
  type MetaMergeSettings,
  type WhitespaceMode,
} from './settingsStorage';
import { areTextsEqual } from './textNormalizer';

class MockStorage implements Storage {
  private map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  clear() {
    this.map.clear();
  }
  getItem(key: string) {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  key(index: number) {
    return Array.from(this.map.keys())[index] ?? null;
  }
  removeItem(key: string) {
    this.map.delete(key);
  }
  setItem(key: string, value: string) {
    this.map.set(key, value);
  }
}

describe('settingsStorage - individual settings & sanitization', () => {
  let storage: MockStorage;

  beforeEach(() => {
    storage = new MockStorage();
  });

  it('preserves MetaMerge default values without breaking existing UX', () => {
    const defaults = sanitizeSettings(null);
    expect(defaults.version).toBe(SETTINGS_SCHEMA_VERSION);
    expect(defaults.general.autoRestoreSession).toBe(true);
    expect(defaults.compare.whitespaceMode).toBe('ignore-trim');
    expect(defaults.compare.ignoreLineEndings).toBe(true);
    expect(defaults.compare.ignoreBlankLines).toBe(false);
    expect(defaults.compare.ignoreCase).toBe(false);
    expect(defaults.compare.showMovedBlocks).toBe(false);
    expect(defaults.compare.renderSideBySide).toBe(true);
    expect(defaults.folder.compareMethod).toBe('content');
    expect(defaults.folder.respectGitIgnore).toBe(true);
    expect(defaults.folder.ignorePatterns).toContain('node_modules');
    expect(defaults.editor.renderWhitespace).toBe('selection');
    expect(defaults.editor.wordWrap).toBe('off');
    expect(defaults.editor.tabSize).toBe(2);
    expect(defaults.editor.minimap).toBe(true);
    expect(defaults.plugins.githubRepos).toEqual([
      { url: OFFICIAL_PLUGIN_REGISTRY_URL, enabled: false },
    ]);
  });

  it('sanitizes invalid enum values, invalid types, and out-of-range tabSize safely', () => {
    const sanitized = sanitizeSettings({
      general: { autoRestoreSession: 'yes' },
      compare: {
        whitespaceMode: 'invalid-mode',
        ignoreLineEndings: 123,
        ignoreBlankLines: 'true',
        ignoreCase: true,
        showMovedBlocks: true,
        renderSideBySide: false,
      },
      folder: {
        compareMethod: 'md5-legacy',
        respectGitIgnore: false,
        ignorePatterns: ['  dist  ', '', 'dist', 42, 'build'],
      },
      editor: {
        renderWhitespace: 'always',
        wordWrap: 'bounded',
        tabSize: 3, // invalid: only 2, 4, 8 allowed
        minimap: false,
      },
    });

    expect(sanitized.general.autoRestoreSession).toBe(true);
    expect(sanitized.compare.whitespaceMode).toBe('ignore-trim');
    expect(sanitized.compare.ignoreLineEndings).toBe(true);
    expect(sanitized.compare.ignoreBlankLines).toBe(false);
    expect(sanitized.compare.ignoreCase).toBe(true);
    expect(sanitized.compare.showMovedBlocks).toBe(true);
    expect(sanitized.compare.renderSideBySide).toBe(false);
    expect(sanitized.folder.compareMethod).toBe('content');
    expect(sanitized.folder.respectGitIgnore).toBe(false);
    expect(sanitized.folder.ignorePatterns).toEqual(['dist', 'build']);
    expect(sanitized.editor.renderWhitespace).toBe('selection');
    expect(sanitized.editor.wordWrap).toBe('off');
    expect(sanitized.editor.tabSize).toBe(2);
    expect(sanitized.editor.minimap).toBe(false);
  });

  it('sanitizes ignorePatterns by trimming, removing blanks, and deduplicating', () => {
    expect(sanitizeIgnorePatterns(['  .git ', '', '   ', '.git', 'target'])).toEqual(['.git', 'target']);
    expect(sanitizeIgnorePatterns([])).toEqual([]);
    expect(sanitizeIgnorePatterns('not-an-array')).toEqual(DEFAULT_SETTINGS.folder.ignorePatterns);
  });

  it('persists, reloads, and resets settings cleanly in storage', () => {
    const custom: MetaMergeSettings = sanitizeSettings({
      ...DEFAULT_SETTINGS,
      compare: { ...DEFAULT_SETTINGS.compare, whitespaceMode: 'compare', ignoreCase: true },
      editor: { ...DEFAULT_SETTINGS.editor, renderWhitespace: 'all', tabSize: 4, wordWrap: 'on' },
    });

    saveSettings(custom, storage);
    expect(storage.getItem(SETTINGS_STORAGE_KEY)).toBeTruthy();

    const loaded = loadSettings(storage);
    expect(loaded).toEqual(custom);

    const reset = resetSettings(storage);
    expect(reset).toEqual(DEFAULT_SETTINGS);
    expect(storage.getItem(SETTINGS_STORAGE_KEY)).toBeNull();
  });

  it('recovers gracefully from corrupt JSON or storage exceptions', () => {
    storage.setItem(SETTINGS_STORAGE_KEY, '{corrupt json');
    expect(loadSettings(storage)).toEqual(DEFAULT_SETTINGS);

    const brokenStorage = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => {
        throw new Error('denied');
      },
      clear: () => {},
      key: () => null,
      length: 0,
    } as unknown as Storage;

    expect(loadSettings(brokenStorage)).toEqual(DEFAULT_SETTINGS);
    expect(() => saveSettings(DEFAULT_SETTINGS, brokenStorage)).not.toThrow();
    expect(() => resetSettings(brokenStorage)).not.toThrow();
  });

  it('exports and imports settings JSON with validation', () => {
    const modified: MetaMergeSettings = sanitizeSettings({
      ...DEFAULT_SETTINGS,
      folder: { compareMethod: 'fast-metadata', respectGitIgnore: false, ignorePatterns: ['logs'] },
    });

    const json = exportSettingsJson(modified);
    const imported = importSettingsJson(json);
    expect(imported.ok).toBe(true);
    if (imported.ok) {
      expect(imported.settings).toEqual(modified);
    }

    expect(importSettingsJson('[]').ok).toBe(false);
    expect(importSettingsJson('invalid').ok).toBe(false);
  });
});

describe('settingsStorage - cross-setting consistency & non-contradiction invariants', () => {
  it('ensures buildNormalizeOptions never sets contradictory whitespace flags simultaneously', () => {
    const modes: WhitespaceMode[] = ['compare', 'ignore-trim', 'ignore-all'];
    for (const mode of modes) {
      const settings = sanitizeSettings({
        ...DEFAULT_SETTINGS,
        compare: { ...DEFAULT_SETTINGS.compare, whitespaceMode: mode },
      });
      const opts = buildNormalizeOptions(settings);

      // Mutually exclusive invariant: cannot be both ignoreAll and ignoreTrim
      expect(opts.ignoreAllWhitespace && opts.ignoreLeadingTrailingWhitespace).toBe(false);

      if (mode === 'compare') {
        expect(opts.ignoreAllWhitespace).toBe(false);
        expect(opts.ignoreLeadingTrailingWhitespace).toBe(false);
      } else if (mode === 'ignore-trim') {
        expect(opts.ignoreAllWhitespace).toBe(false);
        expect(opts.ignoreLeadingTrailingWhitespace).toBe(true);
      } else {
        expect(opts.ignoreAllWhitespace).toBe(true);
        expect(opts.ignoreLeadingTrailingWhitespace).toBe(false);
      }
    }
  });

  it('verifies whitespaceMode + ignoreLineEndings + ignoreBlankLines + ignoreCase combinations with areTextsEqual', () => {
    const trimDiffA = '  const x = 1;  ';
    const trimDiffB = 'const x = 1;';
    const innerSpaceA = 'const x = 1;';
    const innerSpaceB = 'const   x=1;';
    const caseDiffA = 'Hello World';
    const caseDiffB = 'hello world';
    const crlfBlankA = 'a\r\n\r\nb';
    const crlfBlankB = 'a\nb';

    // Mode: compare (strict)
    const strictOpts = buildNormalizeOptions(
      sanitizeSettings({
        ...DEFAULT_SETTINGS,
        compare: {
          ...DEFAULT_SETTINGS.compare,
          whitespaceMode: 'compare',
          ignoreLineEndings: false,
          ignoreBlankLines: false,
          ignoreCase: false,
        },
      })
    );
    expect(areTextsEqual(trimDiffA, trimDiffB, strictOpts)).toBe(false);
    expect(areTextsEqual(innerSpaceA, innerSpaceB, strictOpts)).toBe(false);
    expect(areTextsEqual(caseDiffA, caseDiffB, strictOpts)).toBe(false);
    expect(areTextsEqual(crlfBlankA, crlfBlankB, strictOpts)).toBe(false);

    // Mode: ignore-trim
    const trimOpts = buildNormalizeOptions(
      sanitizeSettings({
        ...DEFAULT_SETTINGS,
        compare: { ...DEFAULT_SETTINGS.compare, whitespaceMode: 'ignore-trim' },
      })
    );
    expect(areTextsEqual(trimDiffA, trimDiffB, trimOpts)).toBe(true);
    expect(areTextsEqual(innerSpaceA, innerSpaceB, trimOpts)).toBe(false);

    // Mode: ignore-all + ignoreCase + ignoreBlankLines + ignoreLineEndings combined
    const relaxedOpts = buildNormalizeOptions(
      sanitizeSettings({
        ...DEFAULT_SETTINGS,
        compare: {
          ...DEFAULT_SETTINGS.compare,
          whitespaceMode: 'ignore-all',
          ignoreLineEndings: true,
          ignoreBlankLines: true,
          ignoreCase: true,
        },
      })
    );
    expect(areTextsEqual(trimDiffA, trimDiffB, relaxedOpts)).toBe(true);
    expect(areTextsEqual(innerSpaceA, innerSpaceB, relaxedOpts)).toBe(true);
    expect(areTextsEqual(caseDiffA, caseDiffB, relaxedOpts)).toBe(true);
    expect(areTextsEqual(crlfBlankA, crlfBlankB, relaxedOpts)).toBe(true);
    // Still detects actual semantic text difference
    expect(areTextsEqual('const x = 1;', 'const x = 2;', relaxedOpts)).toBe(false);
  });

  it('keeps toolbar whitespace toggle consistent with all 3 whitespaceMode values', () => {
    expect(isWhitespaceIgnoredInToolbar(sanitizeSettings({ compare: { whitespaceMode: 'compare' } }))).toBe(false);
    expect(isWhitespaceIgnoredInToolbar(sanitizeSettings({ compare: { whitespaceMode: 'ignore-trim' } }))).toBe(true);
    expect(isWhitespaceIgnoredInToolbar(sanitizeSettings({ compare: { whitespaceMode: 'ignore-all' } }))).toBe(true);

    expect(toggleToolbarWhitespaceMode('compare')).toBe('ignore-trim');
    expect(toggleToolbarWhitespaceMode('ignore-trim')).toBe('compare');
    expect(toggleToolbarWhitespaceMode('ignore-all')).toBe('compare');
  });

  it('maps settings to Monaco DiffEditor options without losing critical invariants', () => {
    const settings = sanitizeSettings({
      compare: {
        whitespaceMode: 'compare',
        showMovedBlocks: true,
        renderSideBySide: false,
      },
      editor: {
        renderWhitespace: 'all',
        wordWrap: 'on',
        tabSize: 4,
        minimap: false,
      },
    });

    const monacoOpts = buildMonacoDiffOptions(settings, {
      leftReadOnly: true,
      rightReadOnly: false,
      fontSize: 15,
      lineHeight: 22,
    });

    expect(monacoOpts.originalEditable).toBe(false);
    expect(monacoOpts.readOnly).toBe(false);
    expect(monacoOpts.renderSideBySide).toBe(false);
    expect(monacoOpts.ignoreTrimWhitespace).toBe(false);
    expect(monacoOpts.renderWhitespace).toBe('all');
    expect(monacoOpts.wordWrap).toBe('on');
    expect(monacoOpts.tabSize).toBe(4);
    expect(monacoOpts.minimap.enabled).toBe(false);
    expect(monacoOpts.experimental.showMoves).toBe(true);
    expect(monacoOpts.fontSize).toBe(15);
    expect(monacoOpts.lineHeight).toBe(22);

    // Critical UX invariants must never be broken by any user setting
    expect(monacoOpts.useInlineViewWhenSpaceIsLimited).toBe(false);
    expect(monacoOpts.renderValidationDecorations).toBe('off');
    expect(monacoOpts.fontLigatures).toBe(false);
  });

  it('maps folder settings consistently to Web & Rust compare config', () => {
    const contentCfg = buildFolderCompareConfig(
      sanitizeSettings({ folder: { compareMethod: 'content', respectGitIgnore: true, ignorePatterns: [' .git ', '.git'] } })
    );
    expect(contentCfg).toEqual({
      fastMetadataMode: false,
      respectGitIgnore: true,
      ignorePatterns: ['.git'],
    });

    const fastCfg = buildFolderCompareConfig(
      sanitizeSettings({ folder: { compareMethod: 'fast-metadata', respectGitIgnore: false, ignorePatterns: ['dist'] } })
    );
    expect(fastCfg).toEqual({
      fastMetadataMode: true,
      respectGitIgnore: false,
      ignorePatterns: ['dist'],
    });
  });

  it('normalizes and deduplicates GitHub plugin repo URLs safely', () => {
    expect(normalizeGithubRepoUrl('mahorobalab/metamerge-plugin-xlsx')).toBe(
      'https://github.com/mahorobalab/metamerge-plugin-xlsx'
    );
    expect(normalizeGithubRepoUrl('https://github.com/mahorobalab/demo.git/')).toBe(
      'https://github.com/mahorobalab/demo'
    );
    expect(normalizeGithubRepoUrl('http://evil.example.com/a/b')).toBeNull();
    expect(normalizeGithubRepoUrl('not a repo')).toBeNull();

    const sanitized = sanitizeSettings({
      plugins: {
        enabled: true,
        localDir: '  D:\\plugins  ',
        disabledPluginIds: ['zero:a.py', 'zero:a.py', ''],
        githubRepos: [
          { url: 'mahorobalab/sample', enabled: true },
          { url: 'https://github.com/mahorobalab/sample.git', enabled: false },
          { url: 'invalid-url', enabled: true },
        ],
      },
    });
    expect(sanitized.plugins.localDir).toBe('D:\\plugins');
    expect(sanitized.plugins.disabledPluginIds).toEqual(['zero:a.py']);
    expect(sanitized.plugins.githubRepos).toEqual([
      { url: 'https://github.com/mahorobalab/sample', enabled: true },
    ]);
  });
});
