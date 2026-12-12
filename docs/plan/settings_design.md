# MetaMerge 設定画面（Options）設計計画書

- **作成日**: 2026-12-12
- **関連計画**: [metamerge_rebrand_and_roadmap.md](./metamerge_rebrand_and_roadmap.md)
- **目的**: WinMerge のオプション体系を網羅的に棚卸ししたうえで、現代のクロスプラットフォーム（Desktop / Web / VS Code）およびセマンティック比較に適した **MetaMerge 設定画面** を設計する。

---

## 1. 設計方針

1. **既存デフォルト挙動の維持**:
   - 現行の MetaMerge デフォルト（`空白無視: ON` / `改行無視: ON` / `左右分割: ON` / `ライトテーマ` 等）は変更せず、ツールバーと設定画面を完全同期させる。
2. **WinMerge の「使える設定」を厳選し、レガシー負債は捨てる**:
   - WinMerge 2.16 のオプションツリー全体から、現代の開発者が実際に使う設定を取り込み、Win32 / レジストリ / COM 固有の項目はバッサリ切り捨てる。
3. **将来の Phase 3（セマンティック比較・テーブル・プラグイン）の受け皿にする**:
   - 左カテゴリツリー＋右設定ペインのモダンな 2 ペインモーダル構成とし、将来の「テーブル」「セマンティック比較」「プラグイン」タブをそのまま追加できる設計にする。
4. **設定の永続化とポータビリティ**:
   - `localStorage`（`metamerge_settings`）へバージョン付き JSON で永続化し、将来の設定エクスポート／インポートや `.metamerge.jsonc`（プロジェクト単位の sidecar 上書き）と統一されたスキーマにする。

---

## 2. WinMerge オプション全カテゴリの網羅棚卸し＆採否マトリクス

WinMerge 2.16 のオプション体系を全カテゴリ網羅し、MetaMerge での採否を整理する。

| WinMerge カテゴリ | 主な設定項目 | MetaMerge での扱い | 実装時期 |
| :--- | :--- | :--- | :--- |
| **一般 (General)** | 言語切替、テーマ、起動時の動作、Esc キーで閉じる、複数インスタンス | 言語・テーマ・起動時タブ／セッション復元を統合 | **Step 1 (MVP)** |
| **比較 > 一般 (Compare > General)** | 空白（比較する／変更を無視／すべて無視）、空行無視、大文字小文字無視、改行コード無視、ファイル末尾改行無視、移動ブロック検出、類似行マッチ、Diff アルゴリズム | 空白モード・空行無視・大文字小文字無視・改行無視・移動ブロック検出（Monaco `showMoves`）を採用 | **Step 1 (MVP)** |
| **比較 > フォルダー (Compare > Folder)** | 比較方式（フル内容／高速サイズ+日時／サイズのみ）、サブフォルダ含む、フィルター／除外パターン、`.gitignore` 準拠 | Rust エンジンの比較方式（多段階 BLAKE3 vs 高速メタデータ）・除外パターン編集・`.gitignore` 準拠を採用 | **Step 1 (MVP)** |
| **比較 > テーブル (Compare > Table)** | CSV / TSV 区切り文字、クォート文字、改行許可 | Phase 3b の **CSV / TSV / JSONL キー列突合比較** に発展させて採用 | **Step 3 (Phase 3b)** |
| **比較 > バイナリ / 画像 (Binary / Image)** | バイナリ判定、画像差分ハイライト色・透過度・表示モード | 画像差分ビューア（`ImageDiffViewer`）のデフォルト表示モード等として拡張可能 | **Step 2〜3** |
| **比較 > Web ページ (Webpage)** | URL 比較・スクレイピング設定 | 不要（スキップ） | 対象外 |
| **メッセージボックス (Messageboxes)** | 「同じファイルです」等の確認ダイアログ抑止 | モダンなトースト通知で代替済み（削除確認のみ必要に応じ設定化） | 対象外 / 最小化 |
| **エディター > 一般 (Editor > General)** | タブ幅、スペース挿入、自動インデント、行の折り返し（Word Wrap）、空白・タブ文字の可視化、行番号、ミニマップ、フォント／サイズ／行間 | Monaco Editor オプションへ直結させて採用（特に「空白文字の可視化」「折り返し」「タブ幅」「ミニマップ」は重要） | **Step 1 (MVP)** |
| **エディター > 比較/マージ** | 差分箇所のインラインハイライト、単語単位差分、保存時の確認 | 単語差分／マージ操作補助オプションとして整理 | **Step 2** |
| **エディター > シンタックス** | 拡張子ごとのシンタックス定義 | `languageDetector.ts` + Monaco 標準言語に委譲（必要時にカスタム拡張子マッピングを追加） | **Step 2** |
| **色 (Colors)** | ライト／ダーク配色、差分ハイライト色 | 既存のライト／ダークテーマ切替を統合（将来カスタムアクセント／配色プリセット拡張） | **Step 1 (テーマ) / Step 3 (詳細色)** |
| **文字コード (Codepage)** | デフォルト文字コード、自動判定（UTF-8 / Shift-JIS / EUC-JP 等） | 自動判定＋フォールバック文字コード選択を採用 | **Step 2** |
| **バックアップファイル (Backup)** | 保存前の `.bak` 自動作成 | 任意オプション（Tauri デスクトップ版での上書き前 `.bak` 生成）として将来検討 | **Step 2〜3** |
| **アーカイブサポート (Archive)** | 7-Zip DLL による圧縮ファイル内比較 | 将来的に Rust クレート（`zip` 等）または `unpack` プラグインで対応 | **Phase 3c** |
| **システム / シェル統合** | Windows エクスプローラー右クリック、外部エディタ、一時フォルダ | OS 依存が強い。CLI 起動（`metamerge <L> <R>`）で代替し、必要に応じてインストーラー側で対応 | 対象外 / Phase 4 |
| **（MetaMerge 独自）セマンティック比較** | JSON/YAML キー順無視、動的ノイズマスク（日時/UUID）、`.metamerge.jsonc` 読込 | Phase 3a で設定タブとして追加 | **Phase 3a** |
| **（MetaMerge 独自）プラグイン** | ローカルプラグインフォルダパス、GitHub リポジトリ URL 登録 | Phase 3c で設定タブとして追加 | **Phase 3c** |

