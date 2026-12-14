import { mergePrimeCrawlResult } from '../lib/episodes';
import {
  clearCrawlState,
  INITIAL_CRAWL_STATE,
  loadCrawlState,
  loadStorage,
  saveCrawlState,
  upsertItem,
} from '../lib/storage';
import type {
  CrawlItemResult,
  CrawlState,
  PrimePageInfo,
  RuntimeMessage,
  TrackedItem,
} from '../types';

/** 現在実行中のクロールジョブID（0 の場合は待機中。二重起動防止に使用） */
let activeRunId = 0;
/** 中断ボタン押下またはミニ画面クローズ時に true になるキャンセルフラグ */
let cancelRequested = false;
/** クロール用ミニポップアップウィンドウのID */
let activeWindowId: number | undefined;
/** クロール用ミニ画面内で巡回に使用しているタブID */
let activeTabId: number | undefined;

/** 指定ミリ秒だけ非同期待機するユーティリティ */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 指定されたタブIDが現在クロール専用のミニ画面タブかどうかを判定します */
export function isCrawlTab(tabId?: number): boolean {
  return tabId !== undefined && activeTabId !== undefined && tabId === activeTabId;
}

/**
 * 現在のクロール進捗状態を取得します。
 * Service Worker の強制終了・再起動などで running のまま取り残された状態があれば自動的に中断扱いへ復旧します。
 */
export async function getCrawlState(): Promise<CrawlState> {
  const state = await loadCrawlState();
  // Service Worker 再起動により実プロセスが消えている場合はキャンセル扱いで安全に復旧
  if (state.status === 'running' && activeRunId === 0) {
    const recovered: CrawlState = {
      ...state,
      status: 'cancelled',
      finishedAt: new Date().toISOString(),
      lastError: 'バックグラウンド処理が再起動されたため中断しました。',
    };
    await saveCrawlState(recovered);
    return recovered;
  }
  return state;
}

/** クロール完了・中断後の結果バナーを閉じるため、待機中（idle）へリセットします */
export async function resetCrawlState(): Promise<void> {
  if (activeRunId !== 0) return;
  await clearCrawlState();
}

/** クロール実行中のミニ画面を前面へフォーカスします */
export async function focusCrawlWindow(): Promise<boolean> {
  if (activeWindowId === undefined) return false;
  try {
    await chrome.windows.update(activeWindowId, { focused: true });
    return true;
  } catch {
    return false;
  }
}

/** 実行中の既読クロールを中断し、ミニ画面を安全に閉じます */
export async function cancelPrimeCrawl(): Promise<CrawlState> {
  cancelRequested = true;
  const winId = activeWindowId;
  const current = await loadCrawlState();
  const next: CrawlState = {
    ...current,
    status: 'cancelled',
    finishedAt: new Date().toISOString(),
  };
  await saveCrawlState(next);
  if (winId !== undefined) {
    try {
      await chrome.windows.remove(winId);
    } catch {
      // 既にユーザーによって閉じられている場合は無視
    }
  }
  return next;
}

/**
 * 指定タブのページ読み込み完了（status === 'complete'）を最大 timeoutMs ミリ秒まで待機します。
 */
function waitForTabComplete(tabId: number, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      chrome.tabs.onUpdated.removeListener(onUpdated);
      clearTimeout(timer);
      resolve(ok);
    };

    const onUpdated = (updatedTabId: number, changeInfo: chrome.tabs.TabChangeInfo) => {
      if (updatedTabId === tabId && changeInfo.status === 'complete') {
        finish(true);
      }
    };

    chrome.tabs.onUpdated.addListener(onUpdated);
    const timer = setTimeout(() => finish(false), timeoutMs);

    chrome.tabs
      .get(tabId)
      .then((tab) => {
        if (tab.status === 'complete' && tab.url && tab.url !== 'about:blank') {
          finish(true);
        }
      })
      .catch(() => finish(false));
  });
}

/**
 * ミニ画面タブ内の Content Script へページスキャン要求（CRAWL_SCAN_PAGE）を送信します。
 * ページ遷移直後は Content Script の初期化が間に合わない場合があるため、最大4回リトライします。
 */
async function requestPageScanWithRetry(
  tabId: number,
  crawlState: CrawlState
): Promise<PrimePageInfo | null> {
  const attempts = 4;
  for (let i = 0; i < attempts; i += 1) {
    if (cancelRequested) return null;
    try {
      const response = (await chrome.tabs.sendMessage(tabId, {
        type: 'CRAWL_SCAN_PAGE',
        crawlState,
      } satisfies RuntimeMessage)) as PrimePageInfo | undefined;
      if (response) return response;
    } catch {
      // 遷移直後で Content Script 未準備の場合は少し待って再試行
      await sleep(600);
    }
  }
  return null;
}

