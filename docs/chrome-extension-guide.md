# Chrome 拡張機能（Manifest V3）開発ナレッジ集

Prime Video Studio（Manifest V3 + React 19 + TypeScript + Vite）の設計・実装を通じて得られた、**Chrome 拡張機能を実用レベルで開発し、Chrome Web Store 申請まで見据えるために必要な知識・設計パターン・ハマりどころ**をまとめたドキュメントです。

---

## 目次

1. [Manifest V3 の全体アーキテクチャと実行コンテキスト](#1-manifest-v3-の全体アーキテクチャと実行コンテキスト)
2. [`manifest.json`・権限設計・CSP とリモートコード制約](#2-manifestjson権限設計csp-とリモートコード制約)
3. [Vite + React + TypeScript でのマルチビルド構成](#3-vite--react--typescript-でのマルチビルド構成)
4. [Background Service Worker のライフサイクルと外部 API 連携の実務](#4-background-service-worker-のライフサイクルと外部-api-連携の実務)
5. [コンテキスト間通信とリアルタイム状態同期](#5-コンテキスト間通信とリアルタイム状態同期)
6. [Content Script 開発・`MAIN` World・SPA / DOM 解析のノウハウ](#6-content-script-開発main-worldspa--dom-解析のノウハウ)
7. [Side Panel の UI / UX 設計のポイント](#7-side-panel-の-ui--ux-設計のポイント)
8. [ストレージ設計・競合制御・クォータ例外・クロスデバイス同期](#8-ストレージ設計競合制御クォータ例外クロスデバイス同期)
9. [テスト・デバッグ・更新運用のチェックリスト](#9-テストデバッグ更新運用のチェックリスト)
10. [Chrome Web Store 申請・審査対策](#10-chrome-web-store-申請審査対策)

---

## 1. Manifest V3 の全体アーキテクチャと実行コンテキスト

Chrome 拡張機能は単一の JavaScript アプリではなく、**権限とライフサイクルが異なる複数の実行環境（コンテキスト）**が協調して動作します。

```mermaid
flowchart LR
  subgraph Browser["Chrome ブラウザ"]
    SP["Side Panel / Popup\n(React UI)"]
    BG["Background\n(Service Worker)"]
    ST[("chrome.storage.local\n(現状の永続・共有ストア)")]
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

> **現状の実装と将来拡張の線引き**
> - **現状の実装**: 永続ストレージは `chrome.storage.local` のみを使用し、端末間のデータ統合は JSON スナップショットのエクスポート／インポート＋ローカルマージエンジンで行います。
> - **将来拡張の余地**: データ量増加に備えた `unlimitedStorage` 権限の追加や、クラウド同期アダプター（REST API 経由の自動同期）の接続は、第 8 章の設計方針に沿って拡張できる構成にしています。

| コンテキスト | 主な役割 | DOM アクセス | Chrome API | ライフサイクル |
|---|---|---|---|---|
| **Background (Service Worker)** | 定期実行、外部 API 通信、タブ/ウィンドウ制御、メッセージの中継 | 不可 | ほぼ全て可 | **イベント駆動で起動し、無操作約 30 秒で自動終了** |
| **Side Panel / Popup** | ユーザー向け UI（一覧、設定、検索、進捗表示） | 自身の HTML のみ | ほぼ全て可 | パネルを開いている間だけ生存 |
| **Content Script** | Web ページの DOM 解析、視聴状態監視、ページ上への UI 注入 | 対象ページの DOM にアクセス可 | 一部のみ（`runtime`, `storage` 等） | 対象タブのライフサイクルに連動 |

---

## 2. `manifest.json`・権限設計・CSP とリモートコード制約

`public/manifest.json` は拡張機能の設計図です。Manifest V3 では権限とセキュリティ制約が厳格に分離・強化されています。

### `permissions` と `host_permissions` の違い
- **`permissions`**: Chrome の機能 API を使うための権限（例: `storage`, `alarms`, `sidePanel`, `tabs`, `scripting`）。
- **`host_permissions`**: 外部 API への CORS を越えた `fetch` や、特定ドメインのタブ URL 取得・スクリプト注入を行うための権限。
  - **原則として最小権限**にし、必要なドメイン（例: `https://www.amazon.co.jp/*`）だけを指定します。`<all_urls>` はセキュリティ・審査両面で避けます。

### CSP（Content Security Policy）とリモートコード制約（MV3 審査の重要ポイント）
Manifest V3 では、**リモートホストコード（外部サーバーから JS を取得して実行すること）が全面禁止**されています。審査でも実行時でも最も引っかかりやすい領域です。

- **すべての実行コードはパッケージ内に同梱する**: 外部 CDN（unpkg, jsDelivr, Google Tag Manager 等）から `<script src="https://...">` で JS を読み込むことは禁止されており、MV3 の既定 CSP（`script-src 'self'`）でブロックされます。
- **インラインスクリプト・動的コード実行の禁止**: HTML 内の `<script>...</script>`、`onclick="..."` 属性、`eval()`、`new Function()` は原則禁止です。React / Vite でビルドした外部 JS ファイルからイベントをバインドします。
- **`content_security_policy.extension_pages` の制約**: `manifest.json` で明示指定する場合でも、`script-src` に `'unsafe-inline'`・`'unsafe-eval'`・外部 `https://` オリジンは許可されません（許可されるのは `'self'` や `'wasm-unsafe-eval'` 等に限られます）。
- **外部画像・フォントの扱い**:
  - ポスター画像（`<img>`）など外部 URL の表示は通常可能ですが、外部 Web フォント（Google Fonts 等）はオフライン耐性・プライバシー・審査の観点からも、システムフォントまたはパッケージ同梱（ローカルアセット）が安全です。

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

## 4. Background Service Worker のライフサイクルと外部 API 連携の実務

MV2 の永続 Background Page と違い、MV3 の Service Worker は **いつでも強制終了・再起動される** 前提で書く必要があります。

### Service Worker ライフサイクルの鉄則
1. **メモリに状態を持たない**
   - グローバル変数に入れた状態は、Service Worker がサスペンドすると消えます。クロール進捗や設定・キャッシュは必ず `chrome.storage.local`（またはセッション限定なら `chrome.storage.session`）に永続化します。
2. **`setInterval` ではなく `chrome.alarms` を使う**
   - Service Worker が停止するとタイマーも止まります。定期処理（新着チェック・自動クロール等）は `chrome.alarms.create()` を使います（最小間隔は通常 1 分以上、実運用では 30 分〜数時間を推奨）。
3. **イベントリスナーはトップレベルで同期登録する**
   - `chrome.runtime.onMessage.addListener(...)` や `chrome.alarms.onAlarm.addListener(...)` を `async` 関数の `await` の後に登録すると、Service Worker 起動直後のイベントを取りこぼします。必ずファイルのトップレベルで同期的に登録します。
4. **非同期レスポンスを返すときは `return true;`**
   - `chrome.runtime.onMessage` のリスナー内で `async` 処理を行って `sendResponse` を呼ぶ場合、リスナー関数自体は同期的に **`return true;`** を返さないと、Chrome がメッセージチャネルを即座に閉じてしまいます（リスナー自体を `async (msg) => ...` にしないこと）。
5. **`chrome.runtime.onInstalled` で初期化・アップデート処理を集約する**
   - `details.reason === 'install'`（初回導入）や `'update'`（バージョン更新）を分岐し、デフォルト設定の投入・スキーママイグレーション・`chrome.alarms` の再登録・必要に応じた更新通知を行います。
6. **`fetch` は Keep-Alive にならない前提で長時間処理を分割する**
   - Service Worker 上の `fetch` 待ちや長いループは、長時間化するとアイドル終了・タイムアウトで中断され得ます。複数作品を順に処理する同期・クロールは、**1 件完了ごとに進捗を `chrome.storage.local` へ保存し、途中で落ちても再開・復旧できる分割設計**にします。

### 外部 API 連携の実務（AniList / TVMaze / TMDB 等）
- **レート制限（HTTP 429）と指数バックオフ**: 複数作品を連続同期する際は、リクエスト間に適切な間隔を空けるか、429 / 5xx 応答時に `Retry-After` ヘッダーまたは指数バックオフ（例: 1s → 2s → 4s、最大リトライ回数制限付き）で再試行します。
- **タイムアウト制御**: `AbortController` + `setTimeout` でリクエストごとにタイムアウト（例: 10〜15 秒）を設け、無応答で同期全体がハングするのを防ぎます。
- **キャッシュ TTL と差分更新**: 作品メタデータや配信状況は `lastSyncedAt` を記録し、短時間の再同期をスキップする TTL 制御を入れると API 負荷と応答速度を両立できます。
- **エラー時のフォールバックと部分成功**: 1 作品の API 失敗で全体同期を止めず、成功した作品の更新は保存しつつ失敗理由だけをサマリー返却します。CORS やオフライン時は既存ローカルデータを維持します。
- **認証情報・トークンの安全な扱い**:
  - 外部 API キーや同期トークンは **最小権限スコープ** のみ要求し、不要なサービスへ送信しません。
  - ローカル保存時は `chrome.storage.local` が平文保存である点を認識し、エクスポート時は必ずマスキング（除外）します。将来的に高機密トークンを扱う場合は、Web Crypto API（AES-GCM）による暗号化や、有効期限の短いトークン＋サーバー側リフレッシュ設計を検討します。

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
- **`areaName === 'local'` を必ず明示チェックする**: `chrome.storage.onChanged` は `local` / `sync` / `session` すべての変更で発火します。将来 `session` や `sync` を併用しても誤反応しないよう、リスナー先頭で `if (areaName !== 'local') return;` を必ず入れます。
- **キーの分離**: メインの永続データ（`primeVideoStudioData`）と、高頻度に更新される一時進捗データ（`primeVideoStudioCrawlState`）は **別のストレージキー** にしておくと、不要な再レンダリングや書き込み競合を防げます。

---

## 6. Content Script 開発・`MAIN` World・SPA / DOM 解析のノウハウ

### `ISOLATED` World と `MAIN` World、`web_accessible_resources`
- **`ISOLATED` World（既定）**: ページ本体の JS とは隔離された実行空間で動くため、ページ側のグローバル変数と衝突せず安全です。通常の DOM 解析や UI 注入はここで行います。
- **`MAIN` World（`world: "MAIN"`）**: SPA の内部状態やページ側の `fetch` / `XHR` レスポンスを直接フックする必要がある場合にのみ使います。ただし `MAIN` World からは `chrome.*` API にアクセスできないため、`window.postMessage` 等で `ISOLATED` World へ橋渡しする必要があり、ページ側スクリプトとの衝突リスクも高まるため**必要最小限**にとどめます。
- **`web_accessible_resources`**: Content Script からページ DOM へ拡張機能内の画像・CSS・注入スクリプトを読み込ませる場合、`manifest.json` の `web_accessible_resources` に明示登録が必要です。悪用（フィンガープリンティング等）を防ぐため、`matches` には対象ドメインだけを厳格に指定します。
- **スタイル干渉対策**: DOM と CSS はページと共有されるため、ページ上にフローティングボタンや進捗オーバーレイを表示する場合は、**Shadow DOM** または **明確なプレフィックス付き ID・インラインスタイル・高い `z-index`** を使います。

### SPA（Single Page Application）対応
- Prime Video のような SPA では、画面遷移時にページ全体がリロードされないため、`content_scripts` が再実行されません。
- `location.href` の監視や `MutationObserver` を組み合わせて URL や DOM の変化に追従させますが、**SPA は 1 回の画面遷移で大量の DOM 変更が連続発火するため、必ずデバウンス（例: 200〜500ms）と直前 URL / 処理済み状態の比較による二重発火防止**を組み込みます。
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

## 8. ストレージ設計・競合制御・クォータ例外・クロスデバイス同期

### `chrome.storage.local` vs `chrome.storage.sync`
| ストレージ | 容量上限 | 特徴・使い分け |
|---|---|---|
| `chrome.storage.local` | 約 10MB（将来的に `unlimitedStorage` 権限でさらに拡張可） | 作品リストやエピソード履歴など、サイズが増えるデータに最適（**現状の実装で採用**） |
| `chrome.storage.sync` | 全体 100KB / 1 キーあたり 8KB | 少量の設定値向け。大きいデータを保存すると簡単に上限エラーになる |

そのため、リスト系データを扱う拡張機能では **`chrome.storage.local` をベースにし、現状は JSON スナップショットの手動エクスポート／インポート＋ローカルマージ、将来拡張としてクラウド同期アダプターを接続できる設計**が堅実です。

### 競合制御・クォータ超過・クラッシュ復旧の実務
- **Read-Modify-Write（RMW）競合への対策**:
  - Background の定期同期と Side Panel からのユーザー操作（既読トグル・削除等）が同時に `loadStorage()` → 変更 → `saveStorage()` を行うと、後から書いた方が先の変更を上書き（ロストアップデート）する恐れがあります。
  - 長い非同期処理（外部 API 取得など）の **完了直前に最新ストレージを再読み込みして差分だけ適用する**、または Background 側で直列化キュー（Promise チェーン）を通すことで競合を最小化できます。
- **クォータ超過（`QUOTA_BYTES`）例外への備え**:
  - `chrome.storage.local.set()` は容量上限に達するとエラー（`QuotaExceededError` 相当）で失敗します。
  - 履歴配列には上限件数（例: `MAX_HISTORY_ENTRIES = 50`）を設けて肥大化を防ぎ、保存失敗時にはユーザーへ通知する／古い履歴から自動トリミングするフォールバックを検討します。
- **クラッシュ・強制終了時のロック解除（`running` 張り付き防止）**:
  - 既読クロール中にミニ画面が手動で閉じられたり、Chrome や Service Worker が異常終了すると、`crawlState.status === 'running'` がストレージに残り続けて操作不能になることがあります。
  - `chrome.windows.onRemoved` での自動クリーンアップに加え、起動時（`GET_CRAWL_STATE` や `onStartup`）に **対象 `windowId` / `tabId` が実在するか確認し、存在しなければ `idle` / `cancelled` へ自動リセット**する仕組みを入れておくと安全です。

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

### 変更反映・リリース前チェックリスト
1. `npm run typecheck` — TypeScript の型エラーがないこと
2. `npm test` — ユニットテストがすべて通ること
3. `npm run build` — `dist/` に最新成果物が出力されること
4. `chrome://extensions/` で拡張機能の **更新ボタン（↻）** を押す
5. Content Script を変更した場合は、**対象の Web ページ（Prime Video 等）もリロード**する
6. **zip 化前の目視確認**: `dist/manifest.json` のバージョンが意図どおりか、`dist/` 内に不要ファイル・ソースマップ（`.map`）・テスト用ダミーデータ・秘密鍵が混入していないか確認する

---

## 10. Chrome Web Store 申請・審査対策

Chrome Web Store へ公開する場合、実装が正しく動いていても**ポリシー・権限説明・プライバシー申告の不備**でリジェクトされることがよくあります。申請前に以下を揃えておくとスムーズです。

### 1. 単一目的（Single Purpose）とストア説明文の整合
- Chrome Web Store は「1 つの明確な目的に絞った拡張機能」を求めます。目的外のおまけ機能を増やしすぎると *Single Purpose* 違反で指摘されます。
- ストアの説明文・スクリーンショットと、実際の UI・権限・挙動にズレがない状態を保ちます。

### 2. 権限 Justification（理由説明）のテンプレート
審査フォームでは、要求するすべての権限について「なぜ必要か」の記述が求められます。**「どの画面の・どの操作で・何のために使うか」を一文で説明できる状態**にしておきます。

| 権限 | 申請用 Justification の記入例 |
|---|---|
| `sidePanel` | ブラウザ右側のサイドパネルに、お気に入り作品の新着一覧・既読管理・設定画面を表示するために使用します。 |
| `storage` | ユーザーが登録した作品リスト、既読状態、アプリ設定を端末内のローカルストレージへ保存するために使用します。 |
| `alarms` | ユーザーが有効化した場合に限り、設定した間隔で新着エピソード確認および既読クロールを定期実行するために使用します。 |
| `tabs` | 追加タブで現在開いている Prime Video ページを検出したり、既読取得用のミニウィンドウで対象作品ページを巡回するために使用します。 |
| `scripting` | 拡張機能更新直後の既存タブなど、Content Script が未接続の Prime Video タブから視聴履歴・作品情報を安全に取得するために使用します。 |
| `host_permissions` | Prime Video ページ上の作品・既読状態の読み取り、およびユーザーが検索・同期した作品のエピソード情報を AniList / TVMaze / TMDB API から取得するために使用します。 |

### 3. プライバシーポリシーとデータ取り扱い申告
- **外部送信の有無と送信内容の開示**: ユーザーデータを開発者サーバーへ収集しないこと、外部 API（AniList / TVMaze / TMDB 等）には作品検索や最新話取得に必要なタイトル・作品 ID のみを送信することを明記します。
- **公開プライバシーポリシー URL**: `storage` や `host_permissions` を持つ拡張機能では、公開アクセス可能なプライバシーポリシー（GitHub Pages やリポジトリ内ドキュメントの公開 URL 等）を用意して審査フォームに登録します。
- **Limited Use（利用制限）の遵守**: 取得した視聴履歴やページ情報は、拡張機能の本来の機能提供のみに使用し、広告・分析・第三者提供を行わないことを徹底します。

### 4. 非公式・商標に関する表記
- Amazon Prime Video を対象とするツールの場合、ストア説明文・README・プライバシーポリシーに **「本拡張機能は Amazon / Prime Video の非公式ツールであり、Amazon.com, Inc. およびその関連会社とは一切関係ありません。記載のサービス名・商標は各権利者に帰属します」** といった免責表記を明記します。
- 拡張機能名やアイコンに公式ロゴ・紛らわしい商標をそのまま使わないよう注意します。

### 5. 審査用デモ手順（Reviewer Notes）
- Prime Video のように**ログインが必要なサイト**を対象とする場合、審査官が挙動を確認できずにリジェクトされることがあります。
- 審査フォームの補足欄（Reviewer Notes）に、以下を簡潔な英語（または日英併記）で記載します：
  - ログインなしでも確認できる機能（アニメ/ドラマ検索、手動登録、既読チェック、設定画面、JSON エクスポート/インポート）の操作手順
  - ログイン後に動作する機能（視聴履歴取り込み、ミニ画面での既読クロール）の具体的な手順と期待される画面変化
  - 可能であれば動作の様子を収めた短いデモ動画（限定公開リンク）やスクリーンショット

### 6. リリース前パッケージ最終確認
- `dist/` の中身だけを zip 化します（`dist` フォルダ自体を親に含めず、zip 直下に `manifest.json` が来る構成にする）。
- zip 内に以下が含まれていないことをコマンドや目視で確認します：
  - ソースマップ（`*.map`）
  - `.env`・API キー・テスト用ダミーデータ
  - `node_modules/`・`src/`・`.git/`・開発用設定ファイル（`*.code-workspace` 等）