---

## 3. MetaMerge 設定画面（Step 1 MVP）の UI 構成

`AboutModal` / `OpenDialog` と統一感のあるモダンな 2 ペインモーダル（ヘッダー右上の `⚙` ボタン、またはショートカット `Ctrl+,` で開閉）として設計する。

```text
+-------------------------------------------------------------------+
|  ⚙ 設定 (Settings)                                           [×] |
+-----------------------+-------------------------------------------+
| [一般]                |  比較 > 一般                              |
| [比較]                |  ---------------------------------------  |
|   ├ 一般              |  空白の扱い:                              |
|   └ フォルダー        |    ( ) 比較する                           |
| [エディター]          |    (●) 行頭・行末の空白を無視 [現行標準]  |
|                       |    ( ) すべての空白を無視                 |
| --- (Phase 3 予定) ---|                                           |
| [セマンティック]      |  [x] 改行コードの違いを無視 (CRLF / LF)   |
| [プラグイン]          |  [ ] 空行を無視する                       |
|                       |  [ ] 大文字・小文字を区別しない           |
|                       |  [ ] 移動ブロック検出を有効にする         |
+-----------------------+-------------------------------------------+
| [初期設定に戻す]  [エクスポート] [インポート]            [閉じる] |
+-------------------------------------------------------------------+
```

### Step 1（MVP）で実装する 4 カテゴリの具体項目

1. **一般 (`general`)**
   - テーマ: `ライト` / `ダーク`（ヘッダーのトグルと双方向同期）
   - 表示言語: `Auto` / 26 言語（ヘッダーの言語ドロップダウンと双方向同期）
   - セッション自動復元: `ON / OFF`
2. **比較 > 一般 (`compareGeneral`)**
   - 空白の扱い (`whitespaceMode`): `'compare'`（比較する） / `'ignore-trim'`（行頭・行末を無視・**現行デフォルト**） / `'ignore-all'`（すべて無視）
   - 改行コードの違いを無視 (`ignoreLineEndings`): `boolean`（**現行デフォルト `true`**）
   - 空行を無視 (`ignoreBlankLines`): `boolean`（デフォルト `false`）
   - 大文字・小文字を区別しない (`ignoreCase`): `boolean`（デフォルト `false`）
   - 移動ブロック検出 (`showMovedBlocks`): `boolean`（Monaco `experimental.showMoves`、デフォルト `false`）
   - デフォルト表示レイアウト (`renderSideBySide`): `左右分割`（**現行デフォルト**） / `インライン`
