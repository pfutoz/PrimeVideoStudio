import type {
  AppSettings,
  CrawlState,
  PrimeDetectedEpisode,
  PrimePageInfo,
  StorageSchema,
  TrackedItem,
  WatchHistoryEntry,
} from '../types';
import { normalizePrimeVideoUrl } from './primeParser';
import { mergeSnapshots } from './sync/merge';
import {
  deriveSpaceId,
  generateDeviceId,
  SYNC_SCHEMA_VERSION,
  type SyncSnapshot,
} from './sync/types';

/** 拡張機能の初期設定値 */
export const DEFAULT_SETTINGS: AppSettings = {
  autoRegisterOnWatch: true,
  autoRegisterThresholdMinutes: 3,
  autoMarkWatchedOnPlayback: true,
  autoSyncEnabled: true,
  syncIntervalHours: 6,
  autoCrawlWatchedEnabled: false,
  crawlIntervalHours: 12,
  syncProvider: 'local',
  syncKey: '',
  syncToken: '',
  syncEndpointUrl: '',
  region: 'JP',
  tmdbApiKey: '',
};

/** chrome.storage.local のメインデータ保存キー */
export const STORAGE_KEY = 'primeVideoStudioData';
/** クロール進捗状態をリアルタイム共有するための専用キー */
export const CRAWL_STATE_KEY = 'primeVideoStudioCrawlState';
const MAX_HISTORY_ENTRIES = 50;

/** 待機中のクロール進捗初期状態 */
export const INITIAL_CRAWL_STATE: CrawlState = {
  status: 'idle',
  totalCount: 0,
  completedCount: 0,
  currentIndex: 0,
  items: [],
};

/**
 * ストレージからアプリ全体データを読み込みます。
 * 旧バージョン（v1/v2）のデータには deviceId や deletedItems を自動補完し、初回のみ永続化します。
 */
export async function loadStorage(): Promise<StorageSchema> {
  const raw = await chrome.storage.local.get(STORAGE_KEY);
  const data = raw[STORAGE_KEY] as Partial<StorageSchema> | undefined;
  const needsDeviceId = !data?.deviceId;
  const deviceId = data?.deviceId || generateDeviceId();

  const normalized: StorageSchema = {
    schemaVersion: SYNC_SCHEMA_VERSION,
    deviceId,
    items: Array.isArray(data?.items) ? data.items : [],
    deletedItems:
      data?.deletedItems && typeof data.deletedItems === 'object' ? data.deletedItems : {},
    watchHistory: Array.isArray(data?.watchHistory) ? data.watchHistory : [],
    settings: {
      ...DEFAULT_SETTINGS,
      ...(data?.settings ?? {}),
    },
    syncMeta: data?.syncMeta,
    lastGlobalSyncAt: data?.lastGlobalSyncAt,
    pendingQuickAdd: data?.pendingQuickAdd ?? null,
  };

  // 初回起動・マイグレーション時は生成した deviceId を即座に保存して端末IDを固定化する
  if (needsDeviceId) {
    await chrome.storage.local.set({ [STORAGE_KEY]: normalized });
  }

  return normalized;
}

/** アプリ全体データをスキーマバージョン付きで保存します */
export async function saveStorage(data: StorageSchema): Promise<void> {
  await chrome.storage.local.set({
    [STORAGE_KEY]: {
      ...data,
      schemaVersion: SYNC_SCHEMA_VERSION,
    },
  });
}

/** 現在の既読クロール進捗状態を読み込みます */
export async function loadCrawlState(): Promise<CrawlState> {
  const raw = await chrome.storage.local.get(CRAWL_STATE_KEY);
  const data = raw[CRAWL_STATE_KEY] as CrawlState | undefined;
  if (!data || typeof data !== 'object') return INITIAL_CRAWL_STATE;
  return {
    ...INITIAL_CRAWL_STATE,
    ...data,
    items: Array.isArray(data.items) ? data.items : [],
  };
}

