/** メディア種別（テレビシリーズ／映画） */
export type MediaType = 'tv' | 'movie';

/** ユーザーの視聴ステータス */
export type WatchStatus = 'watching' | 'plan_to_watch' | 'completed' | 'on_hold';

/** 作品の登録元データソース */
export type ItemSource = 'anilist' | 'tvmaze' | 'prime' | 'tmdb' | 'manual';

/**
 * 1エピソード分の情報と既読（視聴済み）状態。
 * 複数ブラウザ・PC間のマージ競合を解決するため、updatedAt（最終更新日時）を保持します。
 */
export interface Episode {
  id: string;
  seasonNumber: number;
  episodeNumber: number;
  name: string;
  /** 公開日・放送日（"YYYY-MM-DD" 形式） */
  airDate?: string;
  /** 既読（視聴済み）フラグ */
  watched: boolean;
  /** 視聴完了した日時（ISO8601） */
  watchedAt?: string;
  /** 既読状態を含む最終更新日時（ISO8601、端末間マージ用） */
  updatedAt?: string;
}

/** シーズン単位のエピソード一覧 */
export interface Season {
  seasonNumber: number;
  name: string;
  episodes: Episode[];
}

/** Prime Video での配信形態（TMDB連携時に取得） */
export interface PrimeAvailability {
  /** Prime 見放題対象かどうか */
  flatrate: boolean;
  /** レンタル対象かどうか */
  rent: boolean;
  /** 購入対象かどうか */
  buy: boolean;
  /** 配信状況を確認した日時（ISO8601） */
  checkedAt: string;
}

/**
 * マイリスト（お気に入り）に登録された1作品のデータモデル。
 */
export interface TrackedItem {
  id: string;
  source: ItemSource;
  mediaType: MediaType;
  tmdbId?: number;
  anilistId?: number;
  tvmazeId?: number;
  title: string;
  originalTitle?: string;
  posterUrl?: string;
  /** Prime Video の作品詳細ページURL（既読クロール対象） */
  primeVideoUrl?: string;
  status: WatchStatus;
  seasons: Season[];
  /** 映画作品の視聴済みフラグ */
  movieWatched?: boolean;
  /** 映画の公開日（"YYYY-MM-DD" 形式） */
  releaseDate?: string;
  /** 次回エピソード配信予定日時（ISO8601、AniList取得） */
  nextAiringAt?: string;
  primeAvailability?: PrimeAvailability;
  manualNote?: string;
  /** 一定時間の再生により自動登録された作品かどうか */
  autoAdded?: boolean;
  /** 登録日時（ISO8601） */
  addedAt: string;
  /** ローカル変更・クロール反映の最終更新日時（ISO8601、端末間マージ用） */
  updatedAt?: string;
  /** 最後に外部APIまたはPrimeページから同期した日時（ISO8601） */
  lastSyncedAt?: string;
}

/**
 * Prime Video ページの DOM から抽出された1エピソード分の生データ。
 * プログレスバーや「もう一度観る」等の表示から既読状態も併せて取得します。
 */
export interface PrimeDetectedEpisode {
  episodeNumber: number;
  seasonNumber?: number;
  name: string;
  /** DOM上から視聴済みと判定されたか */
  watched?: boolean;
  /** 再生進捗バーから読み取った視聴率（0〜100%） */
  progressPercent?: number;
}

/** Prime Video での閲覧・再生履歴エントリ */
export interface WatchHistoryEntry {
  url: string;
  title: string;
  posterUrl?: string;
  /** 累計再生時間（秒） */
  watchedSeconds: number;
  /** 最終視聴日時（ISO8601） */
  lastWatchedAt: string;
  detectedEpisodes?: PrimeDetectedEpisode[];
}

/** 複数ブラウザ・PC間同期のプロバイダー種別 */
export type SyncProviderType = 'local' | 'custom';

/** クロスデバイス同期のメタ情報（リビジョンや同期空間ID等） */
export interface SyncMeta {
  /** 最終リモート同期日時（ISO8601） */
  lastRemoteSyncAt?: string;
  /** リモート側のリビジョン／ETag（楽観ロック用） */
  lastRevision?: string;
  /** 同期キーから導出された匿名同期空間ID */
  spaceId?: string;
}

/** 拡張機能のユーザー設定 */
export interface AppSettings {
  /** 一定時間の再生で自動お気に入り登録するか */
  autoRegisterOnWatch: boolean;
  /** 自動登録までの再生時間しきい値（分） */
  autoRegisterThresholdMinutes: number;
  /** 再生中のエピソードを自動で既読にするか */
  autoMarkWatchedOnPlayback: boolean;
  /** AniList / TVMaze 等の定期新着チェックを有効にするか */
  autoSyncEnabled: boolean;
  /** 新着チェック間隔（時間） */
  syncIntervalHours: number;
  /** お気に入り作品の既読自動クロール（ミニ画面）を定期実行するか */
  autoCrawlWatchedEnabled: boolean;
  /** 既読自動クロール間隔（時間） */
  crawlIntervalHours: number;
  /** 同期アダプター種別 */
  syncProvider: SyncProviderType;
  /** 複数ブラウザ・PCで同じデータ空間を共有するための同期キー */
  syncKey: string;
  /** 将来の外部同期プロバイダー用認証トークン（エクスポート時はマスク） */
  syncToken: string;
  /** 将来のカスタム REST 同期エンドポイントURL */
  syncEndpointUrl: string;
  /** リージョンコード（例: "JP"） */
  region: string;
  /** TMDB API キー（任意） */
  tmdbApiKey: string;
}

