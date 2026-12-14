import { fetchAniListItemDetails } from '../lib/anilist';
import {
  getTotalBadgeCount,
  getUnwatchedReleasedCount,
  mergePrimeCrawlResult,
  toggleEpisodeWatched,
} from '../lib/episodes';
import { normalizePrimeVideoUrl } from '../lib/primeParser';
import {
  createItemFromPrimePage,
  loadStorage,
  recordWatchHistory,
  saveStorage,
  setPendingQuickAdd,
  upsertItem,
} from '../lib/storage';
import { fetchTmdbItemDetails } from '../lib/tmdb';
import { fetchTvMazeItemDetails } from '../lib/tvmaze';
import type { RuntimeMessage, TrackedItem } from '../types';
import {
  cancelPrimeCrawl,
  focusCrawlWindow,
  getCrawlState,
  isCrawlTab,
  resetCrawlState,
  startPrimeCrawl,
} from './crawler';

/** 外部API（AniList / TVMaze / TMDB）の定期新着チェック用アラーム名 */
const SYNC_ALARM_NAME = 'pvs-auto-sync';
/** Prime Video お気に入り作品の定期既読クロール用アラーム名 */
const CRAWL_ALARM_NAME = 'pvs-auto-crawl';

/** 登録作品一覧から未視聴公開済み話数を集計し、ツールバーアイコンのバッジを更新します */
async function updateBadgeFromItems(items: TrackedItem[]): Promise<void> {
  const count = getTotalBadgeCount(items);
  await chrome.action.setBadgeText({
    text: count > 0 ? (count > 99 ? '99+' : String(count)) : '',
  });
  await chrome.action.setBadgeBackgroundColor({ color: '#00A8E1' });
  await chrome.action.setBadgeTextColor({ color: '#FFFFFF' });
}

/** ユーザー設定に応じて定期新着チェック＆定期既読クロールのアラームを再スケジュールします */
async function scheduleSyncAlarm(): Promise<void> {
  const store = await loadStorage();
  await chrome.alarms.clear(SYNC_ALARM_NAME);
  if (store.settings.autoSyncEnabled) {
    const periodInMinutes = Math.max(30, store.settings.syncIntervalHours * 60);
    await chrome.alarms.create(SYNC_ALARM_NAME, { periodInMinutes });
  }

  await chrome.alarms.clear(CRAWL_ALARM_NAME);
  if (store.settings.autoCrawlWatchedEnabled) {
    const crawlPeriod = Math.max(60, store.settings.crawlIntervalHours * 60);
    await chrome.alarms.create(CRAWL_ALARM_NAME, { periodInMinutes: crawlPeriod });
  }
}

async function syncOne(item: TrackedItem, tmdbApiKey: string, region: string): Promise<TrackedItem | null> {
  if (item.source === 'anilist' && item.anilistId) {
    return await fetchAniListItemDetails(item.anilistId, item);
  }
  if (item.source === 'tvmaze' && item.tvmazeId) {
    return await fetchTvMazeItemDetails(item.tvmazeId, item);
  }
  if (item.source === 'tmdb' && item.tmdbId) {
    if (!tmdbApiKey.trim()) return null;
    return await fetchTmdbItemDetails(item.tmdbId, item.mediaType, tmdbApiKey, region, item);
  }
  return null;
}

async function syncAllItems(): Promise<{
  ok: boolean;
  syncedCount: number;
  errors: string[];
}> {
  const store = await loadStorage();
  const apiKey = store.settings.tmdbApiKey.trim();
  const region = store.settings.region || 'JP';

  const syncable = store.items.filter(
    (i) =>
      (i.source === 'anilist' && i.anilistId) ||
      (i.source === 'tvmaze' && i.tvmazeId) ||
      (i.source === 'tmdb' && i.tmdbId && apiKey)
  );

  if (syncable.length === 0) {
    await saveStorage({ ...store, lastGlobalSyncAt: new Date().toISOString() });
    return { ok: true, syncedCount: 0, errors: [] };
  }

  const errors: string[] = [];
  let syncedCount = 0;
  const updatedMap = new Map<string, TrackedItem>();

  for (const item of syncable) {
    try {
      const updated = await syncOne(item, apiKey, region);
      if (updated) {
        updatedMap.set(item.id, updated);
        syncedCount += 1;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`${item.title}: ${msg}`);
    }
  }

  const latestStore = await loadStorage();
  const nextItems = latestStore.items.map((item) => updatedMap.get(item.id) ?? item);

  await saveStorage({
    ...latestStore,
    items: nextItems,
    lastGlobalSyncAt: new Date().toISOString(),
  });
  await updateBadgeFromItems(nextItems);

  return { ok: errors.length === 0, syncedCount, errors };
}

