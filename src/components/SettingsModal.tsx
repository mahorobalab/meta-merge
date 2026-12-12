import React, { useState, useRef } from 'react';
import {
  Settings,
  X,
  SlidersHorizontal,
  FolderGit2,
  Filter,
  Puzzle,
  Code2,
  RotateCcw,
  Download,
  Upload,
  Sun,
  Moon,
  Plus,
  Trash2,
  FolderOpen,
  RefreshCw,
  ExternalLink,
} from 'lucide-react';
import {
  exportSettingsJson,
  importSettingsJson,
  normalizeGithubRepoUrl,
  sanitizeIgnorePatterns,
  OFFICIAL_PLUGIN_REGISTRY_URL,
  type MetaMergeSettings,
  type WhitespaceMode,
  type FolderCompareMethod,
  type RenderWhitespaceOption,
  type WordWrapOption,
  type TabSizeOption,
} from '../utils/settingsStorage';
import { exportFileWithPicker } from '../core/fileStorage';
import { openDirectoryPathWithTauri } from '../core/directoryScanner';
import { isTauriRuntime } from '../core/platform';
import {
  discoverNativePlugins,
  getDefaultPluginsDir,
  openNativePluginsFolder,
  type DiscoveredPlugin,
} from '../core/pluginClient';
import './SettingsModal.css';

type SettingsSection =
  | 'general'
  | 'compareGeneral'
  | 'compareFolder'
  | 'comparePrediff'
  | 'editor'
  | 'plugins';

export interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  locale: string;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  settings: MetaMergeSettings;
  onUpdateGeneral: (patch: Partial<MetaMergeSettings['general']>) => void;
  onUpdateCompare: (patch: Partial<MetaMergeSettings['compare']>) => void;
  onUpdateFolder: (patch: Partial<MetaMergeSettings['folder']>) => void;
  onUpdatePrediff: (patch: Partial<MetaMergeSettings['prediff']>) => void;
  onUpdatePlugins: (patch: Partial<MetaMergeSettings['plugins']>) => void;
  onUpdateEditor: (patch: Partial<MetaMergeSettings['editor']>) => void;
  onReplaceSettings: (next: MetaMergeSettings) => void;
  onResetSettings: () => void;
  showToast: (message: string, type?: 'success' | 'warning' | 'error' | 'info') => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  locale,
  theme,
  onToggleTheme,
  settings,
  onUpdateGeneral,
  onUpdateCompare,
  onUpdateFolder,
  onUpdatePrediff,
  onUpdatePlugins,
  onUpdateEditor,
  onReplaceSettings,
  onResetSettings,
  showToast,
}) => {
  const [activeSection, setActiveSection] = useState<SettingsSection>('compareGeneral');
  const [patternsDraft, setPatternsDraft] = useState<string>(() => settings.folder.ignorePatterns.join('\n'));
  const [discoveredPlugins, setDiscoveredPlugins] = useState<DiscoveredPlugin[]>([]);
  const [defaultPluginsDir, setDefaultPluginsDir] = useState<string>('');
  const [githubInput, setGithubInput] = useState<string>('');
  const [isScanningPlugins, setIsScanningPlugins] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const isJa = locale === 'ja';
  const isDesktop = isTauriRuntime();

  const handleScanPlugins = async (dirOverride?: string) => {
    if (!isDesktop) return;
    setIsScanningPlugins(true);
    try {
      const defDir = defaultPluginsDir || (await getDefaultPluginsDir());
      if (defDir && !defaultPluginsDir) setDefaultPluginsDir(defDir);
      const list = await discoverNativePlugins(dirOverride ?? settings.plugins.localDir);
      setDiscoveredPlugins(list);
    } catch (err: any) {
      showToast(err?.message || 'Failed to scan plugins', 'error');
    } finally {
      setIsScanningPlugins(false);
    }
  };

  if (!isOpen) return null;

  const handlePatternsBlur = () => {
    const parsed = sanitizeIgnorePatterns(patternsDraft.split(/\r?\n/));
    onUpdateFolder({ ignorePatterns: parsed });
    setPatternsDraft(parsed.join('\n'));
  };

  const handleReset = () => {
    onResetSettings();
    showToast(isJa ? '設定を初期値に戻しました' : 'Settings reset to defaults', 'info');
  };

  const handleExport = async () => {
    const json = exportSettingsJson(settings);
    const result = await exportFileWithPicker(json, 'metamerge-settings.json', {
      description: 'MetaMerge Settings JSON',
      mimeType: 'application/json;charset=utf-8',
      extension: '.json',
    });
    if (!result.canceled) {
      showToast(isJa ? `設定をエクスポートしました: ${result.fileName}` : `Exported settings: ${result.fileName}`, 'success');
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const text = await file.text();
    const res = importSettingsJson(text);
    if (res.ok) {
      onReplaceSettings(res.settings);
      setPatternsDraft(res.settings.folder.ignorePatterns.join('\n'));
      showToast(isJa ? '設定をインポートしました' : 'Settings imported successfully', 'success');
    } else {
      showToast(isJa ? `インポート失敗: ${res.error}` : `Import failed: ${res.error}`, 'error');
    }
  };

  return (
    <div className="settings-modal-overlay" onClick={onClose}>
      <div className="settings-modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          style={{ display: 'none' }}
          onChange={handleImportFile}
        />

        {/* Header */}
        <div className="settings-modal-header">
          <div className="settings-modal-title">
            <Settings size={18} />
            <span>{isJa ? '設定 (Options)' : 'Settings'}</span>
          </div>
          <button className="settings-close-btn" onClick={onClose} title={isJa ? '閉じる' : 'Close'}>
            <X size={18} />
          </button>
        </div>

        {/* 2-pane body */}
        <div className="settings-modal-body">
          <aside className="settings-sidebar">
            <button
              className={`settings-nav-item ${activeSection === 'general' ? 'active' : ''}`}
              onClick={() => setActiveSection('general')}
            >
              <Settings size={15} />
              <span>{isJa ? '一般' : 'General'}</span>
            </button>
            <button
              className={`settings-nav-item ${activeSection === 'compareGeneral' ? 'active' : ''}`}
              onClick={() => setActiveSection('compareGeneral')}
            >
              <SlidersHorizontal size={15} />
              <span>{isJa ? '比較 ＞ 一般' : 'Compare › General'}</span>
            </button>
            <button
              className={`settings-nav-item ${activeSection === 'compareFolder' ? 'active' : ''}`}
              onClick={() => {
                setPatternsDraft(settings.folder.ignorePatterns.join('\n'));
                setActiveSection('compareFolder');
              }}
            >
              <FolderGit2 size={15} />
              <span>{isJa ? '比較 ＞ フォルダー' : 'Compare › Folder'}</span>
            </button>
            <button
              className={`settings-nav-item ${activeSection === 'comparePrediff' ? 'active' : ''}`}
              onClick={() => setActiveSection('comparePrediff')}
            >
              <Filter size={15} />
              <span>{isJa ? '比較 ＞ 前処理' : 'Compare › Prediff'}</span>
            </button>
            <button
              className={`settings-nav-item ${activeSection === 'editor' ? 'active' : ''}`}
              onClick={() => setActiveSection('editor')}
            >
              <Code2 size={15} />
              <span>{isJa ? 'エディター' : 'Editor'}</span>
            </button>
            <button
              className={`settings-nav-item ${activeSection === 'plugins' ? 'active' : ''}`}
              onClick={() => {
                setActiveSection('plugins');
                void handleScanPlugins();
              }}
            >
              <Puzzle size={15} />
              <span>{isJa ? 'プラグイン' : 'Plugins'}</span>
            </button>
          </aside>

          <section className="settings-content">
            {activeSection === 'general' && (
              <div className="settings-panel">
                <h3>{isJa ? '一般設定' : 'General'}</h3>

                <div className="settings-group">
                  <div className="settings-row">
                    <div>
                      <div className="settings-label">{isJa ? '外観テーマ' : 'Appearance Theme'}</div>
                      <div className="settings-desc">
                        {isJa ? 'ライト／ダークモードを切り替えます' : 'Switch between Light and Dark theme'}
                      </div>
                    </div>
                    <button className="btn-secondary" onClick={onToggleTheme}>
                      {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
                      <span>{theme === 'dark' ? (isJa ? 'ライトに切替' : 'Switch to Light') : (isJa ? 'ダークに切替' : 'Switch to Dark')}</span>
                    </button>
                  </div>

                  <label className="settings-checkbox-row">
                    <input
                      type="checkbox"
                      checked={settings.general.autoRestoreSession}
                      onChange={(e) => onUpdateGeneral({ autoRestoreSession: e.target.checked })}
                    />
                    <div>
                      <div className="settings-label">{isJa ? '起動時に前回のセッションを復元' : 'Restore previous session on startup'}</div>
                      <div className="settings-desc">
                        {isJa ? '前回開いていたタブや比較状態を自動復元します' : 'Automatically restore tabs and workspace state'}
                      </div>
                    </div>
                  </label>
                </div>
              </div>
            )}

            {activeSection === 'compareGeneral' && (
              <div className="settings-panel">
                <h3>{isJa ? '比較 ＞ 一般' : 'Compare › General'}</h3>

                <div className="settings-group">
                  <div className="settings-group-title">{isJa ? '空白の扱い' : 'Whitespace'}</div>
                  {(
                    [
                      {
                        value: 'compare',
                        label: isJa ? '比較する（厳密）' : 'Compare (strict)',
                        desc: isJa ? 'すべてのスペース・タブの違いを差分として検出します' : 'Treat all spaces and tabs as differences',
                      },
                      {
                        value: 'ignore-trim',
                        label: isJa ? '行頭・行末の空白を無視（デフォルト）' : 'Ignore leading/trailing whitespace (default)',
                        desc: isJa ? 'インデントや末尾スペースの違いを無視します' : 'Ignore indentation and trailing spaces',
                      },
                      {
                        value: 'ignore-all',
                        label: isJa ? 'すべての空白を無視' : 'Ignore all whitespace',
                        desc: isJa ? '行内のスペース・タブを含めすべての空白差を無視します' : 'Ignore all spaces and tabs everywhere on a line',
                      },
                    ] as Array<{ value: WhitespaceMode; label: string; desc: string }>
                  ).map((item) => (
                    <label key={item.value} className="settings-radio-row">
                      <input
                        type="radio"
                        name="whitespaceMode"
                        checked={settings.compare.whitespaceMode === item.value}
                        onChange={() => onUpdateCompare({ whitespaceMode: item.value })}
                      />
                      <div>
                        <div className="settings-label">{item.label}</div>
                        <div className="settings-desc">{item.desc}</div>
                      </div>
                    </label>
                  ))}
                </div>

                <div className="settings-group">
                  <label className="settings-checkbox-row">
                    <input
                      type="checkbox"
                      checked={settings.compare.ignoreLineEndings}
                      onChange={(e) => onUpdateCompare({ ignoreLineEndings: e.target.checked })}
                    />
                    <div>
                      <div className="settings-label">{isJa ? '改行文字の違いを無視する (CRLF / LF / CR)' : 'Ignore line ending differences (CRLF / LF / CR)'}</div>
                    </div>
                  </label>

                  <label className="settings-checkbox-row">
                    <input
                      type="checkbox"
                      checked={settings.compare.ignoreBlankLines}
                      onChange={(e) => onUpdateCompare({ ignoreBlankLines: e.target.checked })}
                    />
                    <div>
                      <div className="settings-label">{isJa ? '空行を無視する' : 'Ignore blank lines'}</div>
                    </div>
                  </label>

                  <label className="settings-checkbox-row">
                    <input
                      type="checkbox"
                      checked={settings.compare.ignoreCase}
                      onChange={(e) => onUpdateCompare({ ignoreCase: e.target.checked })}
                    />
                    <div>
                      <div className="settings-label">{isJa ? '大文字と小文字を区別しない' : 'Ignore case differences'}</div>
                    </div>
                  </label>

                  <label className="settings-checkbox-row">
                    <input
                      type="checkbox"
                      checked={settings.compare.showMovedBlocks}
                      onChange={(e) => onUpdateCompare({ showMovedBlocks: e.target.checked })}
                    />
                    <div>
                      <div className="settings-label">{isJa ? '移動ブロック検出を有効にする' : 'Enable moved block detection'}</div>
                      <div className="settings-desc">
                        {isJa ? '移動されたコードブロックを Monaco Diff で検出してハイライトします' : 'Detect and highlight moved code blocks in the diff editor'}
                      </div>
                    </div>
                  </label>

                  <label className="settings-checkbox-row">
                    <input
                      type="checkbox"
                      checked={settings.compare.renderSideBySide}
                      onChange={(e) => onUpdateCompare({ renderSideBySide: e.target.checked })}
                    />
                    <div>
                      <div className="settings-label">{isJa ? '左右分割（Side-by-Side）表示' : 'Side-by-Side view'}</div>
                    </div>
                  </label>
                </div>
              </div>
            )}

            {activeSection === 'compareFolder' && (
              <div className="settings-panel">
                <h3>{isJa ? '比較 ＞ フォルダー' : 'Compare › Folder'}</h3>

                <div className="settings-group">
                  <div className="settings-group-title">{isJa ? '比較方式' : 'Comparison Method'}</div>
                  {(
                    [
                      {
                        value: 'content',
                        label: isJa ? '内容比較（多段階ショートサーキット + BLAKE3）' : 'Full Content (Multi-stage short-circuit + BLAKE3)',
                        desc: isJa ? 'サイズ→先頭8KB→BLAKE3の順で高精度かつ高速に比較します' : 'Fast and accurate: Size → First 8KB → Streaming BLAKE3',
                      },
                      {
                        value: 'fast-metadata',
                        label: isJa ? '超高速（ファイルサイズ＋更新日時のみ）' : 'Ultra-Fast (File size + modified time only)',
                        desc: isJa ? '中身を読まずメタデータのみで判定します（巨大フォルダ向け）' : 'Compares metadata without reading file contents',
                      },
                    ] as Array<{ value: FolderCompareMethod; label: string; desc: string }>
                  ).map((item) => (
                    <label key={item.value} className="settings-radio-row">
                      <input
                        type="radio"
                        name="folderCompareMethod"
                        checked={settings.folder.compareMethod === item.value}
                        onChange={() => onUpdateFolder({ compareMethod: item.value })}
                      />
                      <div>
                        <div className="settings-label">{item.label}</div>
                        <div className="settings-desc">{item.desc}</div>
                      </div>
                    </label>
                  ))}
                </div>

                <div className="settings-group">
                  <label className="settings-checkbox-row">
                    <input
                      type="checkbox"
                      checked={settings.folder.respectGitIgnore}
                      onChange={(e) => onUpdateFolder({ respectGitIgnore: e.target.checked })}
                    />
                    <div>
                      <div className="settings-label">{isJa ? '.gitignore を尊重して除外する' : 'Respect .gitignore rules'}</div>
                    </div>
                  </label>

                  <div className="settings-textarea-field">
                    <label className="settings-label" htmlFor="metamerge-ignore-patterns">
                      {isJa ? '除外パターン（1行につき1パターン）' : 'Ignore Patterns (one per line)'}
                    </label>
                    <textarea
                      id="metamerge-ignore-patterns"
                      rows={6}
                      value={patternsDraft}
                      onChange={(e) => setPatternsDraft(e.target.value)}
                      onBlur={handlePatternsBlur}
                      placeholder={'.git\nnode_modules\ntarget\ndist'}
                    />
                  </div>
                </div>
              </div>
            )}

            {activeSection === 'comparePrediff' && (
              <div className="settings-panel">
                <h3>{isJa ? '比較 ＞ 前処理フィルター (PREDIFF)' : 'Compare › Pre-diff Filters'}</h3>

                <div className="settings-group">
                  <label className="settings-checkbox-row">
                    <input
                      type="checkbox"
                      checked={settings.prediff.ignoreCommentsC}
                      onChange={(e) => onUpdatePrediff({ ignoreCommentsC: e.target.checked })}
                    />
                    <div>
                      <div className="settings-label">{isJa ? 'C / JS / TS / PHP のコメントを無視 (//, /* */)' : 'Ignore C-style comments (//, /* */)'}</div>
                      <div className="settings-desc">
                        {isJa ? '文字列リテラル内のURL等は保持したままコメントのみ除外します' : 'Strips comments while preserving string literals'}
                      </div>
                    </div>
                  </label>

                  <label className="settings-checkbox-row">
                    <input
                      type="checkbox"
                      checked={settings.prediff.ignoreLeadingLineNumbers}
                      onChange={(e) => onUpdatePrediff({ ignoreLeadingLineNumbers: e.target.checked })}
                    />
                    <div>
                      <div className="settings-label">{isJa ? '行頭の行番号を無視 (IgnoreLeadingLineNumbers)' : 'Ignore leading line numbers'}</div>
                    </div>
                  </label>
                </div>

                <div className="settings-group">
                  <div className="settings-input-field">
                    <label className="settings-label">{isJa ? '無視する文字位置・列 (1始まり 例: 1-10, 20)' : 'Ignore character columns (1-based, e.g. 1-10, 20)'}</label>
                    <input
                      type="text"
                      className="settings-text-input"
                      value={settings.prediff.ignoreColumnsSpec}
                      onChange={(e) => onUpdatePrediff({ ignoreColumnsSpec: e.target.value })}
                      placeholder="1-10, 20-25"
                    />
                  </div>

                  <div className="settings-input-field">
                    <label className="settings-label">{isJa ? 'CSV 無視フィールド番号 (1始まり 例: 1, 3)' : 'Ignore CSV fields (1-based, e.g. 1, 3)'}</label>
                    <input
                      type="text"
                      className="settings-text-input"
                      value={settings.prediff.ignoreFieldsCommaSpec}
                      onChange={(e) => onUpdatePrediff({ ignoreFieldsCommaSpec: e.target.value })}
                      placeholder="1, 3"
                    />
                  </div>

                  <div className="settings-input-field">
                    <label className="settings-label">{isJa ? 'TSV 無視フィールド番号 (1始まり 例: 2)' : 'Ignore TSV fields (1-based, e.g. 2)'}</label>
                    <input
                      type="text"
                      className="settings-text-input"
                      value={settings.prediff.ignoreFieldsTabSpec}
                      onChange={(e) => onUpdatePrediff({ ignoreFieldsTabSpec: e.target.value })}
                      placeholder="2"
                    />
                  </div>
                </div>

                <div className="settings-group">
                  <div className="settings-row">
                    <div className="settings-group-title">{isJa ? '正規表現置換フィルター (PrediffLineFilter)' : 'Regex Replace Filters'}</div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        className="btn-secondary"
                        style={{ padding: '2px 8px', fontSize: '0.72rem' }}
                        onClick={() =>
                          onUpdatePrediff({
                            regexReplaceRules: [
                              ...settings.prediff.regexReplaceRules,
                              {
                                enabled: true,
                                pattern: '\\d{4}-\\d{2}-\\d{2}[T ]\\d{2}:\\d{2}:\\d{2}(?:\\.\\d+)?(?:Z|[+-]\\d{2}:?\\d{2})?',
                                replacement: '<TIMESTAMP>',
                              },
                            ],
                          })
                        }
                      >
                        <Plus size={12} /> {isJa ? 'ISO日時' : 'ISO Date'}
                      </button>
                      <button
                        className="btn-secondary"
                        style={{ padding: '2px 8px', fontSize: '0.72rem' }}
                        onClick={() =>
                          onUpdatePrediff({
                            regexReplaceRules: [
                              ...settings.prediff.regexReplaceRules,
                              {
                                enabled: true,
                                pattern: '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}',
                                replacement: '<UUID>',
                              },
                            ],
                          })
                        }
                      >
                        <Plus size={12} /> UUID
                      </button>
                      <button
                        className="btn-secondary"
                        style={{ padding: '2px 8px', fontSize: '0.72rem' }}
                        onClick={() =>
                          onUpdatePrediff({
                            regexReplaceRules: [
                              ...settings.prediff.regexReplaceRules,
                              { enabled: true, pattern: '', replacement: '' },
                            ],
                          })
                        }
                      >
                        <Plus size={12} /> {isJa ? '追加' : 'Add'}
                      </button>
                    </div>
                  </div>

                  {settings.prediff.regexReplaceRules.map((rule, idx) => (
                    <div key={idx} className="settings-regex-row">
                      <input
                        type="checkbox"
                        checked={rule.enabled}
                        onChange={(e) => {
                          const next = [...settings.prediff.regexReplaceRules];
                          next[idx] = { ...rule, enabled: e.target.checked };
                          onUpdatePrediff({ regexReplaceRules: next });
                        }}
                      />
                      <input
                        type="text"
                        className="settings-text-input"
                        value={rule.pattern}
                        placeholder={isJa ? '正規表現パターン' : 'Regex pattern'}
                        onChange={(e) => {
                          const next = [...settings.prediff.regexReplaceRules];
                          next[idx] = { ...rule, pattern: e.target.value };
                          onUpdatePrediff({ regexReplaceRules: next });
                        }}
                      />
                      <input
                        type="text"
                        className="settings-text-input"
                        style={{ maxWidth: 130 }}
                        value={rule.replacement}
                        placeholder={isJa ? '置換後' : 'Replace'}
                        onChange={(e) => {
                          const next = [...settings.prediff.regexReplaceRules];
                          next[idx] = { ...rule, replacement: e.target.value };
                          onUpdatePrediff({ regexReplaceRules: next });
                        }}
                      />
                      <button
                        className="settings-close-btn"
                        title={isJa ? '削除' : 'Remove'}
                        onClick={() => {
                          const next = settings.prediff.regexReplaceRules.filter((_, i) => i !== idx);
                          onUpdatePrediff({ regexReplaceRules: next });
                        }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {activeSection === 'editor' && (
              <div className="settings-panel">
                <h3>{isJa ? 'エディター設定' : 'Editor'}</h3>

                <div className="settings-group">
                  <div className="settings-row">
                    <div>
                      <div className="settings-label">{isJa ? '空白文字の可視化' : 'Render Whitespace'}</div>
                      <div className="settings-desc">
                        {isJa ? 'スペースやタブを記号で表示します' : 'Visualize spaces and tabs in the editor'}
                      </div>
                    </div>
                    <select
                      className="settings-select"
                      value={settings.editor.renderWhitespace}
                      onChange={(e) => onUpdateEditor({ renderWhitespace: e.target.value as RenderWhitespaceOption })}
                    >
                      <option value="none">{isJa ? '表示しない' : 'None'}</option>
                      <option value="selection">{isJa ? '選択範囲のみ' : 'Selection'}</option>
                      <option value="boundary">{isJa ? '行頭・行末のみ' : 'Boundary'}</option>
                      <option value="all">{isJa ? 'すべて表示' : 'All'}</option>
                    </select>
                  </div>

                  <div className="settings-row">
                    <div>
                      <div className="settings-label">{isJa ? '行の折り返し (Word Wrap)' : 'Word Wrap'}</div>
                    </div>
                    <select
                      className="settings-select"
                      value={settings.editor.wordWrap}
                      onChange={(e) => onUpdateEditor({ wordWrap: e.target.value as WordWrapOption })}
                    >
                      <option value="off">{isJa ? '折り返さない' : 'Off'}</option>
                      <option value="on">{isJa ? 'ウィンドウ幅で折り返す' : 'On'}</option>
                    </select>
                  </div>

                  <div className="settings-row">
                    <div>
                      <div className="settings-label">{isJa ? 'タブ幅' : 'Tab Size'}</div>
                    </div>
                    <select
                      className="settings-select"
                      value={settings.editor.tabSize}
                      onChange={(e) => onUpdateEditor({ tabSize: Number(e.target.value) as TabSizeOption })}
                    >
                      <option value={2}>2</option>
                      <option value={4}>4</option>
                      <option value={8}>8</option>
                    </select>
                  </div>

                  <label className="settings-checkbox-row">
                    <input
                      type="checkbox"
                      checked={settings.editor.minimap}
                      onChange={(e) => onUpdateEditor({ minimap: e.target.checked })}
                    />
                    <div>
                      <div className="settings-label">{isJa ? 'ミニマップを表示' : 'Show Minimap'}</div>
                    </div>
                  </label>
                </div>
              </div>
            )}

            {activeSection === 'plugins' && (
              <div className="settings-panel">
                <h3>{isJa ? 'プラグイン (CLI / スクリプト)' : 'Plugins (CLI / Scripts)'}</h3>

                <div className="settings-group">
                  <label className="settings-checkbox-row">
                    <input
                      type="checkbox"
                      checked={settings.plugins.enabled}
                      onChange={(e) => onUpdatePlugins({ enabled: e.target.checked })}
                    />
                    <div>
                      <div className="settings-label">{isJa ? '外部プラグインを有効にする' : 'Enable external plugins'}</div>
                      <div className="settings-desc">
                        {isJa
                          ? 'plugin.json（推奨）またはゼロコンフィグ規約（unpack-*.py / prediff-*.js / script-*.ps1）で自動認識します'
                          : 'Discovers plugin.json manifests or zero-config scripts (unpack-*.py, prediff-*.js, script-*.ps1)'}
                      </div>
                    </div>
                  </label>
                </div>

                {!isDesktop && (
                  <div className="settings-notice-box">
                    {isJa
                      ? '外部 CLI / スクリプトプラグインの実行は Tauri デスクトップ版で利用できます（Web 版ではビルトインのエディタースクリプト＆前処理フィルターが利用可能です）。'
                      : 'External CLI/script plugins run in the Tauri Desktop app (built-in Editor Scripts & Pre-diff Filters work on Web).'}
                  </div>
                )}

                <div className="settings-group">
                  <div className="settings-group-title">{isJa ? '① ローカルプラグインフォルダ' : '1. Local Plugins Directory'}</div>
                  <div className="settings-regex-row">
                    <input
                      type="text"
                      className="settings-text-input"
                      value={settings.plugins.localDir}
                      placeholder={defaultPluginsDir || (isJa ? '既定フォルダ (自動設定)' : 'Default plugins folder')}
                      onChange={(e) => onUpdatePlugins({ localDir: e.target.value })}
                    />
                    {isDesktop && (
                      <>
                        <button
                          className="btn-secondary"
                          style={{ whiteSpace: 'nowrap' }}
                          onClick={async () => {
                            const picked = await openDirectoryPathWithTauri();
                            if (picked) {
                              onUpdatePlugins({ localDir: picked });
                              await handleScanPlugins(picked);
                            }
                          }}
                        >
                          {isJa ? '選択' : 'Browse'}
                        </button>
                        <button
                          className="btn-secondary"
                          title={isJa ? 'フォルダを開く' : 'Open folder'}
                          onClick={() => void openNativePluginsFolder(settings.plugins.localDir)}
                        >
                          <FolderOpen size={14} />
                        </button>
                        <button
                          className="btn-secondary"
                          title={isJa ? '再スキャン' : 'Rescan'}
                          disabled={isScanningPlugins}
                          onClick={() => void handleScanPlugins()}
                        >
                          <RefreshCw size={14} />
                        </button>
                      </>
                    )}
                  </div>

                  {isDesktop && (
                    <div className="settings-plugin-list">
                      {discoveredPlugins.length === 0 ? (
                        <div className="settings-desc">
                          {isJa
                            ? '検出されたプラグインはありません。フォルダを開いて unpack-xlsx.py 等を配置して「再スキャン」を押してください。'
                            : 'No plugins detected yet. Place scripts or plugin.json folders in the directory and click Rescan.'}
                        </div>
                      ) : (
                        discoveredPlugins.map((plugin) => {
                          const isDisabled = settings.plugins.disabledPluginIds.includes(plugin.id);
                          return (
                            <label key={plugin.id} className="settings-plugin-item">
                              <input
                                type="checkbox"
                                checked={!isDisabled}
                                onChange={(e) => {
                                  const next = e.target.checked
                                    ? settings.plugins.disabledPluginIds.filter((id) => id !== plugin.id)
                                    : [...settings.plugins.disabledPluginIds, plugin.id];
                                  onUpdatePlugins({ disabledPluginIds: next });
                                }}
                              />
                              <div style={{ flex: 1 }}>
                                <div className="settings-label">
                                  {plugin.name}{' '}
                                  <span className="settings-badge">{plugin.kind}</span>{' '}
                                  <span className="settings-badge">{plugin.source}</span>
                                </div>
                                <div className="settings-desc">
                                  {plugin.description}
                                  {plugin.extensions.length > 0 ? ` [${plugin.extensions.join(', ')}]` : ''}
                                </div>
                              </div>
                            </label>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>

                <div className="settings-group">
                  <div className="settings-group-title">{isJa ? '② GitHub プラグイン／公式ストア登録' : '2. GitHub Plugin & Registry Repositories'}</div>
                  <div className="settings-desc">
                    {isJa
                      ? '単体プラグイン（plugin.json）または公式ストア形式（registry.json）の GitHub リポジトリを登録できます。既定の公式レジストリは Zero-Server 原則のため初期状態 OFF です。'
                      : 'Register single plugin repos (plugin.json) or registry catalogs (registry.json). The official registry is disabled by default to preserve Zero-Server.'}
                  </div>
                  <div className="settings-regex-row">
                    <input
                      type="text"
                      className="settings-text-input"
                      value={githubInput}
                      placeholder="owner/repo or https://github.com/owner/repo"
                      onChange={(e) => setGithubInput(e.target.value)}
                    />
                    <button
                      className="btn-secondary"
                      style={{ whiteSpace: 'nowrap' }}
                      onClick={() => {
                        const normalized = normalizeGithubRepoUrl(githubInput);
                        if (!normalized) {
                          showToast(
                            isJa
                              ? '有効な GitHub URL または owner/repo 形式で入力してください'
                              : 'Enter a valid GitHub URL or owner/repo',
                            'warning'
                          );
                          return;
                        }
                        onUpdatePlugins({
                          githubRepos: [...settings.plugins.githubRepos, { url: normalized, enabled: true }],
                        });
                        setGithubInput('');
                      }}
                    >
                      <Plus size={13} /> {isJa ? '追加' : 'Add'}
                    </button>
                  </div>

                  {settings.plugins.githubRepos.map((repo, idx) => (
                    <div key={repo.url} className="settings-regex-row">
                      <input
                        type="checkbox"
                        checked={repo.enabled}
                        onChange={(e) => {
                          const next = [...settings.plugins.githubRepos];
                          next[idx] = { ...repo, enabled: e.target.checked };
                          onUpdatePlugins({ githubRepos: next });
                        }}
                      />
                      <span className="settings-label" style={{ flex: 1, fontSize: '0.8rem', display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <span>{repo.url}</span>
                        {repo.url.toLowerCase() === OFFICIAL_PLUGIN_REGISTRY_URL.toLowerCase() && (
                          <span className="settings-badge">{isJa ? '公式レジストリ' : 'Official Registry'}</span>
                        )}
                      </span>
                      <a
                        className="settings-close-btn"
                        href={repo.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={isJa ? 'GitHub で開く' : 'Open on GitHub'}
                      >
                        <ExternalLink size={14} />
                      </a>
                      <button
                        className="settings-close-btn"
                        title={isJa ? '削除' : 'Remove'}
                        onClick={() => {
                          onUpdatePlugins({
                            githubRepos: settings.plugins.githubRepos.filter((_, i) => i !== idx),
                          });
                        }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        </div>

        {/* Footer */}
        <div className="settings-modal-footer">
          <div className="settings-footer-left">
            <button className="btn-secondary" onClick={handleReset}>
              <RotateCcw size={13} />
              <span>{isJa ? '初期設定に戻す' : 'Reset Defaults'}</span>
            </button>
            <button className="btn-secondary" onClick={handleExport}>
              <Download size={13} />
              <span>{isJa ? 'エクスポート' : 'Export'}</span>
            </button>
            <button className="btn-secondary" onClick={() => fileInputRef.current?.click()}>
              <Upload size={13} />
              <span>{isJa ? 'インポート' : 'Import'}</span>
            </button>
          </div>
          <button className="btn-primary" onClick={onClose}>
            {isJa ? '閉じる' : 'Close'}
          </button>
        </div>
      </div>
    </div>
  );
};