/**
 * chrome.storage.local に保存されるメインデータスキーマ（v3）。
 * 複数端末での安全なマージを実現するため、deviceId と deletedItems（削除トゥームストーン）を保持します。
 */
export interface StorageSchema {
  /** データ構造のバージョン番号 */
  schemaVersion: number;
  /** このブラウザ／端末を一意に識別するID */
  deviceId: string;
  /** 登録済み作品一覧 */
  items: TrackedItem[];
  /** 削除済み作品のトゥームストーン（キー: itemId, 値: 削除日時 ISO8601） */
  deletedItems: Record<string, string>;
  /** 最近の視聴・閲覧履歴 */
  watchHistory: WatchHistoryEntry[];
  /** アプリ設定 */
  settings: AppSettings;
  /** クロスデバイス同期の付加メタデータ */
  syncMeta?: SyncMeta;
  /** 外部APIによる最終一括同期日時（ISO8601） */
  lastGlobalSyncAt?: string;
  /** ページ上のフローティングボタン経由で Side Panel に渡す仮登録情報 */
  pendingQuickAdd?: PrimePageInfo | null;
}

/** Prime Video の作品詳細ページから抽出したメタ情報 */
export interface PrimePageInfo {
  title: string;
  url: string;
  posterUrl?: string;
  episodes?: PrimeDetectedEpisode[];
  /** 映画ページで視聴済みと判定されたか */
  movieWatched?: boolean;
  /** サインイン画面へリダイレクトされた等の未ログイン状態か */
  loginRequired?: boolean;
  isPrimeVideoPage: boolean;
  detectedAt: string;
}

/** 個別作品のクロール処理状態 */
export type CrawlItemStatus = 'pending' | 'running' | 'done' | 'skipped' | 'error';

/** クロール中の細かな処理フェーズ（進捗UI表示用） */
export type CrawlPhase = 'opening' | 'loading' | 'scanning' | 'saving';

/** 1作品ごとの既読クロール結果 */
export interface CrawlItemResult {
  itemId: string;
  title: string;
  status: CrawlItemStatus;
  /** ページ上から検出したエピソード総数 */
  discoveredEpisodes?: number;
  /** 今回のクロールで新たに既読になったエピソード数 */
  newlyMarkedWatched?: number;
  /** スキップ理由・完了サマリー・エラー内容などの表示用メッセージ */
  message?: string;
}

/**
 * 既読クロール全体のリアルタイム進捗状態。
 * chrome.storage.local（別キー）に保存し、ミニ画面オーバーレイと Side Panel の双方へ即時同期します。
 */
export interface CrawlState {
  status: 'idle' | 'running' | 'completed' | 'cancelled' | 'error';
  /** クロール用ミニポップアップウィンドウのID */
  windowId?: number;
  /** ミニ画面内で巡回中のタブID */
  tabId?: number;
  startedAt?: string;
  finishedAt?: string;
  /** クロール対象（URL設定済み）の総作品数 */
  totalCount: number;
  /** 処理完了した作品数 */
  completedCount: number;
  /** 現在処理中の作品番号（1始まり） */
  currentIndex: number;
  /** 現在処理中の作品ID */
  currentItemId?: string;
  /** 現在処理中の作品名（進捗オーバーレイ・Side Panelに表示） */
  currentTitle?: string;
  /** 現在の処理フェーズ */
  currentPhase?: CrawlPhase;
  /** 全対象作品ごとの進捗・結果リスト */
  items: CrawlItemResult[];
  /** 全体エラーやスキップ件数などの補足メッセージ */
  lastError?: string;
}

/** 外部検索プロバイダー（AniList / TVMaze / TMDB）共通の検索結果 */
export interface ExternalSearchResult {
  provider: 'anilist' | 'tvmaze' | 'tmdb';
  externalId: number;
  mediaType: MediaType;
  title: string;
  originalTitle?: string;
  posterUrl?: string;
  releaseDate?: string;
  overview?: string;
  episodeCount?: number;
}

/** TMDB 検索結果（互換用） */
export interface TmdbSearchResult {
  tmdbId: number;
  mediaType: MediaType;
  title: string;
  originalTitle?: string;
  posterUrl?: string;
  releaseDate?: string;
  overview?: string;
}

/**
 * Background / Content Script / Side Panel 間で送受信するランタイムメッセージ定義。
 */
export type RuntimeMessage =
  | { type: 'SYNC_ALL' }
  | { type: 'SYNC_ITEM'; itemId: string }
  | { type: 'START_PRIME_CRAWL'; itemId?: string; focusWindow?: boolean }
  | { type: 'CANCEL_CRAWL' }
  | { type: 'GET_CRAWL_STATE' }
  | { type: 'CLEAR_CRAWL_STATE' }
  | { type: 'FOCUS_CRAWL_WINDOW' }
  | { type: 'IS_CRAWL_TAB' }
  | { type: 'CRAWL_SCAN_PAGE'; crawlState: CrawlState }
  | { type: 'OPEN_SIDEPANEL'; pageInfo?: PrimePageInfo }
  | { type: 'GET_ACTIVE_PRIME_PAGE' }
  | { type: 'GET_PRIME_HISTORY_FROM_TAB'; autoScroll?: boolean; maxScrollSteps?: number }
  | { type: 'QUICK_ADD_MANUAL'; pageInfo: PrimePageInfo }
  | { type: 'GET_PAGE_TRACK_STATUS'; url: string; title: string }
  | {
      type: 'RECORD_WATCH_PROGRESS';
      pageInfo: PrimePageInfo;
      deltaSeconds: number;
      currentEpisodeNumber?: number;
    };