/** 既読クロール進捗状態を保存し、Side Panel とミニ画面オーバーレイへ変更を通知します */
export async function saveCrawlState(state: CrawlState): Promise<void> {
  await chrome.storage.local.set({ [CRAWL_STATE_KEY]: state });
}

/** 既読クロール進捗状態を初期状態（idle）へリセットします */
export async function clearCrawlState(): Promise<void> {
  await chrome.storage.local.set({ [CRAWL_STATE_KEY]: INITIAL_CRAWL_STATE });
}

/**
 * 作品を新規登録または更新します。
 * 端末間マージ用に updatedAt を付与し、過去に削除されていたIDであればトゥームストーンを解除します。
 */
export async function upsertItem(item: TrackedItem): Promise<TrackedItem[]> {
  const store = await loadStorage();
  const nowIso = new Date().toISOString();
  const stamped: TrackedItem = {
    ...item,
    updatedAt: item.updatedAt ?? nowIso,
  };
  const idx = store.items.findIndex((x) => x.id === stamped.id);
  const nextItems =
    idx >= 0
      ? store.items.map((x, i) => (i === idx ? stamped : x))
      : [stamped, ...store.items];
  const nextDeleted = { ...store.deletedItems };
  delete nextDeleted[stamped.id];
  await saveStorage({ ...store, items: nextItems, deletedItems: nextDeleted });
  return nextItems;
}

/**
 * 作品を削除し、他ブラウザ・PCへ削除を伝播させるためのトゥームストーン（削除日時）を記録します。
 */
export async function deleteItem(itemId: string): Promise<TrackedItem[]> {
  const store = await loadStorage();
  const nextItems = store.items.filter((x) => x.id !== itemId);
  const nextDeleted = {
    ...store.deletedItems,
    [itemId]: new Date().toISOString(),
  };
  await saveStorage({ ...store, items: nextItems, deletedItems: nextDeleted });
  return nextItems;
}

/**
 * 登録されているすべての作品を一括削除し、各作品のトゥームストーン（削除日時）を記録します。
 * 設定・端末ID・視聴履歴などは維持します。
 */
export async function deleteAllItems(): Promise<number> {
  const store = await loadStorage();
  const deletedCount = store.items.length;
  if (deletedCount === 0) {
    return 0;
  }
  const nowIso = new Date().toISOString();
  const nextDeleted = { ...store.deletedItems };
  for (const item of store.items) {
    nextDeleted[item.id] = nowIso;
  }
  await saveStorage({ ...store, items: [], deletedItems: nextDeleted });
  return deletedCount;
}

/**
 * 設定を保存します。同期キーが設定されている場合は対応する同期空間ID（spaceId）も同時に再計算して保存します。
 */
export async function saveSettings(settings: AppSettings): Promise<void> {
  const store = await loadStorage();
  const spaceId = await deriveSpaceId(settings.syncKey);
  await saveStorage({
    ...store,
    settings,
    syncMeta: {
      ...(store.syncMeta ?? {}),
      spaceId,
    },
  });
}

export async function setPendingQuickAdd(pageInfo: PrimePageInfo | null): Promise<void> {
  const store = await loadStorage();
  await saveStorage({ ...store, pendingQuickAdd: pageInfo });
}

export async function recordWatchHistory(
  pageInfo: PrimePageInfo,
  deltaSeconds: number
): Promise<{ entry: WatchHistoryEntry; history: WatchHistoryEntry[] }> {
  const store = await loadStorage();
  const normUrl = normalizePrimeVideoUrl(pageInfo.url);
  const nowIso = new Date().toISOString();

  const existing = store.watchHistory.find(
    (h) =>
      normalizePrimeVideoUrl(h.url) === normUrl ||
      h.title.trim().toLowerCase() === pageInfo.title.trim().toLowerCase()
  );

  const entry: WatchHistoryEntry = {
    url: normUrl,
    title: pageInfo.title,
    posterUrl: pageInfo.posterUrl ?? existing?.posterUrl,
    watchedSeconds: (existing?.watchedSeconds ?? 0) + Math.max(0, deltaSeconds),
    lastWatchedAt: nowIso,
    detectedEpisodes:
      pageInfo.episodes && pageInfo.episodes.length > 0
        ? pageInfo.episodes
        : existing?.detectedEpisodes,
  };

  const filtered = store.watchHistory.filter((h) => h !== existing);
  const nextHistory = [entry, ...filtered].slice(0, MAX_HISTORY_ENTRIES);
  await saveStorage({ ...store, watchHistory: nextHistory });
  return { entry, history: nextHistory };
}

