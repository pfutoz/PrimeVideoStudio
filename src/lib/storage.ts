import type {
  AppSettings,
  PrimePageInfo,
  StorageSchema,
  TrackedItem,
  WatchHistoryEntry,
} from '../types';
import { normalizePrimeVideoUrl } from './primeParser';

export const DEFAULT_SETTINGS: AppSettings = {
  autoRegisterOnWatch: true,
  autoRegisterThresholdMinutes: 3,
  autoMarkWatchedOnPlayback: true,
  autoSyncEnabled: true,
  syncIntervalHours: 6,
  region: 'JP',
  tmdbApiKey: '',
};

const STORAGE_KEY = 'primeVideoStudioData';
const MAX_HISTORY_ENTRIES = 50;

export async function loadStorage(): Promise<StorageSchema> {
  const raw = await chrome.storage.local.get(STORAGE_KEY);
  const data = raw[STORAGE_KEY] as Partial<StorageSchema> | undefined;
  return {
    items: Array.isArray(data?.items) ? data.items : [],
    watchHistory: Array.isArray(data?.watchHistory) ? data.watchHistory : [],
    settings: {
      ...DEFAULT_SETTINGS,
      ...(data?.settings ?? {}),
    },
    lastGlobalSyncAt: data?.lastGlobalSyncAt,
    pendingQuickAdd: data?.pendingQuickAdd ?? null,
  };
}

export async function saveStorage(data: StorageSchema): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEY]: data });
}

export async function upsertItem(item: TrackedItem): Promise<TrackedItem[]> {
  const store = await loadStorage();
  const idx = store.items.findIndex((x) => x.id === item.id);
  const nextItems =
    idx >= 0
      ? store.items.map((x, i) => (i === idx ? item : x))
      : [item, ...store.items];
  await saveStorage({ ...store, items: nextItems });
  return nextItems;
}

export async function deleteItem(itemId: string): Promise<TrackedItem[]> {
  const store = await loadStorage();
  const nextItems = store.items.filter((x) => x.id !== itemId);
  await saveStorage({ ...store, items: nextItems });
  return nextItems;
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  const store = await loadStorage();
  await saveStorage({ ...store, settings });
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

export function exportBackupJson(store: Pick<StorageSchema, 'items' | 'settings'>): string {
  const payload = {
    version: 2,
    exportedAt: new Date().toISOString(),
    items: store.items,
    settings: {
      ...store.settings,
      tmdbApiKey: '',
    },
  };
  return JSON.stringify(payload, null, 2);
}

export function parseImportBackupJson(jsonText: string): TrackedItem[] {
  const parsed = JSON.parse(jsonText) as { items?: unknown };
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
  return validItems;
}

export function createItemFromPrimePage(params: {
  title: string;
  url: string;
  posterUrl?: string;
  detectedEpisodes?: Array<{ episodeNumber: number; name: string }>;
  autoAdded?: boolean;
  watchedEpisodeNumber?: number;
}): TrackedItem {
  const nowIso = new Date().toISOString();
  const id = `prime-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  const eps =
    params.detectedEpisodes && params.detectedEpisodes.length > 0
      ? params.detectedEpisodes
      : [{ episodeNumber: 1, name: '第1話' }];

  const episodes = eps.map((e) => {
    const isWatched =
      params.watchedEpisodeNumber !== undefined &&
      e.episodeNumber === params.watchedEpisodeNumber;
    return {
      id: `${id}-s1-e${e.episodeNumber}`,
      seasonNumber: 1,
      episodeNumber: e.episodeNumber,
      name: e.name || `第${e.episodeNumber}話`,
      watched: isWatched,
      watchedAt: isWatched ? nowIso : undefined,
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
