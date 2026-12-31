import { useCallback, useEffect, useState } from 'react';
import {
  Clock,
  ExternalLink,
  Film,
  History,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Tv,
} from 'lucide-react';
import { fetchAniListItemDetails, searchAniList } from '../../lib/anilist';
import {
  extractPrimeVideoId,
  isPrimeVideoListOrHistoryUrl,
  normalizePrimeVideoUrl,
  normalizeTitleForMatch,
} from '../../lib/primeParser';
import { createItemFromPrimePage, createManualItem } from '../../lib/storage';
import { fetchTvMazeItemDetails, searchTvMaze } from '../../lib/tvmaze';
import type {
  ExternalSearchResult,
  MediaType,
  PrimePageInfo,
  RuntimeMessage,
  TrackedItem,
  WatchHistoryEntry,
} from '../../types';

interface AddSearchViewProps {
  items: TrackedItem[];
  watchHistory: WatchHistoryEntry[];
  pendingQuickAdd: PrimePageInfo | null;
  onClearPendingQuickAdd: () => void;
  onAddItem: (item: TrackedItem) => Promise<void>;
  onClearHistory: () => Promise<void>;
  onOpenDetail: (itemId: string) => void;
}

type AddMode = 'history' | 'anilist' | 'tvmaze' | 'manual';