export async function clearWatchHistory(): Promise<void> {
  const store = await loadStorage();
  await saveStorage({ ...store, watchHistory: [] });
}

/** 現在のローカルストレージを同期用スナップショット（秘匿トークンは除外）へ変換します */
export function toSyncSnapshot(store: StorageSchema): SyncSnapshot {
  return {
    schemaVersion: store.schemaVersion || SYNC_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    deviceId: store.deviceId,
    spaceId: store.syncMeta?.spaceId,
    items: store.items,
    deletedItems: store.deletedItems ?? {},
    settings: {
      ...store.settings,
      // セキュリティ保護のため認証トークンとAPIキーはエクスポートしない
      syncToken: '',
      tmdbApiKey: '',
    },
  };
}

/** 作品データ・削除トゥームストーン・設定を v3 スナップショット形式の JSON 文字列へ変換します */
export function exportBackupJson(
  store: Pick<StorageSchema, 'items' | 'settings'> & Partial<Pick<StorageSchema, 'deviceId' | 'deletedItems' | 'syncMeta'>>
): string {
  const payload: SyncSnapshot & { version: number } = {
    version: SYNC_SCHEMA_VERSION,
    schemaVersion: SYNC_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    deviceId: store.deviceId || 'local',
    spaceId: store.syncMeta?.spaceId,
    items: store.items,
    deletedItems: store.deletedItems ?? {},
    settings: {
      ...store.settings,
      syncToken: '',
      tmdbApiKey: '',
    },
  };
  return JSON.stringify(payload, null, 2);
}

/**
 * バックアップ JSON（v2 / v3 両対応）をパースして SyncSnapshot として返します。
 */
export function parseImportSnapshotJson(jsonText: string): SyncSnapshot {
  const parsed = JSON.parse(jsonText) as Partial<SyncSnapshot> & {
    version?: number;
    items?: unknown;
  };
  if (!parsed || !Array.isArray(parsed.items)) {
    throw new Error('バックアップJSONの形式が正しくありません（items配列が見つかりません）。');
  }
  const validItems: TrackedItem[] = [];
  for (const raw of parsed.items) {
    if (
      raw &&
      typeof raw === 'object' &&
      typeof (raw as TrackedItem).id === 'string' &&
      typeof (raw as TrackedItem).title === 'string' &&
      ((raw as TrackedItem).mediaType === 'tv' || (raw as TrackedItem).mediaType === 'movie')
    ) {
      validItems.push(raw as TrackedItem);
    }
  }
  const deletedItems: Record<string, string> = {};
  if (parsed.deletedItems && typeof parsed.deletedItems === 'object') {
    for (const [k, v] of Object.entries(parsed.deletedItems)) {
      if (typeof v === 'string') deletedItems[k] = v;
    }
  }
  return {
    schemaVersion: parsed.schemaVersion ?? parsed.version ?? 2,
    exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : new Date().toISOString(),
    deviceId: typeof parsed.deviceId === 'string' ? parsed.deviceId : 'imported',
    spaceId: typeof parsed.spaceId === 'string' ? parsed.spaceId : undefined,
    items: validItems,
    deletedItems,
  };
}

export function parseImportBackupJson(jsonText: string): TrackedItem[] {
  return parseImportSnapshotJson(jsonText).items;
}

