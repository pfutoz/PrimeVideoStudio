# Chrome 拡張機能（Manifest V3）開発ナレッジ集

Prime Video Studio（Manifest V3 + React 19 + TypeScript + Vite）の設計・実装を通じて得られた、**Chrome 拡張機能を実用レベルで作るために必要な知識・設計パターン・ハマりどころ**をまとめたドキュメントです。

---

## 目次

1. [Manifest V3 の全体アーキテクチャと実行コンテキスト](#1-manifest-v3-の全体アーキテクチャと実行コンテキスト)
2. [`manifest.json` と権限設計](#2-manifestjson-と権限設計)
3. [Vite + React + TypeScript でのマルチビルド構成](#3-vite--react--typescript-でのマルチビルド構成)
4. [Background Service Worker のライフサイクルと注意点](#4-background-service-worker-のライフサイクルと注意点)
5. [コンテキスト間通信とリアルタイム状態同期](#5-コンテキスト間通信とリアルタイム状態同期)
6. [Content Script 開発と SPA / DOM 解析のノウハウ](#6-content-script-開発と-spa--dom-解析のノウハウ)
7. [Side Panel の UI / UX 設計のポイント](#7-side-panel-の-ui--ux-設計のポイント)
8. [ストレージ設計・スキーマ管理・クロスデバイス同期](#8-ストレージ設計スキーマ管理クロスデバイス同期)
9. [テスト・デバッグ・更新運用のチェックリスト](#9-テストデバッグ更新運用のチェックリスト)

---

## 1. Manifest V3 の全体アーキテクチャと実行コンテキスト

Chrome 拡張機能は単一の JavaScript アプリではなく、**権限とライフサイクルが異なる複数の実行環境（コンテキスト）**が協調して動作します。

```mermaid
flowchart LR
  subgraph Browser["Chrome ブラウザ"]
    SP["Side Panel / Popup\n(React UI)"]
    BG["Background\n(Service Worker)"]
    ST[("chrome.storage.local\n(永続・共有ストア)")]
  end

  subgraph WebPage["Web ページ（例: Prime Video）"]
    CS["Content Script\n(ISOLATED World)"]
    DOM["ページ DOM"]
  end

  EXT["外部 API\n(AniList / TVMaze 等)"]

  SP <-->|"chrome.runtime.sendMessage"| BG
  BG <-->|"chrome.tabs.sendMessage"| CS
  CS <-->|"読み取り / オーバーレイ注入"| DOM
  SP <-->|"読み書き / onChanged 購読"| ST
  BG <-->|"読み書き / onChanged 購読"| ST
  CS -->|"onChanged 購読"| ST
  BG <-->|"fetch (host_permissions)"| EXT
```

| コンテキスト | 主な役割 | DOM アクセス | Chrome API | ライフサイクル |
|---|---|---|---|---|
| **Background (Service Worker)** | 定期実行、外部 API 通信、タブ/ウィンドウ制御、メッセージの中継 | 不可 | ほぼ全て可 | **イベント駆動で起動し、無操作約 30 秒で自動終了** |
| **Side Panel / Popup** | ユーザー向け UI（一覧、設定、検索、進捗表示） | 自身の HTML のみ | ほぼ全て可 | パネルを開いている間だけ生存 |
| **Content Script** | Web ページの DOM 解析、視聴状態監視、ページ上への UI 注入 | 対象ページの DOM にアクセス可 | 一部のみ（`runtime`, `storage` 等） | 対象タブのライフサイクルに連動 |

---

## 2. `manifest.json` と権限設計

`public/manifest.json` は拡張機能の設計図です。Manifest V3 では権限が厳格に分離されています。

### `permissions` と `host_permissions` の違い
- **`permissions`**: Chrome の機能 API を使うための権限（例: `storage`, `alarms`, `sidePanel`, `tabs`, `scripting`）。
- **`host_permissions`**: 外部 API への CORS を越えた `fetch` や、特定ドメインのタブ URL 取得・スクリプト注入を行うための権限。
  - **原則として最小権限**にし、必要なドメイン（例: `https://www.amazon.co.jp/*`）だけを指定します。`<all_urls>` はセキュリティ・審査両面で避けます。

### よく使う MV3 設定
- **Side Panel**: `"side_panel": { "default_path": "sidepanel.html" }` を指定し、Background で `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })` を呼ぶと、ツールバーアイコンクリックで即座にサイドパネルが開きます。
- **Service Worker の ES Module 化**: `"background": { "service_worker": "background.js", "type": "module" }` とすると、ビルド成果物で ES Module の `import` が使えます。
- **バージョン管理**: `manifest.json` の `version` と `package.json` の `version` を揃えておくと混乱しません。

---

## 3. Vite + React + TypeScript でのマルチビルド構成

モダンなフロントエンドツール（Vite 等）で Chrome 拡張機能をビルドする際、**最大のハマりどころが Content Script のバンドル形式**です。

### なぜ 2 段階ビルドが必要か？
1. **Side Panel + Background**:
   - Side Panel は通常の HTML + ES Modules、Background も `"type": "module"` により ES Modules で動作するため、コード分割（チャンク出力）が可能です。
   - ただし、拡張機能内ではルート相対パス `/assets/...` が壊れることがあるため、Vite の **`base: './'`** を必ず指定します。
   - `background.js` は `manifest.json` から固定パスで参照されるため、ハッシュなしのファイル名（`background.js`）で出力します。
2. **Content Script（IIFE 形式が必須）**:
   - `manifest.json` の `content_scripts.js` に指定するファイルは、デフォルトで **classic script（非 ES Module）** として読み込まれます。
   - `import` 文が残っていたりチャンク分割されていると実行時エラーになるため、`scripts/build.mjs` のように **Content Script だけ `formats: ['iife']` の単一ファイル（`content.js`）として別ビルド**するのが確実です。
3. **静的アセットのコピー**:
   - `public/manifest.json` と `public/icons/` を `dist/` へコピーし、`dist/` フォルダをそのまま Chrome に読み込める形に完結させます。

---

## 4. Background Service Worker のライフサイクルと注意点

MV2 の永続 Background Page と違い、MV3 の Service Worker は **いつでも強制終了・再起動される** 前提で書く必要があります。

### 鉄則 4 か条
1. **メモリに状態を持たない**
   - グローバル変数に入れた状態は、Service Worker がサスペンドすると消えます。クロール進捗や設定・キャッシュは必ず `chrome.storage.local`（またはセッション限定なら `chrome.storage.session`）に永続化します。
2. **`setInterval` ではなく `chrome.alarms` を使う**
   - Service Worker が停止するとタイマーも止まります。定期処理（新着チェック・自動クロール等）は `chrome.alarms.create()` を使います（最小間隔は通常 1 分以上、実運用では 30 分〜数時間を推奨）。
3. **イベントリスナーはトップレベルで同期登録する**
   - `chrome.runtime.onMessage.addListener(...)` や `chrome.alarms.onAlarm.addListener(...)` を `async` 関数の `await` の後に登録すると、Service Worker 起動直後のイベントを取りこぼします。必ずファイルのトップレベルで同期的に登録します。
4. **非同期レスポンスを返すときは `return true;`**
   - `chrome.runtime.onMessage` のリスナー内で `async` 処理を行って `sendResponse` を呼ぶ場合、リスナー関数自体は同期的に **`return true;`** を返さないと、Chrome がメッセージチャネルを即座に閉じてしまいます（リスナー自体を `async (msg) => ...` にしないこと）。

---

## 5. コンテキスト間通信とリアルタイム状態同期

### 型安全なメッセージング
`src/types/index.ts` の `RuntimeMessage` のように、**Discriminated Union（タグ付き共用体）**で全メッセージを 1 か所に定義しておくと、Side Panel / Background / Content Script 間のやり取りで型補完と網羅性チェックが効きます。

```ts
export type RuntimeMessage =
  | { type: 'SYNC_ALL' }
  | { type: 'SYNC_ITEM'; itemId: string }
  | { type: 'GET_CRAWL_STATE' };
```

### `chrome.storage.onChanged` によるリアルタイム同期
- Side Panel・Background・Content Script のすべてが `chrome.storage.local` にアクセスできます。
- UI の状態更新をメッセージのプッシュだけで同期しようとすると、パネルの開閉や Service Worker 再起動で状態がズレやすくなります。
- **`chrome.storage.local` を単一情報源（Single Source of Truth）**とし、各コンテキストが `chrome.storage.onChanged` を購読して UI を再描画する設計にすると、再起動や再オープン時にも状態が自動で一致します。
- **キーの分離**: メインの永続データ（`primeVideoStudioData`）と、高頻度に更新される一時進捗データ（`primeVideoStudioCrawlState`）は **別のストレージキー** にしておくと、不要な再レンダリングや書き込み競合を防げます。

---

## 6. Content Script 開発と SPA / DOM 解析のノウハウ

### ISOLATED World とスタイル干渉対策
- Content Script はページ本体の JS とは隔離された **ISOLATED World** で実行されるため、ページ側のグローバル変数とは衝突しません。
- 一方、DOM と CSS はページと共有されるため、ページ上にフローティングボタンや進捗オーバーレイを表示する場合は、ページ側の CSS の影響を受けないよう **Shadow DOM** または **明確なプレフィックス付き ID・インラインスタイル・高い `z-index`** を使います。

### SPA（Single Page Application）対応
- Prime Video のような SPA では、画面遷移時にページ全体がリロードされないため、`content_scripts` が再実行されません。
- `location.href` の定期チェックや `MutationObserver` を組み合わせ、URL や DOM の変化に追従させます。
- 視聴履歴のような **無限スクロール型ページ** では、自動スクロールしながら要素を収集し、最後に元のスクロール位置へ戻す処理を入れると UX が良くなります。

### DOM 解析ロジックのテスト容易性
- DOM 取得・文字列正規化・URL 正規化・エピソード抽出などのロジックは、`src/content/index.ts` にべた書きせず、純粋関数として `src/lib/primeParser.ts` に分離します。
- これにより、Chrome を起動しなくても **Vitest で高速かつ網羅的にユニットテスト**が書けます。

### 拡張機能リロード時の落とし穴
- 開発中に拡張機能をリロードすると、すでに開いているタブに注入済みの古い Content Script との接続が切れ、`Receiving end does not exist` や `Extension context invalidated` エラーが発生します。
- Side Panel や Background からタブへメッセージを送る際は、`try / catch` で捕捉し、必要に応じて `chrome.scripting.executeScript` で再注入するか、ユーザーへタブの再読み込みを案内するフォールバックを用意しておくと親切です。

---

## 7. Side Panel の UI / UX 設計のポイント

- **狭い横幅を前提にする**: Side Panel は幅 320px〜420px 程度で表示されることが多いため、1 カラム基調・適切な `truncate` / `min-w-0`・コンパクトな余白設計が重要です。
- **反映確認用のバージョン表示**: ヘッダーや設定画面に `chrome.runtime.getManifest().version` を表示しておくと、「ビルド後に Chrome 側で拡張機能を更新し忘れた」ミスを即座に発見できます。
- **破壊的操作の誤操作防止**: 全件削除のような取り消せない操作は、確認なしで実行せず、**インラインの 2 段階確認 UI**（確認メッセージ + キャンセル / 実行ボタン）や実行中ロック（例: クロール中は無効化）を組み込みます。
- **ユーザーへのリアルタイムフィードバック**: バックグラウンド処理（同期・クロール等）は、進捗バー・処理中の対象名・中断ボタン・トースト通知を用意し、「今何が起きているか」を常に可視化します。

---

## 8. ストレージ設計・スキーマ管理・クロスデバイス同期

### `chrome.storage.local` vs `chrome.storage.sync`
| ストレージ | 容量上限 | 特徴・使い分け |
|---|---|---|
| `chrome.storage.local` | 約 10MB（`unlimitedStorage` でさらに拡張可） | 作品リストやエピソード履歴など、サイズが増えるデータに最適 |
| `chrome.storage.sync` | 全体 100KB / 1 キーあたり 8KB | 少量の設定値向け。大きいデータを保存すると簡単に上限エラーになる |

そのため、リスト系データを扱う拡張機能では **`chrome.storage.local` をベースにし、必要なら独自のスナップショット同期・JSON エクスポート/インポートを実装する** のが堅実です。

### スキーマ設計のベストプラクティス
- **`schemaVersion` を持たせる**: 将来データ構造が変わったときに `loadStorage()` 内で安全にマイグレーションできます。
- **削除トゥームストーン（`deletedItems`）と `updatedAt`**: 複数端末やバックアップファイル間でデータをマージする場合、単純な配列の上書きだと「別端末で削除した項目が復活する」「別端末の既読が消える」問題が起きます。各項目・各エピソードに `updatedAt` を持たせ、削除済み ID と削除日時をトゥームストーンとして記録することで、安全にマージできます。
- **秘匿情報のマスキング**: JSON エクスポート時は API キーや認証トークン（`syncToken`, `tmdbApiKey` 等）を必ず空文字にして出力します。

---

## 9. テスト・デバッグ・更新運用のチェックリスト

### ユニットテスト（Vitest）
- Chrome API に依存するモジュール（`src/lib/storage.ts` 等）は、テスト内で `vi.stubGlobal('chrome', ...)` を使って `chrome.storage.local` をインメモリモックすると、ブラウザなしで高速にテストできます（例: `src/lib/__tests__/storage.test.ts`）。
- ビジネスロジック（エピソード計算・マージ・パーサー）は Chrome API から独立した純粋関数として保つのが理想です。

### コンテキスト別の DevTools デバッグ方法
| 調べたい場所 | DevTools の開き方 |
|---|---|
| **Side Panel** | サイドパネル内の任意の場所で右クリック → **「検証」** |
| **Background (Service Worker)** | `chrome://extensions/` → 対象拡張機能の **「ビューを検証: Service Worker」** をクリック |
| **Content Script** | 対象の Web ページで DevTools を開き、Console 上部のコンテキスト切替ドロップダウンから拡張機能名を選択 |

### 変更反映のチェックリスト
1. `npm run typecheck` — TypeScript の型エラーがないこと
2. `npm test` — ユニットテストがすべて通ること
3. `npm run build` — `dist/` に最新成果物が出力されること
4. `chrome://extensions/` で拡張機能の **更新ボタン（↻）** を押す
5. Content Script を変更した場合は、**対象の Web ページ（Prime Video 等）もリロード**する
