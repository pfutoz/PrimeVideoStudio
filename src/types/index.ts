export type MediaType = 'tv' | 'movie';
export type WatchStatus = 'watching' | 'plan_to_watch' | 'completed' | 'on_hold';
export type ItemSource = 'anilist' | 'tvmaze' | 'prime' | 'tmdb' | 'manual';

export interface Episode {
  id: string;
  seasonNumber: number;
  episodeNumber: number;
  name: string;
  airDate?: string; // "YYYY-MM-DD"
  watched: boolean;
  watchedAt?: string; // ISO8601
}

export interface Season {
  seasonNumber: number;
  name: string;
  episodes: Episode[];
}

export interface PrimeAvailability {
  flatrate: boolean; // Prime 見放題
  rent: boolean;     // レンタル
  buy: boolean;      // 購入
  checkedAt: string; // ISO8601
}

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
  primeVideoUrl?: string;
  status: WatchStatus;
  seasons: Season[];
  movieWatched?: boolean;
  releaseDate?: string; // "YYYY-MM-DD"
  nextAiringAt?: string; // ISO8601
  primeAvailability?: PrimeAvailability;
  manualNote?: string;
  autoAdded?: boolean;
  addedAt: string;
  lastSyncedAt?: string;
}

export interface WatchHistoryEntry {
  url: string;
  title: string;
  posterUrl?: string;
  watchedSeconds: number;
  lastWatchedAt: string; // ISO8601
  detectedEpisodes?: Array<{ episodeNumber: number; name: string }>;
}

export interface AppSettings {
  autoRegisterOnWatch: boolean;
  autoRegisterThresholdMinutes: number;
  autoMarkWatchedOnPlayback: boolean;
  autoSyncEnabled: boolean;
  syncIntervalHours: number;
  region: string;
  tmdbApiKey: string; // Optional
}

export interface StorageSchema {
  items: TrackedItem[];
  watchHistory: WatchHistoryEntry[];
  settings: AppSettings;
  lastGlobalSyncAt?: string;
  pendingQuickAdd?: PrimePageInfo | null;
}

export interface PrimePageInfo {
  title: string;
  url: string;
  posterUrl?: string;
  episodes?: Array<{ episodeNumber: number; name: string }>;
  isPrimeVideoPage: boolean;
  detectedAt: string;
}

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

export interface TmdbSearchResult {
  tmdbId: number;
  mediaType: MediaType;
  title: string;
  originalTitle?: string;
  posterUrl?: string;
  releaseDate?: string;
  overview?: string;
}

export type RuntimeMessage =
  | { type: 'SYNC_ALL' }
  | { type: 'SYNC_ITEM'; itemId: string }
  | { type: 'OPEN_SIDEPANEL'; pageInfo?: PrimePageInfo }
  | { type: 'GET_ACTIVE_PRIME_PAGE' }
  | { type: 'GET_PRIME_HISTORY_FROM_TAB' }
  | { type: 'QUICK_ADD_MANUAL'; pageInfo: PrimePageInfo }
  | { type: 'GET_PAGE_TRACK_STATUS'; url: string; title: string }
  | {
      type: 'RECORD_WATCH_PROGRESS';
      pageInfo: PrimePageInfo;
      deltaSeconds: number;
      currentEpisodeNumber?: number;
    };
