# Prime Video Studio

**API キー不要・アカウント登録不要**で、Amazon Prime Video のお気に入り作品の新着エピソード公開状況と既読（視聴済み）を一元管理できる Chrome 拡張機能（Manifest V3 + Side Panel）です。

## 主な機能

- **Side Panel ダッシュボード**
  - Prime Video の画面を開いたまま、横のサイドパネルで新着・未視聴エピソードの確認やワンクリック既読管理ができます。
  - ツールバーの拡張機能アイコンに未視聴エピソード数をバッジ表示します。
- **一定時間の視聴で自動お気に入り登録**
  - Prime Video で動画を一定時間（デフォルト 3 分、設定で 1 / 3 / 5 / 10 分に変更可能）再生すると、自動でお気に入り登録＆再生中話数の自動既読を行います。
- **視聴履歴からの選択登録**
  - 再生・閲覧した作品を自動で履歴に記録し、ワンクリックでマイリストへ登録できます。
  - Prime Video の「視聴履歴」や「マイアイテム」ページから一覧を読み取って選択登録することも可能です。
- **API キー不要の自動新着チェック**
  - **AniList API**（アニメ向け・日本語検索対応・次回配信日時取得）
  - **TVMaze API**（海外ドラマ・TV シリーズ向け・全シーズン／放送日取得）
  - **Prime Video ページ直接読み取り**（作品ページ上のエピソード一覧を自動で取り込み）
- **バックアップと復元**
  - データはすべてブラウザ内の `chrome.storage.local` に保存され、JSON 形式でエクスポート／インポートできます。

## 開発・ビルド手順

Node.js 20 以上が必要です。

```bash
# 依存パッケージのインストール
npm install

# TypeScript 型チェック
npm run typecheck

# ユニットテスト実行
npm test

# Chrome 拡張機能の本番ビルド（dist/ に出力）
npm run build
```

## Chrome への読み込み方法

1. Google Chrome で `chrome://extensions/` を開きます。
2. 右上の **「デベロッパーモード」** を ON にします。
3. **「パッケージ化されていない拡張機能を読み込む」** をクリックし、`dist` フォルダを選択します。
4. Chrome ツールバーの拡張機能アイコンをクリックすると Side Panel が開きます。

## 技術スタック

- Chrome Extension Manifest V3 (`sidePanel`, `alarms`, `storage`, `tabs`)
- React 19 + TypeScript + Tailwind CSS v4
- Vite（Side Panel / Service Worker / Content Script IIFE マルチビルド）
- Vitest