/**
 * インポートされたスナップショットを mergeSnapshots() でローカルデータと安全に統合し保存します。
 * 単純な上書きではなく、両端末の既読履歴や削除トゥームストーンを反映します。
 */
export async function importSnapshotMerged(remoteSnapshot: SyncSnapshot): Promise<{
  items: TrackedItem[];
  addedFromRemote: number;
  updatedFromRemote: number;
  deletedByTombstone: number;
}> {
  const store = await loadStorage();
  const localSnapshot = toSyncSnapshot(store);
  const merged = mergeSnapshots(localSnapshot, remoteSnapshot);
  await saveStorage({
    ...store,
    items: merged.snapshot.items,
    deletedItems: merged.snapshot.deletedItems,
  });
  return {
    items: merged.snapshot.items,
    addedFromRemote: merged.addedFromRemote,
    updatedFromRemote: merged.updatedFromRemote,
    deletedByTombstone: merged.deletedByTombstone,
  };
}

export function createItemFromPrimePage(params: {
  title: string;
  url: string;
  posterUrl?: string;
  detectedEpisodes?: PrimeDetectedEpisode[];
  autoAdded?: boolean;
  watchedEpisodeNumber?: number;
}): TrackedItem {
  const nowIso = new Date().toISOString();
  const id = `prime-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  const eps: PrimeDetectedEpisode[] =
    params.detectedEpisodes && params.detectedEpisodes.length > 0
      ? params.detectedEpisodes
      : [{ episodeNumber: 1, name: '第1話' }];

  const episodes = eps.map((e) => {
    const isWatched =
      Boolean(e.watched) ||
      (params.watchedEpisodeNumber !== undefined &&
        e.episodeNumber === params.watchedEpisodeNumber);
    return {
      id: `${id}-s1-e${e.episodeNumber}`,
      seasonNumber: e.seasonNumber ?? 1,
      episodeNumber: e.episodeNumber,
      name: e.name || `第${e.episodeNumber}話`,
      watched: isWatched,
      watchedAt: isWatched ? nowIso : undefined,
      updatedAt: nowIso,
    };
  });

  return {
    id,
    source: 'prime',
    mediaType: 'tv',
    title: params.title.trim(),
    posterUrl: params.posterUrl,
    primeVideoUrl: normalizePrimeVideoUrl(params.url),
    status: 'watching',
    seasons: [
      {
        seasonNumber: 1,
        name: 'シーズン 1',
        episodes,
      },
    ],
    autoAdded: params.autoAdded,
    addedAt: nowIso,
    updatedAt: nowIso,
    lastSyncedAt: nowIso,
  };
}

export function createManualItem(params: {
  title: string;
  mediaType: 'tv' | 'movie';
  episodeCount?: number;
  primeVideoUrl?: string;
  manualNote?: string;
}): TrackedItem {
  const nowIso = new Date().toISOString();
  const id = `manual-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  if (params.mediaType === 'movie') {
    return {
      id,
      source: 'manual',
      mediaType: 'movie',
      title: params.title.trim(),
      primeVideoUrl: params.primeVideoUrl?.trim() || undefined,
      status: 'plan_to_watch',
      seasons: [],
      movieWatched: false,
      manualNote: params.manualNote?.trim() || undefined,
      addedAt: nowIso,
    };
  }

  const count = Math.max(1, Math.min(200, params.episodeCount ?? 1));
  const episodes = Array.from({ length: count }, (_, idx) => ({
    id: `${id}-s1-e${idx + 1}`,
    seasonNumber: 1,
    episodeNumber: idx + 1,
    name: `第${idx + 1}話`,
    watched: false,
  }));

  return {
    id,
    source: 'manual',
    mediaType: 'tv',
    title: params.title.trim(),
    primeVideoUrl: params.primeVideoUrl?.trim() || undefined,
    status: 'watching',
    seasons: [
      {
        seasonNumber: 1,
        name: 'シーズン 1',
        episodes,
      },
    ],
    manualNote: params.manualNote?.trim() || undefined,
    addedAt: nowIso,
  };
}