export function AddSearchView({
  items,
  watchHistory,
  pendingQuickAdd,
  onClearPendingQuickAdd,
  onAddItem,
  onClearHistory,
  onOpenDetail,
}: AddSearchViewProps) {
  const [mode, setMode] = useState<AddMode>('history');
  const [activePage, setActivePage] = useState<PrimePageInfo | null>(pendingQuickAdd);

  // Prime Video History Page import
  const [tabHistoryEntries, setTabHistoryEntries] = useState<
    Array<{ title: string; url: string; posterUrl?: string }>
  >([]);
  const [onlyUnregistered, setOnlyUnregistered] = useState(false);
  const [scanningTab, setScanningTab] = useState(false);
  const [scanMessage, setScanMessage] = useState<string | null>(null);

  // External Search (AniList / TVMaze)
  const [query, setQuery] = useState(pendingQuickAdd?.title ?? '');
  const [results, setResults] = useState<ExternalSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [addingId, setAddingId] = useState<number | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);

  // Manual Form
  const [manualTitle, setManualTitle] = useState(pendingQuickAdd?.title ?? '');
  const [manualType, setManualType] = useState<MediaType>('tv');
  const [manualEpisodes, setManualEpisodes] = useState('12');
  const [manualUrl, setManualUrl] = useState(pendingQuickAdd?.url ?? '');
  const [manualNote, setManualNote] = useState('');

  /**
   * 対象タブへメッセージを送信します。
   * 拡張機能リロード前から開いていた Prime Video / Amazon タブで content.js が未注入だった場合は、
   * chrome.scripting.executeScript で自動注入してから1回リトライします。
   */
  const sendToPrimeTab = useCallback(
    async <T,>(tab: chrome.tabs.Tab, message: RuntimeMessage): Promise<T | undefined> => {
      if (!tab.id) return undefined;
      try {
        return (await chrome.tabs.sendMessage(tab.id, message)) as T | undefined;
      } catch {
        const url = tab.url || '';
        const isAmazonOrPrime =
          url.startsWith('https://www.amazon.co.jp/') ||
          url.startsWith('https://www.primevideo.com/');
        if (!isAmazonOrPrime || !chrome.scripting?.executeScript) {
          return undefined;
        }
        try {
          await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            files: ['content.js'],
          });
          await new Promise((resolve) => setTimeout(resolve, 250));
          return (await chrome.tabs.sendMessage(tab.id, message)) as T | undefined;
        } catch {
          return undefined;
        }
      }
    },
    []
  );

  /**
   * 履歴画面から取得したサムネイルを、既にマイリスト登録済みで画像未設定の作品へ自動補完します。
   */
  const backfillMissingPosters = useCallback(
    async (entries: Array<{ title: string; url: string; posterUrl?: string }>): Promise<number> => {
      let updatedCount = 0;
      const updatedIds = new Set<string>();
      for (const entry of entries) {
        if (!entry.posterUrl) continue;
        const normUrl = normalizePrimeVideoUrl(entry.url);
        const targetAsin = extractPrimeVideoId(entry.url);
        const normTitle = normalizeTitleForMatch(entry.title);

        const match = items.find((i) => {
          if (updatedIds.has(i.id) || i.posterUrl) return false;
          if (i.primeVideoUrl && normalizePrimeVideoUrl(i.primeVideoUrl) === normUrl) return true;
          if (targetAsin && i.primeVideoUrl && extractPrimeVideoId(i.primeVideoUrl) === targetAsin) {
            return true;
          }
          const itemTitle = normalizeTitleForMatch(i.title);
          return Boolean(normTitle && itemTitle === normTitle);
        });

        if (match) {
          updatedIds.add(match.id);
          await onAddItem({ ...match, posterUrl: entry.posterUrl });
          updatedCount += 1;
        }
      }
      return updatedCount;
    },
    [items, onAddItem]
  );

  /**
   * 現在アクティブなタブから「視聴中の作品」および「視聴履歴／一覧ページの追加候補」を自動検出します。
   */
  const detectActiveTabCandidates = useCallback(async () => {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id) return;

      // 1. 現在視聴中・閲覧中の作品詳細ページ／再生プレイヤーを検出
      const pageResp = await sendToPrimeTab<PrimePageInfo>(tab, {
        type: 'GET_ACTIVE_PRIME_PAGE',
      });
      if (pageResp?.isPrimeVideoPage && pageResp.title) {
        setActivePage(pageResp);
      } else {
        setActivePage(null);
      }

      // 2. 視聴履歴・マイアイテム・ストアフロントを開いている場合は作品候補を自動スキャン
      if (tab.url && isPrimeVideoListOrHistoryUrl(tab.url)) {
        const histResp = await sendToPrimeTab<{
          entries?: Array<{ title: string; url: string; posterUrl?: string }>;
        }>(tab, {
          type: 'GET_PRIME_HISTORY_FROM_TAB',
        });
        const found = histResp?.entries ?? [];
        if (found.length > 0) {
          setTabHistoryEntries(found);
          const backfilled = await backfillMissingPosters(found);
          setScanMessage(
            backfilled > 0
              ? `開いているページから ${found.length} 件を検出（既存 ${backfilled} 件のサムネイルを補完）`
              : `開いているページから ${found.length} 件の追加候補を自動検出しました！`
          );
        }
      }
    } catch {
      // Prime Video 以外のタブでは無視
    }
  }, [sendToPrimeTab, backfillMissingPosters]);

  useEffect(() => {
    if (pendingQuickAdd) {
      setActivePage(pendingQuickAdd);
      setQuery(pendingQuickAdd.title);
      setManualTitle(pendingQuickAdd.title);
      setManualUrl(pendingQuickAdd.url);
      onClearPendingQuickAdd();
      return;
    }

    void detectActiveTabCandidates();

    // タブ切替・ページ遷移に追従して見ている動画や履歴ページの候補を自動更新する
    const handleActivated = () => {
      void detectActiveTabCandidates();
    };
    const handleUpdated = (
      _tabId: number,
      changeInfo: chrome.tabs.TabChangeInfo,
      tab: chrome.tabs.Tab
    ) => {
      if (tab.active && (changeInfo.status === 'complete' || changeInfo.url)) {
        void detectActiveTabCandidates();
      }
    };

    chrome.tabs.onActivated.addListener(handleActivated);
    chrome.tabs.onUpdated.addListener(handleUpdated);
    return () => {
      chrome.tabs.onActivated.removeListener(handleActivated);
      chrome.tabs.onUpdated.removeListener(handleUpdated);
    };
  }, [pendingQuickAdd, onClearPendingQuickAdd, detectActiveTabCandidates]);

  /**
   * 候補作品が既にマイリスト登録済みかを判定します。
   * URL一致・Prime Video ID（ASIN）一致・正規化タイトル一致のいずれかで突合します。
   */
  const isAlreadyTracked = (
    url?: string,
    title?: string,
    originalTitle?: string
  ): TrackedItem | undefined => {
    const normUrl = url ? normalizePrimeVideoUrl(url) : '';
    const targetAsin = url ? extractPrimeVideoId(url) : undefined;
    const normTitle = title ? normalizeTitleForMatch(title) : '';
    const normOrig = originalTitle ? normalizeTitleForMatch(originalTitle) : '';

    return items.find((i) => {
      if (normUrl && i.primeVideoUrl && normalizePrimeVideoUrl(i.primeVideoUrl) === normUrl) {
        return true;
      }
      if (targetAsin && i.primeVideoUrl && extractPrimeVideoId(i.primeVideoUrl) === targetAsin) {
        return true;
      }
      const itemTitle = normalizeTitleForMatch(i.title);
      const itemOrig = i.originalTitle ? normalizeTitleForMatch(i.originalTitle) : '';
      if (normTitle && (itemTitle === normTitle || (itemOrig && itemOrig === normTitle))) {
        return true;
      }
      if (normOrig && (itemTitle === normOrig || (itemOrig && itemOrig === normOrig))) {
        return true;
      }
      return false;
    });
  };

  const handleScanPrimeHistoryTab = async () => {
    setScanningTab(true);
    setScanMessage(null);
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id) {
        setScanMessage('アクティブなタブを取得できませんでした。');
        return;
      }

      // 同時に現在見ている動画の再検出も行う
      const pageResp = await sendToPrimeTab<PrimePageInfo>(tab, {
        type: 'GET_ACTIVE_PRIME_PAGE',
      });
      if (pageResp?.isPrimeVideoPage && pageResp.title) {
        setActivePage(pageResp);
      }

      const resp = await sendToPrimeTab<{
        entries?: Array<{ title: string; url: string; posterUrl?: string }>;
      }>(
        tab,
        {
          type: 'GET_PRIME_HISTORY_FROM_TAB',
          autoScroll: true,
          maxScrollSteps: 8,
        }
      );

      if (!resp) {
        setScanMessage(
          'Prime Video のページを開いた状態で押してください（下のリンクから視聴履歴ページを開けます）。'
        );
        return;
      }

      const found = resp.entries ?? [];
      setTabHistoryEntries(found);
      if (found.length === 0) {
        setScanMessage(
          'このページから作品が見つかりませんでした。Prime Video の「視聴履歴」や「マイアイテム」ページを開き、作品が表示された状態で再度お試しください。'
        );
      } else {
        const unregisteredCount = found.filter((e) => !isAlreadyTracked(e.url, e.title)).length;
        const backfilled = await backfillMissingPosters(found);
        setScanMessage(
          backfilled > 0
            ? `スクロールして ${found.length} 件読み取りました（未登録 ${unregisteredCount} 件 / 既存 ${backfilled} 件のサムネイルを補完）。`
            : `スクロールして ${found.length} 件読み取りました（未登録 ${unregisteredCount} 件）。`
        );
      }
    } catch {
      setScanMessage(
        'Prime Video のページを開いた状態で押してください（下のリンクから視聴履歴ページを開けます）。'
      );
    } finally {
      setScanningTab(false);
    }
  };

  const handleExternalSearch = async (targetProvider: 'anilist' | 'tvmaze', text?: string) => {
    const q = (text ?? query).trim();
    if (!q) return;
    setSearching(true);
    setSearchError(null);
    try {
      const list =
        targetProvider === 'anilist'
          ? await searchAniList(q)
          : await searchTvMaze(q);
      setResults(list);
      if (list.length === 0) {
        setSearchError(
          targetProvider === 'tvmaze'
            ? '一致する作品が見つかりませんでした。TVMazeは英語タイトル（例: The Boys, Fallout）での検索に強いです。'
            : '一致するアニメが見つかりませんでした。キーワードを変えてお試しください。'
        );
      }
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : '検索に失敗しました。');
    } finally {
      setSearching(false);
    }
  };

  const handleAddExternal = async (r: ExternalSearchResult) => {
    setAddingId(r.externalId);
    setSearchError(null);
    try {
      const primeUrl =
        activePage &&
        activePage.title.toLowerCase().includes(r.title.toLowerCase().slice(0, 3))
          ? activePage.url
          : undefined;
      const detailed =
        r.provider === 'anilist'
          ? await fetchAniListItemDetails(r.externalId, undefined, primeUrl)
          : await fetchTvMazeItemDetails(r.externalId, undefined, primeUrl);
      await onAddItem(detailed);
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : '登録に失敗しました。');
    } finally {
      setAddingId(null);
    }
  };

  const handleAddFromPrimePageDirectly = async (page: PrimePageInfo) => {
    const created = createItemFromPrimePage({
      title: page.title,
      url: page.url,
      posterUrl: page.posterUrl,
      detectedEpisodes: page.episodes,
    });
    await onAddItem(created);
    onOpenDetail(created.id);
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualTitle.trim()) return;
    const created = createManualItem({
      title: manualTitle,
      mediaType: manualType,
      episodeCount: Number(manualEpisodes) || 1,
      primeVideoUrl: manualUrl,
      manualNote,
    });
    await onAddItem(created);
    setManualTitle('');
    setManualUrl('');
    setManualNote('');
    onOpenDetail(created.id);
  };

  return (
    <div className="space-y-3.5">
      {/* Detected Prime Video Page Banner */}
      {activePage && activePage.isPrimeVideoPage && (
        <div className="rounded-xl bg-sky-950/60 border border-sky-700/60 p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-sky-300">
              <Sparkles className="w-3.5 h-3.5" />
              <span>表示・再生中の Prime Video 作品</span>
            </div>
            <div className="flex items-center gap-1.5">
              {activePage.episodes && activePage.episodes.length > 0 && (
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-200">
                  {activePage.episodes.length}話 検出
                </span>
              )}
              <button
                type="button"
                onClick={() => void detectActiveTabCandidates()}
                title="現在開いているページを再検出"
                className="p-1 rounded bg-slate-900/80 hover:bg-slate-800 text-slate-300 hover:text-white cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
              </button>
            </div>
          </div>
          <p className="text-xs font-bold text-white truncate">{activePage.title}</p>
          {(() => {
            const existing = isAlreadyTracked(activePage.url, activePage.title);
            return existing ? (
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => onOpenDetail(existing.id)}
                  className="flex-1 py-1.5 px-2.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 border border-emerald-500/40 text-[11px] font-bold transition cursor-pointer"
                >
                  登録済み（詳細を開く）
                </button>
              </div>
            ) : (
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void handleAddFromPrimePageDirectly(activePage)}
                  className="flex-1 py-1.5 px-2.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 text-[11px] font-bold transition cursor-pointer"
                >
                  そのままワンクリック登録
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('anilist');
                    setQuery(activePage.title);
                    void handleExternalSearch('anilist', activePage.title);
                  }}
                  className="py-1.5 px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-sky-300 text-[11px] font-semibold border border-slate-700 transition cursor-pointer"
                >
                  アニメ検索
                </button>
              </div>
            );
          })()}
        </div>
      )}

      {/* Mode Switcher (4 zero-key tabs) */}
      <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-slate-900 border border-slate-800">
        {(
          [
            { key: 'history', label: '視聴履歴' },
            { key: 'anilist', label: 'アニメ検索' },
            { key: 'tvmaze', label: 'ドラマ検索' },
            { key: 'manual', label: '手動登録' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => {
              setMode(tab.key);
              setSearchError(null);
            }}
            className={`py-1.5 rounded-lg text-[11px] font-bold transition cursor-pointer ${
              mode === tab.key
                ? 'bg-sky-500 text-slate-950'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* MODE 1: Watch History */}
      {mode === 'history' && (
        <div className="space-y-4">
          {/* Prime Video History Page Importer */}
          <div className="rounded-xl bg-slate-900/90 border border-slate-800 p-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                <History className="w-3.5 h-3.5 text-sky-400" />
                <span>Prime Video の視聴履歴から取り込む</span>
              </div>
            </div>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              Prime Video の「視聴履歴」や「マイアイテム」を開いた状態で下のボタンを押すと、作品一覧を読み取って選んで登録できます。
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleScanPrimeHistoryTab}
                disabled={scanningTab}
                className="flex-1 py-1.5 px-2.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 text-[11px] font-bold disabled:opacity-50 cursor-pointer"
              >
                {scanningTab
                  ? 'スクロールして全件読み取り中...'
                  : 'スクロールしてページから読み取る'}
              </button>
              <a
                href="https://www.amazon.co.jp/gp/video/settings/watch-history"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 py-1.5 px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-medium border border-slate-700"
              >
                <span>履歴を開く</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
            {scanMessage && (
              <p className="text-[11px] text-sky-300 bg-sky-950/40 border border-sky-800/50 rounded-lg p-2">
                {scanMessage}
              </p>
            )}

            {tabHistoryEntries.length > 0 && (() => {
              const unregisteredCount = tabHistoryEntries.filter(
                (e) => !isAlreadyTracked(e.url, e.title)
              ).length;
              const visibleEntries = onlyUnregistered
                ? tabHistoryEntries.filter((e) => !isAlreadyTracked(e.url, e.title))
                : tabHistoryEntries;

              return (
                <div className="space-y-2 pt-1">
                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span>
                      全 {tabHistoryEntries.length} 件（未登録 {unregisteredCount} 件）
                    </span>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-300">
                      <input
                        type="checkbox"
                        checked={onlyUnregistered}
                        onChange={(e) => setOnlyUnregistered(e.target.checked)}
                        className="w-3.5 h-3.5 accent-sky-500"
                      />
                      <span>未登録のみ</span>
                    </label>
                  </div>

                  {visibleEntries.length === 0 ? (
                    <p className="text-[11px] text-slate-400 text-center py-3 rounded-lg bg-slate-950/60 border border-slate-800">
                      読み取った作品はすべて登録済みです（「未登録のみ」を外すと確認できます）
                    </p>
                  ) : (
                    <div className="space-y-1.5 max-h-96 overflow-y-auto pr-0.5">
                      {visibleEntries.map((entry) => {
                        const existing = isAlreadyTracked(entry.url, entry.title);
                        return (
                          <div
                            key={entry.url}
                            className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-slate-950/80 border border-slate-800"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <div className="w-11 h-7 rounded overflow-hidden bg-slate-800 shrink-0 flex items-center justify-center">
                                {entry.posterUrl ? (
                                  <img
                                    src={entry.posterUrl}
                                    alt={entry.title}
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  <Film className="w-3.5 h-3.5 text-slate-600" />
                                )}
                              </div>
                              <span className="text-xs text-slate-200 truncate">{entry.title}</span>
                            </div>
                            {existing ? (
                              <button
                                type="button"
                                onClick={() => onOpenDetail(existing.id)}
                                className="text-[10px] px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 shrink-0 cursor-pointer"
                              >
                                登録済み
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() =>
                                  void onAddItem(
                                    createItemFromPrimePage({
                                      title: entry.title,
                                      url: entry.url,
                                      posterUrl: entry.posterUrl,
                                    })
                                  )
                                }
                                className="inline-flex items-center gap-0.5 text-[10px] font-bold px-2 py-1 rounded bg-sky-500 hover:bg-sky-400 text-slate-950 shrink-0 cursor-pointer"
                              >
                                <Plus className="w-3 h-3" />
                                <span>登録</span>
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>

          {/* Locally Auto-Recorded Watch History */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-slate-400" />
                <h3 className="text-xs font-bold text-slate-300">
                  最近の再生・閲覧履歴（自動記録）
                </h3>
              </div>
              {watchHistory.length > 0 && (
                <button
                  type="button"
                  onClick={() => void onClearHistory()}
                  className="inline-flex items-center gap-1 text-[10px] text-slate-500 hover:text-rose-400 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>クリア</span>
                </button>
              )}
            </div>

            {watchHistory.length === 0 ? (
              <div className="rounded-xl bg-slate-900/50 border border-slate-800/80 p-5 text-center">
                <p className="text-xs text-slate-400">まだ再生・閲覧履歴がありません</p>
                <p className="text-[11px] text-slate-500 mt-1">
                  Prime Video で作品を開いたり視聴すると、自動でここに記録されます（一定時間視聴すると自動でお気に入り登録されます）。
                </p>
              </div>
            ) : (
              <div className="space-y-1.5">
                {watchHistory.map((h) => {
                  const existing = isAlreadyTracked(h.url, h.title);
                  const mins = Math.floor(h.watchedSeconds / 60);

                  return (
                    <div
                      key={h.url}
                      className="flex items-center justify-between gap-2.5 p-2.5 rounded-xl bg-slate-900/90 border border-slate-800"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-white truncate">{h.title}</p>
                        <p className="text-[10px] text-slate-400 mt-0.5">
                          {mins > 0 ? `視聴 ${mins}分` : 'ページ閲覧'} ・{' '}
                          {new Date(h.lastWatchedAt).toLocaleDateString('ja-JP')}
                          {h.detectedEpisodes && h.detectedEpisodes.length > 0
                            ? ` ・ ${h.detectedEpisodes.length}話検出`
                            : ''}
                        </p>
                      </div>

                      {existing ? (
                        <button
                          type="button"
                          onClick={() => onOpenDetail(existing.id)}
                          className="px-2 py-1 rounded-md bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[10px] font-semibold shrink-0 cursor-pointer"
                        >
                          登録済み
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            void onAddItem(
                              createItemFromPrimePage({
                                title: h.title,
                                url: h.url,
                                posterUrl: h.posterUrl,
                                detectedEpisodes: h.detectedEpisodes,
                              })
                            )
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-sky-500 hover:bg-sky-400 text-slate-950 text-[11px] font-bold shrink-0 cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                          <span>登録</span>
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODE 2 & 3: AniList / TVMaze Zero-Key Search */}
      {(mode === 'anilist' || mode === 'tvmaze') && (
        <div className="space-y-3">
          <p className="text-[11px] text-slate-400">
            {mode === 'anilist'
              ? 'APIキー不要・日本語対応：アニメの総話数と次回配信日時を自動で追えます。'
              : 'APIキー不要：海外ドラマ・TVシリーズの全シーズンと放送日を自動で追えます（英語タイトル推奨）。'}
          </p>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleExternalSearch(mode);
            }}
            className="flex gap-2"
          >
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={
                  mode === 'anilist'
                    ? 'アニメ名を入力（例: 葬送のフリーレン, 薬屋のひとりごと）'
                    : 'ドラマ名を入力（例: The Boys, Fallout, Reacher）'
                }
                className="w-full pl-8 pr-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
              />
            </div>
            <button
              type="submit"
              disabled={searching || !query.trim()}
              className="px-3.5 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-bold disabled:opacity-50 transition cursor-pointer"
            >
              {searching ? <Loader2 className="w-4 h-4 animate-spin" /> : '検索'}
            </button>
          </form>

          {searchError && (
            <p className="text-xs text-rose-400 bg-rose-950/40 border border-rose-800/50 rounded-lg p-2.5">
              {searchError}
            </p>
          )}

          <div className="space-y-2">
            {results.map((r) => {
              const existing =
                items.find(
                  (i) =>
                    (r.provider === 'anilist' && i.anilistId === r.externalId) ||
                    (r.provider === 'tvmaze' && i.tvmazeId === r.externalId)
                ) ?? isAlreadyTracked(undefined, r.title, r.originalTitle);
              const isAdding = addingId === r.externalId;

              return (
                <div
                  key={`${r.provider}-${r.externalId}`}
                  className="flex gap-3 p-2.5 rounded-xl bg-slate-900/90 border border-slate-800"
                >
                  <div className="w-11 h-16 rounded-md overflow-hidden bg-slate-800 shrink-0 flex items-center justify-center">
                    {r.posterUrl ? (
                      <img
                        src={r.posterUrl}
                        alt={r.title}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <Film className="w-4 h-4 text-slate-600" />
                    )}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-xs font-bold text-white truncate">{r.title}</h3>
                      <span className="inline-flex items-center gap-0.5 text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 shrink-0">
                        {r.mediaType === 'tv' ? (
                          <>
                            <Tv className="w-2.5 h-2.5" /> TV
                          </>
                        ) : (
                          <>
                            <Film className="w-2.5 h-2.5" /> 映画
                          </>
                        )}
                      </span>
                    </div>
                    <p className="text-[10px] text-slate-400 mt-0.5">
                      {r.releaseDate || ''}
                      {r.episodeCount ? ` ・ 全${r.episodeCount}話` : ''}
                    </p>
                    {r.overview && (
                      <p className="text-[10px] text-slate-500 line-clamp-2 mt-1">
                        {r.overview}
                      </p>
                    )}

                    <div className="mt-2">
                      {existing ? (
                        <button
                          type="button"
                          onClick={() => onOpenDetail(existing.id)}
                          className="px-2.5 py-1 rounded-md bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[11px] font-semibold cursor-pointer"
                        >
                          登録済み（詳細を開く）
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={isAdding}
                          onClick={() => void handleAddExternal(r)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-sky-500 hover:bg-sky-400 text-slate-950 text-[11px] font-bold disabled:opacity-50 transition cursor-pointer"
                        >
                          {isAdding ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Plus className="w-3.5 h-3.5" />
                          )}
                          <span>{isAdding ? '取得中...' : 'マイリストに追加'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* MODE 4: Manual Add */}
      {mode === 'manual' && (
        <form onSubmit={handleManualSubmit} className="space-y-3">
          <div>
            <label className="block text-[11px] font-semibold text-slate-300 mb-1">
              作品タイトル *
            </label>
            <input
              type="text"
              required
              value={manualTitle}
              onChange={(e) => setManualTitle(e.target.value)}
              placeholder="例: フォールアウト シーズン2"
              className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100 focus:outline-none focus:border-sky-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                種別
              </label>
              <select
                value={manualType}
                onChange={(e) => setManualType(e.target.value as MediaType)}
                className="w-full px-2.5 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100"
              >
                <option value="tv">ドラマ・アニメ（話数管理）</option>
                <option value="movie">映画（単発）</option>
              </select>
            </div>

            {manualType === 'tv' && (
              <div>
                <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                  現在の公開話数
                </label>
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={manualEpisodes}
                  onChange={(e) => setManualEpisodes(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100"
                />
              </div>
            )}
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-300 mb-1">
              Prime Video URL（任意）
            </label>
            <input
              type="url"
              value={manualUrl}
              onChange={(e) => setManualUrl(e.target.value)}
              placeholder="https://www.amazon.co.jp/gp/video/detail/..."
              className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-300 mb-1">
              更新メモ（任意）
            </label>
            <input
              type="text"
              value={manualNote}
              onChange={(e) => setManualNote(e.target.value)}
              placeholder="例: 毎週金曜 24:00 最新話配信"
              className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100"
            />
          </div>

          <button
            type="submit"
            className="w-full py-2.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-bold transition cursor-pointer"
          >
            マイリストに登録する
          </button>
        </form>
      )}
    </div>
  );
}