async function syncSingleItem(itemId: string): Promise<{
  ok: boolean;
  item?: TrackedItem;
  error?: string;
}> {
  const store = await loadStorage();
  const target = store.items.find((i) => i.id === itemId);
  if (!target) return { ok: false, error: '対象の作品が見つかりません。' };

  try {
    const updated = await syncOne(target, store.settings.tmdbApiKey, store.settings.region || 'JP');
    if (!updated) {
      return { ok: false, error: 'この作品は自動同期対象外です（Prime Videoページを開くと話数が更新されます）。' };
    }
    const nextItems = await upsertItem(updated);
    await updateBadgeFromItems(nextItems);
    return { ok: true, item: updated };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function findMatchingTrackedItem(items: TrackedItem[], url: string, title: string): TrackedItem | undefined {
  const normUrl = normalizePrimeVideoUrl(url);
  const normTitle = title.trim().toLowerCase();
  return items.find((item) => {
    if (item.primeVideoUrl && normalizePrimeVideoUrl(item.primeVideoUrl) === normUrl) {
      return true;
    }
    if (normTitle && item.title.trim().toLowerCase() === normTitle) {
      return true;
    }
    return false;
  });
}

chrome.runtime.onInstalled.addListener(async () => {
  try {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  } catch {
    // Ignore on older Chrome versions
  }
  const store = await loadStorage();
  await updateBadgeFromItems(store.items);
  await scheduleSyncAlarm();
});

chrome.runtime.onStartup.addListener(async () => {
  const store = await loadStorage();
  await updateBadgeFromItems(store.items);
  await scheduleSyncAlarm();
});

// 定期アラーム発火時のハンドラ（外部API新着チェック / 既読クロール）
chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === SYNC_ALARM_NAME) {
    await syncAllItems();
  }
  if (alarm.name === CRAWL_ALARM_NAME) {
    // 定期実行時は作業を邪魔しないよう非フォーカスでミニ画面を開く
    await startPrimeCrawl({ focusWindow: false }, updateBadgeFromItems);
  }
});

// ストレージ更新時にバッジ件数とアラーム設定を最新化
chrome.storage.onChanged.addListener(async (changes, areaName) => {
  if (areaName !== 'local' || !changes.primeVideoStudioData) return;
  const store = await loadStorage();
  await updateBadgeFromItems(store.items);
  await scheduleSyncAlarm();
});