3. **比較 > フォルダー (`compareFolder`)**
   - 比較方式 (`folderCompareMethod`):
     - `'content'`（内容比較: サイズ＋先頭 8KB チャンク＋BLAKE3 — **デフォルト**）
     - `'fast-metadata'`（超高速: サイズ＋更新日時のみ — Rust `fastMetadataMode: true` に直結！）
   - `.gitignore` を尊重する (`respectGitIgnore`): `boolean`（デフォルト `true`）
   - 除外パターン (`ignorePatterns`): 複数行テキスト／タグリスト（`.git`, `node_modules`, `target`, `dist`, `.wrangler`, `.DS_Store`, `Thumbs.db` 等を編集可能）
4. **エディター (`editor`)**
   - 空白文字の表示 (`renderWhitespace`): `'none'` / `'selection'` / `'boundary'` / `'all'`（デフォルト `'selection'`）
   - 行の折り返し (`wordWrap`): `'off'` / `'on'`（デフォルト `'off'`）
   - タブ幅 (`tabSize`): `2` / `4` / `8`（デフォルト `2`）
   - ミニマップ表示 (`minimap`): `boolean`（デフォルト `true`）
   - フォントサイズ・行間（既存の `useEditorZoom` と連動）

---

## 4. アーキテクチャ & ファイル構成案

`AGENTS.md` の原則（純粋関数分離・Vitest テスト必須・`App.tsx` 軽量維持）に従い、以下のように分割する。

- **`src/utils/settingsStorage.ts`** + **`src/utils/settingsStorage.test.ts`**
  - `MetaMergeSettings` 型定義、`DEFAULT_SETTINGS`（現行デフォルトと 100% 一致）
  - `loadSettings()` / `saveSettings()` / `resetSettings()` / `exportSettingsJson()` / `importSettingsJson()`
  - 破損 JSON や欠損フィールドを安全にデフォルトへマージする純粋関数（100% Vitest カバー）
- **`src/hooks/useAppSettings.ts`**
  - 設定 State 管理・`localStorage` 自動永続化・部分更新ヘルパー
- **`src/components/SettingsModal.tsx`** + **`src/components/SettingsModal.css`**
  - 左カテゴリナビ＋右設定ペインのモダン UI（ライト／ダーク両対応、日英 i18n 対応）
  - `Ctrl+,` ショートカットでも開閉可能（`useGlobalShortcuts.ts` に追加）
- **既存コンポーネントとの接続**:
  - `AppHeader.tsx`: 右上に `⚙` 設定ボタンを追加
  - `FileDiffWorkspace.tsx`: `renderWhitespace`, `wordWrap`, `tabSize`, `minimap`, `showMovedBlocks`, `whitespaceMode` を Monaco DiffEditor オプションへ反映
  - `useFolderCompare.ts`: `folderCompareMethod === 'fast-metadata'` および `ignorePatterns` を Rust `compare_directories` と Web スキャナーの両方へ渡す

---

## 5. 実装ステップ

1. **Step 1（MVP 設定基盤 + モーダル UI）**:
   - `settingsStorage.ts` + テスト → `useAppSettings.ts` → `SettingsModal.tsx` + `Ctrl+,` ＆ ヘッダー `⚙` ボタン → 既存エディター・フォルダ比較エンジンとの完全連動。
2. **Step 2（細かい比較・文字コード拡張）**:
   - 大文字小文字無視・全空白無視の Diff 表示連携、フォールバック文字コード設定、設定 JSON エクスポート／インポート。
3. **Step 3（Phase 3 連動タブ追加）**:
   - `セマンティック比較` タブ（JSON/YAML 正規化・ノイズマスク・`.metamerge.jsonc`）、`テーブル` タブ（CSV/TSV/JSONL）、`プラグイン` タブ（ローカルパス・GitHub URL 登録）を同じモーダルへ追加。