/**
 * お気に入り作品の Prime Video ページをミニポップアップウィンドウで順次巡回し、既読情報を自動取得します。
 * - itemId 指定時はその1作品のみ、未指定時は全お気に入り作品を対象にします。
 * - 進捗（現在処理中のコンテンツ名・件数・フェーズ）は逐次 chrome.storage.local に保存し、
 *   ミニ画面オーバーレイと Side Panel の双方へリアルタイム反映します。
 */
export async function startPrimeCrawl(
  options?: { itemId?: string; focusWindow?: boolean },
  onComplete?: (items: TrackedItem[]) => Promise<void>
): Promise<CrawlState> {
  // 既に別のクロールが進行中なら二重起動せず現在の状態を返す
  if (activeRunId !== 0) {
    return await loadCrawlState();
  }

  const store = await loadStorage();
  const candidates = options?.itemId
    ? store.items.filter((i) => i.id === options.itemId)
    : store.items;

  if (candidates.length === 0) {
    const emptyState: CrawlState = {
      ...INITIAL_CRAWL_STATE,
      status: 'completed',
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      lastError: 'クロール対象のお気に入り作品がありません。',
    };
    await saveCrawlState(emptyState);
    return emptyState;
  }

  const crawlable: TrackedItem[] = [];
  const itemResults: CrawlItemResult[] = candidates.map((item) => {
    if (item.primeVideoUrl && item.primeVideoUrl.trim().length > 0) {
      crawlable.push(item);
      return {
        itemId: item.id,
        title: item.title,
        status: 'pending',
      };
    }
    return {
      itemId: item.id,
      title: item.title,
      status: 'skipped',
      message: 'Prime Video URL 未設定',
    };
  });

  const startedAt = new Date().toISOString();

  if (crawlable.length === 0) {
    const skippedOnly: CrawlState = {
      status: 'completed',
      startedAt,
      finishedAt: new Date().toISOString(),
      totalCount: candidates.length,
      completedCount: candidates.length,
      currentIndex: candidates.length,
      items: itemResults,
      lastError: 'Prime Video URL が設定された作品がありません。',
    };
    await saveCrawlState(skippedOnly);
    return skippedOnly;
  }

  const runId = Date.now();
  activeRunId = runId;
  cancelRequested = false;

  const skippedCount = candidates.length - crawlable.length;
  let state: CrawlState = {
    status: 'running',
    startedAt,
    totalCount: crawlable.length,
    completedCount: 0,
    currentIndex: 0,
    currentItemId: crawlable[0].id,
    currentTitle: crawlable[0].title,
    currentPhase: 'opening',
    items: itemResults,
  };
  await saveCrawlState(state);

  // ユーザーがミニ画面の × ボタンでウィンドウを閉じた場合は即座にクロールを中断する
  const onWindowRemoved = (closedWindowId: number) => {
    if (closedWindowId === activeWindowId) {
      cancelRequested = true;
      activeWindowId = undefined;
      activeTabId = undefined;
    }
  };
  chrome.windows.onRemoved.addListener(onWindowRemoved);

  let loginBlocked = false;

  try {
    // クロール用の小さなポップアップウィンドウ（ミニ画面）を生成
    const win = await chrome.windows.create({
      url: crawlable[0].primeVideoUrl,
      type: 'popup',
      width: 460,
      height: 540,
      focused: options?.focusWindow ?? true,
    });

    const tabId = win.tabs?.[0]?.id;
    if (!win.id || tabId === undefined) {
      throw new Error('クロール用ミニ画面の起動に失敗しました。');
    }

    activeWindowId = win.id;
    activeTabId = tabId;

    state = {
      ...state,
      windowId: win.id,
      tabId,
    };
    await saveCrawlState(state);

    for (let idx = 0; idx < crawlable.length; idx += 1) {
      if (cancelRequested || activeRunId !== runId) break;

      const target = crawlable[idx];
      const updateItemResult = (patch: Partial<CrawlItemResult>) => {
        state = {
          ...state,
          items: state.items.map((r) => (r.itemId === target.id ? { ...r, ...patch } : r)),
        };
      };

      state = {
        ...state,
        currentIndex: idx + 1,
        currentItemId: target.id,
        currentTitle: target.title,
        currentPhase: 'loading',
      };
      updateItemResult({ status: 'running', message: 'ページ読み込み中...' });
      await saveCrawlState(state);

      if (idx > 0) {
        try {
          await chrome.tabs.update(tabId, { url: target.primeVideoUrl });
        } catch {
          cancelRequested = true;
          break;
        }
      }

      const loaded = await waitForTabComplete(tabId, 15000);
      if (cancelRequested || activeRunId !== runId) break;

      if (!loaded) {
        updateItemResult({
          status: 'error',
          message: 'ページの読み込みがタイムアウトしました',
        });
        state = {
          ...state,
          completedCount: idx + 1,
        };
        await saveCrawlState(state);
        continue;
      }

      // Brief pause so React/DOM settles before scanning
      await sleep(700);
      if (cancelRequested || activeRunId !== runId) break;

      state = {
        ...state,
        currentPhase: 'scanning',
      };
      updateItemResult({ message: '既読状態を読み取り中...' });
      await saveCrawlState(state);

      const pageInfo = await requestPageScanWithRetry(tabId, state);
      if (cancelRequested || activeRunId !== runId) break;

      if (!pageInfo) {
        updateItemResult({
          status: 'error',
          message: 'ページからエピソード情報を取得できませんでした',
        });
        state = {
          ...state,
          completedCount: idx + 1,
        };
        await saveCrawlState(state);
        continue;
      }

      if (pageInfo.loginRequired) {
        loginBlocked = true;
        updateItemResult({
          status: 'error',
          message: 'Amazon にログインが必要です',
        });
        state = {
          ...state,
          status: 'error',
          lastError: 'Amazon にログインしていないためクロールを停止しました。',
          completedCount: idx + 1,
        };
        await saveCrawlState(state);
        break;
      }

      state = {
        ...state,
        currentPhase: 'saving',
      };
      await saveCrawlState(state);

      const latestStore = await loadStorage();
      const latestItem = latestStore.items.find((i) => i.id === target.id) ?? target;
      const merged = mergePrimeCrawlResult(latestItem, {
        episodes: pageInfo.episodes,
        movieWatched: pageInfo.movieWatched,
        posterUrl: pageInfo.posterUrl,
      });

      if (merged.changed) {
        await upsertItem(merged.item);
      } else {
        await upsertItem({
          ...latestItem,
          lastSyncedAt: merged.item.lastSyncedAt,
        });
      }

      const detailMsg =
        merged.newlyMarkedWatched > 0
          ? `新規既読 ${merged.newlyMarkedWatched}件`
          : merged.discoveredEpisodes > 0
            ? `${merged.discoveredEpisodes}話を確認`
            : '確認完了';

      updateItemResult({
        status: 'done',
        discoveredEpisodes: merged.discoveredEpisodes,
        newlyMarkedWatched: merged.newlyMarkedWatched,
        message: detailMsg,
      });

      state = {
        ...state,
        completedCount: idx + 1,
      };
      await saveCrawlState(state);

      if (idx < crawlable.length - 1 && !cancelRequested) {
        await sleep(700);
      }
    }

    const finalStatus: CrawlState['status'] = loginBlocked
      ? 'error'
      : cancelRequested
        ? 'cancelled'
        : 'completed';

    state = {
      ...state,
      status: finalStatus,
      finishedAt: new Date().toISOString(),
      currentPhase: undefined,
      lastError:
        state.lastError ??
        (finalStatus === 'completed' && skippedCount > 0
          ? `${skippedCount}件は Prime Video URL 未設定のためスキップしました`
          : undefined),
    };
    await saveCrawlState(state);

    const refreshed = await loadStorage();
    if (onComplete) {
      await onComplete(refreshed.items);
    }

    // 正常完了後はミニ画面上の完了表示を少し見せてから自動で閉じる（ログインエラー時はユーザーが確認できるよう残す）
    if (!loginBlocked && activeWindowId !== undefined) {
      const winToClose = activeWindowId;
      if (!cancelRequested) {
        await sleep(1800);
      }
      try {
        await chrome.windows.remove(winToClose);
      } catch {
        // 既に閉じられている場合は無視
      }
    }

    return state;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    state = {
      ...state,
      status: 'error',
      finishedAt: new Date().toISOString(),
      lastError: msg,
    };
    await saveCrawlState(state);
    return state;
  } finally {
    chrome.windows.onRemoved.removeListener(onWindowRemoved);
    activeRunId = 0;
    cancelRequested = false;
    activeWindowId = undefined;
    activeTabId = undefined;
  }
}