// Side Panel / Content Script からの各種ランタイムメッセージを処理
chrome.runtime.onMessage.addListener((message: RuntimeMessage, sender, sendResponse) => {
  (async () => {
    switch (message.type) {
      case 'SYNC_ALL': {
        const result = await syncAllItems();
        sendResponse(result);
        break;
      }
      case 'SYNC_ITEM': {
        const result = await syncSingleItem(message.itemId);
        sendResponse(result);
        break;
      }
      case 'START_PRIME_CRAWL': {
        void startPrimeCrawl(
          { itemId: message.itemId, focusWindow: message.focusWindow ?? true },
          updateBadgeFromItems
        );
        const state = await getCrawlState();
        sendResponse({ ok: true, state });
        break;
      }
      case 'CANCEL_CRAWL': {
        const state = await cancelPrimeCrawl();
        sendResponse({ ok: true, state });
        break;
      }
      case 'GET_CRAWL_STATE': {
        const state = await getCrawlState();
        sendResponse({ ok: true, state });
        break;
      }
      case 'CLEAR_CRAWL_STATE': {
        await resetCrawlState();
        sendResponse({ ok: true });
        break;
      }
      case 'FOCUS_CRAWL_WINDOW': {
        const ok = await focusCrawlWindow();
        sendResponse({ ok });
        break;
      }
      case 'IS_CRAWL_TAB': {
        const crawlTab = isCrawlTab(sender.tab?.id);
        const state = crawlTab ? await getCrawlState() : undefined;
        sendResponse({ isCrawlTab: crawlTab, state });
        break;
      }
      case 'OPEN_SIDEPANEL': {
        if (message.pageInfo) {
          await setPendingQuickAdd(message.pageInfo);
        }
        const windowId = sender.tab?.windowId;
        if (windowId !== undefined) {
          try {
            await chrome.sidePanel.open({ windowId });
          } catch {
            // Requires user gesture
          }
        }
        sendResponse({ ok: true });
        break;
      }
      case 'GET_PAGE_TRACK_STATUS': {
        const store = await loadStorage();
        const match = findMatchingTrackedItem(store.items, message.url, message.title);
        if (!match) {
          sendResponse({ tracked: false });
        } else {
          sendResponse({
            tracked: true,
            itemId: match.id,
            title: match.title,
            unwatchedCount: getUnwatchedReleasedCount(match),
          });
        }
        break;
      }
      case 'QUICK_ADD_MANUAL': {
        const created = createItemFromPrimePage({
          title: message.pageInfo.title,
          url: message.pageInfo.url,
          posterUrl: message.pageInfo.posterUrl,
          detectedEpisodes: message.pageInfo.episodes,
        });
        await upsertItem(created);
        sendResponse({ ok: true, item: created });
        break;
      }
      case 'RECORD_WATCH_PROGRESS': {
        const { pageInfo, deltaSeconds, currentEpisodeNumber } = message;
        if (!pageInfo.title) {
          sendResponse({ ok: false });
          break;
        }

        // 1. Always update watch history
        const { entry } = await recordWatchHistory(pageInfo, deltaSeconds);

        const store = await loadStorage();
        const existing = findMatchingTrackedItem(store.items, pageInfo.url, pageInfo.title);
        const thresholdSeconds = Math.max(30, store.settings.autoRegisterThresholdMinutes * 60);

        // 2. If already tracked, merge newly discovered Prime Video episodes & optionally mark playing episode watched
        if (existing) {
          let nextItem = existing;
          let changed = false;

          if (pageInfo.episodes && pageInfo.episodes.length > 0) {
            const merged = mergePrimeCrawlResult(nextItem, {
              episodes: pageInfo.episodes,
              movieWatched: pageInfo.movieWatched,
              posterUrl: pageInfo.posterUrl,
            });
            if (merged.changed) {
              nextItem = merged.item;
              changed = true;
            }
          }

          if (
            store.settings.autoMarkWatchedOnPlayback &&
            currentEpisodeNumber !== undefined &&
            entry.watchedSeconds >= thresholdSeconds
          ) {
            const ep = nextItem.seasons
              .flatMap((s) => s.episodes)
              .find((e) => e.episodeNumber === currentEpisodeNumber);
            if (ep && !ep.watched) {
              nextItem = toggleEpisodeWatched(nextItem, ep.id, true);
              changed = true;
            }
          }

          if (changed) {
            await upsertItem(nextItem);
          }

          sendResponse({ ok: true, autoRegistered: false, watchedSeconds: entry.watchedSeconds });
          break;
        }

        // 3. Not tracked yet: auto-register if watched time reached threshold!
        if (store.settings.autoRegisterOnWatch && entry.watchedSeconds >= thresholdSeconds) {
          const created = createItemFromPrimePage({
            title: pageInfo.title,
            url: pageInfo.url,
            posterUrl: pageInfo.posterUrl ?? entry.posterUrl,
            detectedEpisodes: pageInfo.episodes ?? entry.detectedEpisodes,
            autoAdded: true,
            watchedEpisodeNumber: store.settings.autoMarkWatchedOnPlayback
              ? currentEpisodeNumber
              : undefined,
          });
          await upsertItem(created);
          sendResponse({
            ok: true,
            autoRegistered: true,
            item: created,
            watchedSeconds: entry.watchedSeconds,
          });
          break;
        }

        sendResponse({ ok: true, autoRegistered: false, watchedSeconds: entry.watchedSeconds });
        break;
      }
      default:
        sendResponse({ ok: false });
    }
  })();

  return true;
});
