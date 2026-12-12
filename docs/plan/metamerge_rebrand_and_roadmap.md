# MetaMerge リブランド＆開発計画書

- **作成日**: 2026-12-12
- **対象リポジトリ**: `mahorobalab/meta-merge`（旧 `mahorobalab/web-merge` をベースに独立リポジトリとして再出発）
- **関連ドキュメント**:
  - `docs/FEASIBILITY_AND_PLAN_ja.md`
  - `docs/BRANCH_WORKFLOW.md`

---

## 1. 背景とビジョン

### 1.1 リブランドの背景
既存の [WebMerge](https://github.com/mahorobalab/web-merge)（`webmerge.org`）はブラウザ完結の高速なファイル／フォルダ比較ツールとして一定の完成度に達している。一方で、以下の理由から **`MetaMerge`** として別リポジトリでリブランドし、デスクトップアプリ化および機能拡張を進める。

1. **Tauri によるデスクトップアプリ化**:
   - `ez-session` や `metatext-editor` と同じく Tauri（Rust + Web フロントエンド）を採用することで、ブラウザのメモリ制限・ファイルサイズ上限（現行 50MB）・File System Access API の権限制約を突破し、ローカルファイルを爆速かつ直接操作できるようにする。
2. **「爆速の現代版 WinMerge」から「セマンティック比較」へ**:
   - まずは Rust の並列走査・高速ハッシュにより WinMerge の構造的ボトルネック（フルコンテンツ逐次走査・UI 固まり等）を解消した「とにかく速くて快適な比較ツール」を確立する。
   - その盤石な土台の上に、MetaText シリーズと親和性の高い **セマンティック比較（意味的比較）**（JSON/YAML のキー順無視、ログの動的ノイズマスク、CSV/JSONL のキー列指定突合、`.metamerge.jsonc` sidecar、BYOK AI 差分サマリー）を段階的に載せる。
3. **MetaText シリーズとしてのブランド統一**:
   - 「単体ファイルの構造化・メタデータ編集 = **MetaText Editor**」「構造的・意味的な比較とマージ = **MetaMerge**」という一貫した世界観を作る。

### 1.2 開発・ライセンス方針
- **マルチターゲット構成（Web / デスクトップ / VS Code）**:
  - **Web 版**: ブラウザだけで即試せる・インストール不要の手軽さを維持（PWA / File System Access API）。
  - **デスクトップ版（Tauri: Windows / macOS / Linux）**: Rust ネイティブの並列走査・巨大ファイル処理・CLI / D&D 連携による主力版。
  - **VS Code 拡張版（Webview + Extension Host）**: VS Code 標準に不足している「フォルダ比較」「セマンティック比較（JSON/YAML/CSV テーブル突合）」をエディタ内で完結させる展開先。
  - 共通の **Platform Adapter 層** と **Rust コアクレート（`metamerge-core`）** により、UI と比較ロジックを単一コードベースで共有する。
- **独立リポジトリ運用**: `web-merge` のフォークではなく新規リポジトリ（`mahorobalab/meta-merge`）として管理し、`webmerge.org`（既存 Web 版）への誤デプロイや PR 誤爆を完全に防ぐ。
- **クリーンルーム実装（ライセンス配慮）**:
  - WinMerge 本体は GPL-2.0（コピーレフト）のため、ソースコードの直接コピーは行わない。
  - WinMerge からは「使い勝手・ショートカットキー・機能仕様」のアイデアのみを参照し、実装は MIT / Apache-2.0 系の Rust クレート（`ignore`, `rayon`, `blake3`, `encoding_rs`, `similar` / `imara-diff`, `csv`, `serde_json`, `regex`, `tree-sitter` 等）でクリーンに構築する。

---

## 2. 現行コードベースの棚卸し（資産とボトルネック）

現在のワークスペース（`web-merge` 展開直後の状態）を確認した結果、責務分離が非常に綺麗であり、全面書き直しをせずに段階移行できる構成になっている。

### 2.1 現状の確認事項
- `.git` ディレクトリは未作成（ZIP 展開状態）。新規に `git init` して `development` / `main` ブランチを構築する必要がある。
- `wrangler.toml` および `.github/workflows/deploy.yml` / `release.yml` が `web-merge` のまま残っているため、プッシュ前に必ず切り離す必要がある。
- `web-merge` / `webmerge` / `WebMerge` の参照が設定ファイル・ソース・テスト・26言語のロケールファイル等（計約 60 ファイル）に存在する。

### 2.2 そのまま流用できるフロントエンド資産
- **UI / ビューア層**: `FolderDiffTableView.tsx`, `VirtualList.tsx`, `FileDiffWorkspace.tsx`, `ImageDiffViewer.tsx`, `TabBar.tsx`, `OpenDialog.tsx`, `AboutModal.tsx` 等
- **エディタ / マージ**: Monaco Editor 統合（`useDiffEditorMerge.ts`, `diffChunkMerger.ts`）
- **純粋ロジック・テスト**: `folderTreeBuilder.ts`, `ignoreFilter.ts`, `diffMatcher.ts`, `textNormalizer.ts`, `diffExporter.ts` および各 Vitest テスト群
- **国際化**: 26 言語の i18n 基盤（`src/i18n/`）

### 2.3 Rust（Tauri）側へ移行すべきボトルネック
| 対象モジュール | 現行（Web 版）の制約 | Tauri / Rust 移行後の姿 |
| :--- | :--- | :--- |
| `src/core/directoryScanner.ts`<br>`src/workers/scanner.worker.ts` | `dirHandle.entries()` の逐次非同期走査。大規模フォルダで JS ハンドル取得コストが増大。 | `ignore`（ripgrep 系）+ `rayon` によるマルチスレッド並列走査＋Tauri Channel ストリーミング進捗通知。 |
| `src/utils/fileHasher.ts`<br>`src/hooks/useFolderCompare.ts` | 50MB 上限（`MAX_HASH_SIZE_BYTES`）。`file.arrayBuffer()` で全量メモリ読込後に SHA-256。 | `BufReader` チャンク読込 + `blake3` 並列ハッシュ。数 GB ファイルでも省メモリ・ミリ秒判定。 |
| `src/core/fileStorage.ts`<br>`src/utils/folderSync.ts` | File System Access API 依存（権限プロンプト・ブラウザ制限）。 | `FileSource` アダプター層を導入し、Tauri 環境では `std::fs` + `encoding_rs` で直接高速読み書き・同期。 |

---

## 3. フェーズ別実行計画

```mermaid
flowchart LR
    P0["Phase 0\nweb-merge 切り離し\n& リブランド"] --> P1["Phase 1\nTauri v2 導入\n& Platform Adapter 層"]
    P1 --> P2["Phase 2\nRust コアエンジン\n(metamerge-core)"]
    P2 --> P3["Phase 3\nセマンティック比較\n(.metamerge.jsonc / CSV / AI)"]
    P3 --> P4["Phase 4\n配布・CI/CD\n& VS Code 拡張展開"]
```

---

### Phase 0: `web-merge` 依存の切り離し & `MetaMerge` リブランド（最優先）

**目的**: 元の `web-merge` への誤デプロイ・設定混入を完全に断ち、独立した `MetaMerge` プロジェクトとしてクリーンにスタートできる状態にする。

1. **デプロイ・CI 依存の切り離し**
   - `.github/workflows/deploy.yml`: Cloudflare Workers（`web-merge`）への自動デプロイを無効化または削除（Web 版を別ドメインで運用する方針が決まるまで誤発火を防止）。
   - `wrangler.toml`: 削除、または将来の Web 版用に `name = "meta-merge"` へ変更して隔離。
   - `.github/workflows/release.yml` / `.github/workflows/ci.yml`: リポジトリ名・ジョブ名・成果物名を `meta-merge` に更新。
   - `package.json`: `name` を `"meta-merge"` に変更し、不要な `deploy` / `deploy:dev` スクリプトおよび `wrangler` 依存を見直し。
2. **ブランド名称・識別子・ストレージキーの置換**
   - メタデータ: `index.html`, `public/manifest.json`, `public/sw.js`, `public/favicon.svg`（仮ロゴまたは MetaMerge 用アイコンに更新）。
   - アプリ内データ・UI: `src/data/aboutData.ts`（リポジトリ URL を `https://github.com/mahorobalab/meta-merge` に変更、説明文刷新）, `src/data/mobileNoticeData.ts`, `src/App.tsx`, `src/components/EmptyWorkspace.tsx`, `src/components/TabBar.tsx`, `src/components/TabBar.css`, `src/components/MobileNoticeModal.tsx`。
   - ストレージキー: `src/core/sessionStorage.ts`, `src/utils/aboutStorage.ts`, `src/hooks/useEditorZoom.ts`, `src/hooks/useTableZoom.ts`, `src/i18n/I18nContext.tsx` 内の `webmerge` / `web-merge` プレフィックスを `metamerge` へ統一。
   - 国際化: `src/i18n/locales/*.ts`（26 言語）のアプリ名 `WebMerge` → `MetaMerge` を一括更新。
   - テスト・スクリプト・ドキュメント: 各 `.test.ts`、`AGENTS.md` / `AGENTS_ja.md`、`README.md` / `README_ja.md`、`docs/BRANCH_WORKFLOW.md`、`.vscode/launch.json`、`start.bat` / `start.sh` / `serve.py`、`.githooks/*`。
   - 旧ドキュメント整理: `docs/FEASIBILITY_AND_PLAN*.md` や `docs/note/web-merge/` は参考アーカイブとして整理するか不要分を削除。
3. **Git リポジトリ初期化**
   - `git init` を実行し、`development` ブランチ（および初回リリース時の `main`）を作成。
   - `git config core.hooksPath .githooks` を適用。
   - GitHub に新規リポジトリ `mahorobalab/meta-merge` を作成してプッシュ。

**Phase 0 完了条件**:
- リポジトリ全体検索で意図しない `web-merge` / `webmerge.org` / `WebMerge` が残っていないこと（歴史的メモを除く）。
- `npx tsc -b`, `npm run lint`, `npm test`, `npm run build` がすべてエラーゼロで通ること。

---

### Phase 1: Tauri v2 導入 & Backend Adapter 層によるデスクトップ化（MVP）

**目的**: 既存の React + Monaco UI をそのまま活かし、ローカルファイル／フォルダを直接開いて編集・保存できるデスクトップアプリとして起動する。

1. **Tauri v2 セットアップ**
   - `src-tauri/` を初期化（`mahorobalab/ez-session` や `mahorobalab/metatext-editor` と Tauri バージョン・プラグイン構成・`tauri.conf.json` の流儀を揃える）。
   - `package.json` に `tauri:dev`, `tauri:build` スクリプトを追加。
   - 必要な Tauri プラグインを導入（`tauri-plugin-dialog`, `tauri-plugin-fs` 等）。
2. **Platform Adapter 層（`FileSource`）の設計・導入**
   - `src/core/` に環境判定（Web / Tauri / 将来の VS Code Webview）と統一 I/O インターフェースを導入する。
   ```ts
   export type FileSource =
     | { kind: 'web-handle'; handle: FileSystemFileHandle }
     | { kind: 'web-file'; file: File }
     | { kind: 'tauri-path'; path: string }
     | { kind: 'vscode-uri'; uri: string }; // Phase 4 の VS Code 拡張向け拡張口
   ```
   - `fileStorage.ts`, `directoryScanner.ts`, `folderSync.ts` をアダプター経由に切り替え、上位の Hooks（`useFolderCompare.ts`, `useFolderSync.ts`）と UI コンポーネントの変更を最小限に抑える。
   - **Web 版の動作維持**: `npm run dev` / `npm run build` でブラウザ単体でも引き続き全機能が動作することを CI で保証する。
3. **デスクトップ固有 UX の実装**
   - OS ネイティブのファイル／フォルダ選択ダイアログ連携。
   - エクスプローラー／Finder からのファイル・フォルダ直接ドラッグ＆ドロップ（パス取得して即比較開始）。
   - CLI 引数起動（`metamerge <left_path> <right_path>`）対応（Git `difftool` や外部ツールからの呼び出しを可能にする）。
   - Tauri 版での「モバイル案内モーダル」等の不要な Web 専用表示を抑止。

**Phase 1 完了条件**:
- `npm run tauri:dev` で Windows デスクトップアプリとして起動し、ローカルのファイル比較・編集・直接上書き保存・フォルダ比較が動作すること。
- 既存の Vitest テストがすべて通ること（Web モード互換を維持）。

---

### Phase 2: Rust 高速比較エンジン（「爆速の現代版 WinMerge」の確立）

**目的**: WinMerge より体感で圧倒的に速く、数万〜数十万ファイル規模のフォルダや巨大ファイルでも UI が一切固まらないコアエンジンを Rust で実装する。将来の Web / VS Code 展開を見据え、純粋ロジックは **`crates/metamerge-core`** として切り出す（Tauri はネイティブ実行、Web / VS Code は必要に応じて `wasm-bindgen` 経由で同一ロジックを共有可能）。

1. **超高速ディレクトリ走査（`scan_directory` コマンド）**
   - `ignore` クレート + `rayon` により、`.gitignore` 準拠および開発者向けデフォルト除外プリセット（`.git`, `node_modules`, `target`, `dist`, `bin`, `obj` 等）を効かせた並列走査を実装。
   - 進捗は Tauri Channel でフロントエンドへストリーミング通知し、走査中でもキャンセル可能にする。
2. **多段階ショートサーキット比較（`compare_directories` / `compare_files_batch`）**
   - **Stage 1（メタデータ判定）**: ファイル存在有無・サイズ・mtime を比較。サイズが異なるバイナリ等は中身を読まずに即「差分あり」判定（テキスト正規化オプションがオフの場合）。
   - **Stage 2（高速ハッシュ判定）**: サイズ一致ファイルに対し、`BufReader` チャンク読込 + `blake3` 並列ハッシュで高速に同一判定。現行の 50MB 上限を撤廃する。
   - **Stage 3（詳細テキスト比較）**: 空白無視・改行無視・大文字小文字無視が有効な場合のみ、`encoding_rs` で高速デコード＋正規化比較を Rust 側で並列実行。
3. **高速差分計算 & エンコーディング処理**
   - `encoding_rs`（+ 文字コード自動判定）を Rust 側に組み込み、Shift-JIS / EUC-JP / UTF-8 / UTF-16 等の判定・読込を高速化。
   - 必要に応じて `similar` / `imara-diff` を Rust 側に組み込み、超巨大テキストファイルの行差分計算をメインスレッドから完全に逃がす。
4. **WinMerge 互換の快適操作 & ベンチマーク**
   - よく使われるショートカット（`F5` 再スキャン、`Alt+Down/Up` 次/前の差分ジャンプ、`Alt+Right/Left` チャンクコピー等）の整備。
   - 実用ベンチマーク（例: 数万ファイルを含むプロジェクトフォルダ、数百 MB ファイルを含むフォルダ）で走査・比較時間を計測し、目標値を満たすことを確認。

**Phase 2 完了条件**:
- 数万ファイル規模のローカルフォルダ比較が数秒以内（キャッシュ・ショートサーキット時はサブ秒〜数秒）で完了し、仮想スクロールが 60fps で滑らかに動くこと。
- Rust 側のユニットテスト（`cargo test`）とフロントエンドの Vitest がすべて通ること。

---

### Phase 3: MetaMerge 独自のセマンティック比較（差別化機能）

爆速の比較基盤が完成した後に、以下の順で実装コストが低く実用インパクトが大きい機能から積み上げる。

#### Phase 3a: 構造化データ正規化・動的ノイズマスク & Sidecar 設定（`.metamerge.jsonc`）
- **JSON / YAML / TOML 構造化比較**:
  - Rust（`serde_json`, `serde_yaml` / `toml`）でパースし、キーを再帰ソート・正規化して比較。キー順入替やインデント変更を「差分なし」とし、実質的な値の変更パスだけを抽出。
- **正規表現による動的ノイズ自動マスク**:
  - プリセット（ISO8601 タイムスタンプ、UUID、IP アドレス、Git ハッシュ等）およびユーザー定義正規表現で値をプレースホルダ置換してから比較（ログ・テスト出力・HTML 比較に強力）。
- **Sidecar 設定ファイル（`.metamerge.jsonc`）**:
  - MetaText Editor の `.metatext.jsonc` と同じ設計思想で、比較対象フォルダに置いた `.metamerge.jsonc` から「除外パターン」「マスクルール」「比較モード」「キー列指定」を自動読み込み・保存（元ファイルは一切汚さない）。

#### Phase 3b: テーブル（CSV / TSV / JSONL）キー列指定・行順無視比較
- Rust（`csv`, `serde_json`）で指定したプライマリキー（単一／複合キー）をハッシュマップ化し、行順が変わっていても同一レコードとして高速突合。
- 列順の入れ替え対応、特定列の比較除外（`updated_at` 等）、型・表記揺れの等価オプション（`1000` vs `1000.00`、`true` vs `1`、`NULL` vs 空文字）。
- セル単位の差分ハイライトが可能なテーブル差分ビュー UI を追加。

#### Phase 3c: モダン・プラグイン機構（ゼロコンフィグ CLI / スクリプト & Wasm + GitHub URL 導入）
WinMerge の「展開（`unpack`）・前処理（`prediff`）・エディタ操作（`script`）」という優れた設計思想のみを継承し、Windows 専用のレガシー技術（COM / ActiveX DLL / `.sct`）互換は切り捨ててクロスプラットフォーム＆安全なモダン仕様で実装する。

- **2 段階の実行フォーマット**:
  1. **MVP（外部 CLI / スクリプト方式）**: `std::process::Command` による標準入出力パイプ（または `{file}` プレースホルダ引数）＋ `stderr` 回収。Python / Node.js / PowerShell / Shell スクリプト 1 枚や、既存の `jq`・`pdftotext` 等をそのままプラグイン化できる。
  2. **エコシステム拡張（Wasm プラグイン方式: `extism` / `wasmtime` 等）**: 単一の `.wasm` ファイルで Windows / macOS / Linux / Web 共通動作かつサンドボックス実行を実現。
- **ハイブリッド認識 & 遅延ロード（起動速度ゼロ劣化）**:
  - **推奨形式（`plugin.json` マニフェスト）**: サブフォルダ内の `plugin.json`（名前・種別・対象拡張子・実行コマンド等）を起動時に軽量スキャンし、実際の実行は該当拡張子を比較する瞬間まで遅延ロードする。
  - **ゼロコンフィグ（規約ベース）**: `plugin.json` が無くても、プラグインフォルダ直下のファイル名規約（例: `unpack-xlsx.py`, `prediff-log.js`, `script-sort_lines.ps1`）と拡張子（`.py` / `.js` / `.ps1` / `.sh` / `.exe` / `.wasm`）から種別・対象拡張子・ランナーを自動推論して即動作させる。
- **シンプルな設定 UI & GitHub URL 導入**:
  - 設定画面は **① ローカルプラグインパス設定**（デフォルトパス＋「フォルダを開く」＋「再スキャン」）と **② GitHub リポジトリ URL 登録**（`user/repo` / URL 追加、有効・無効、手動更新、削除）の 2 つに絞る。
  - 内部保存先は `plugins/`（ユーザー手動配置）と `plugins/.installed/`（GitHub 取得キャッシュ）に分離し、外部 CLI 実行時のセキュリティ警告・自動取得は原則 `.wasm` 推奨とする。

#### Phase 3d: AST ベース比較 & BYOK AI 差分サマリー（発展フェーズ）
- **AST 比較**: `tree-sitter` を用いてコメント・フォーマット変更を無視したコード／SQL の意味的比較。
- **BYOK AI 差分サマリーパネル**: ユーザー自身の API キー（Gemini / OpenAI）またはローカル LLM（Ollama 等）を使い、抽出した差分から「要点 3 行要約」「破壊的変更リスク」をサイドパネルに表示（開発者側のランニングコストゼロ）。

---

### Phase 4: 配布・CI/CD・VS Code 拡張展開 & エコシステム連携

- **マルチプラットフォーム自動ビルド**: GitHub Actions で Web（静的ビルド）、Windows（NSIS / MSI）、macOS（DMG）、Linux（AppImage / deb）のリリースビルドを自動化。
- **VS Code 拡張版（`vscode-extension/`）の展開**:
  - **狙い**: VS Code 標準機能にない「エクスプローラーからのフォルダ比較（Select for Compare / Compare with Selected）」と「セマンティック比較（JSON/YAML 正規化・CSV/JSONL キー突合・動的マスク）」を提供する。
  - **構成**: Extension Host（Node.js + `vscode.workspace.fs`、Remote-SSH / WSL 対応）＋ Webview（既存 React UI を流用、`postMessage` で `vscode-uri` アダプターと通信）。
  - **テキスト差分のハイブリッド戦略**: フォルダ比較テーブル・セマンティック比較・画像比較は Webview で表示しつつ、通常テキスト比較は VS Code 標準の `vscode.diff` コマンドへ委譲するオプションを用意すると軽量かつ VS Code のテーマ／拡張機能と完全に馴染む（Monaco を Webview 内に載せる重さを回避可能）。
  - **Wasm 共有**: `crates/metamerge-core` を Wasm ビルドすれば、Web 版と VS Code 拡張版の両方で同じ Rust 比較・正規化・ハッシュロジック（`blake3` 等）をプラットフォーム非依存（Universal VSIX）で動かせる。
- **ブランド資産の仕上げ**: MetaMerge 専用アプリアイコン（`.ico` / `.icns` / `.png` / `favicon.svg`）、OGP 画像、README スクリーンショット。
- **MetaText エコシステム連携**: MetaText Editor との相互起動・設定思想の統一、ドキュメント整備。

---

## 4. 決定事項・事前に確認しておきたいポイント

### 決定済み
- **Web 版の維持**: Web 版とデスクトップ版（Win / Mac / Linux）を単一コードベースで両立させる（`FileSource` / Platform Adapter 層で吸収）。
- **`web-merge` 依存の切り離し**: 元の `web-merge` 向けデプロイ設定・URL・名称は Phase 0 で完全に切り離す。
- **VS Code 拡張版の視野入れ**: Platform Adapter の設計段階から `vscode-uri` 拡張口と `metamerge-core` クレート分離を意識し、Phase 4 でスムーズに展開できるようにする。

### 必要に応じて確認する事項
1. **ライセンスの選択**:
   - 既存 `LICENSE`（`web-merge` 由来）をそのまま引き継ぐか、MetaText シリーズ・`ez-session` と統一するかを Phase 0 で確認する。
2. **既存 `ez-session` / `metatext-editor` との技術スタック統一**:
   - Tauri バージョン、Rust クレート構成、VS Code 拡張のパッケージ構成・ビルド手順、リリースワークフローを既存プロジェクトに揃えると保守性が高い。

---

## 5. 次のアクション（着手順）

1. 本計画の内容および「4. 意思決定ポイント」を確認・合意する。
2. **Phase 0** を実行する（`web-merge` 依存の完全除去 → `MetaMerge` リブランド → 全テスト＆ビルド確認 → `git init`）。
3. **Phase 1** に進み、`src-tauri/` を追加してデスクトップ版 MetaMerge の初回起動を達成する。
