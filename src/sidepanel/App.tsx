import { useEffect, useState, useCallback } from 'react';
import { Bell, Eye, Film, PlusCircle, Settings, RefreshCw, Tv } from 'lucide-react';
import { getTotalBadgeCount } from '../lib/episodes';
import {
  CRAWL_STATE_KEY,
  DEFAULT_SETTINGS,
  INITIAL_CRAWL_STATE,
  clearWatchHistory,
  deleteAllItems,
  deleteItem,
  importSnapshotMerged,
  loadStorage,
  saveSettings,
  setPendingQuickAdd,
  upsertItem,
} from '../lib/storage';
import type { SyncSnapshot } from '../lib/sync/types';
import type {
  AppSettings,
  CrawlState,
  PrimePageInfo,
  RuntimeMessage,
  TrackedItem,
  WatchHistoryEntry,
} from '../types';
import { UpdatesView } from './components/UpdatesView';
import { LibraryView } from './components/LibraryView';
import { ItemDetailView } from './components/ItemDetailView';
import { AddSearchView } from './components/AddSearchView';
import { SettingsView } from './components/SettingsView';
import { CrawlProgressBanner } from './components/CrawlProgressBanner';

type TabKey = 'updates' | 'library' | 'add' | 'settings';

export default function App() {
  const [activeTab, setActiveTab] = useState<TabKey>('updates');
  const [items, setItems] = useState<TrackedItem[]>([]);
  const [watchHistory, setWatchHistory] = useState<WatchHistoryEntry[]>([]);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [deviceId, setDeviceId] = useState<string>('');
  const [spaceId, setSpaceId] = useState<string | undefined>();
  const [deletedItems, setDeletedItems] = useState<Record<string, string>>({});
  const [lastSyncAt, setLastSyncAt] = useState<string | undefined>();
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [pendingQuickAdd, setPendingQuickAddState] = useState<PrimePageInfo | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [crawlState, setCrawlState] = useState<CrawlState>(INITIAL_CRAWL_STATE);
  const [toast, setToast] = useState<{ text: string; kind: 'info' | 'error' } | null>(null);

  const showToast = useCallback((text: string, kind: 'info' | 'error' = 'info') => {
    setToast({ text, kind });
    setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 3500);
  }, []);

  const refreshFromStorage = useCallback(async () => {
    const store = await loadStorage();
    setItems(store.items);
    setWatchHistory(store.watchHistory);
    setSettings(store.settings);
    setDeviceId(store.deviceId);
    setSpaceId(store.syncMeta?.spaceId);
    setDeletedItems(store.deletedItems ?? {});
    setLastSyncAt(store.lastGlobalSyncAt);
    if (store.pendingQuickAdd) {
      setPendingQuickAddState(store.pendingQuickAdd);
      setActiveTab('add');
      setSelectedItemId(null);
      await setPendingQuickAdd(null);
    }
  }, []);

  // Background から現在のクロール進捗状態を取得（Service Worker 再起動後の自動復旧も兼ねる）
  const refreshCrawlState = useCallback(async () => {
    try {
      const res = (await chrome.runtime.sendMessage({
        type: 'GET_CRAWL_STATE',
      } satisfies RuntimeMessage)) as { ok: boolean; state?: CrawlState };
      if (res?.state) {
        setCrawlState(res.state);
      }
    } catch {
      // 拡張機能再読み込み中などの一時エラーは無視
    }
  }, []);

  useEffect(() => {
    void refreshFromStorage();
    void refreshCrawlState();

    // メインデータおよびクロール進捗ストレージの変更をリアルタイム購読
    const listener = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string
    ) => {
      if (areaName !== 'local') return;
      if (changes.primeVideoStudioData) {
        void refreshFromStorage();
      }
      if (changes[CRAWL_STATE_KEY]) {
        const next = changes[CRAWL_STATE_KEY].newValue as CrawlState | undefined;
        if (next) setCrawlState(next);
      }
    };
    chrome.storage.onChanged.addListener(listener);
    return () => chrome.storage.onChanged.removeListener(listener);
  }, [refreshFromStorage, refreshCrawlState]);

  /** 既読クロールを開始する（既に実行中の場合はクロール中のミニ画面を前面表示） */
  const handleStartCrawl = async (itemId?: string) => {
    if (crawlState.status === 'running') {
      await chrome.runtime.sendMessage({ type: 'FOCUS_CRAWL_WINDOW' } satisfies RuntimeMessage);
      return;
    }
    try {
      const res = (await chrome.runtime.sendMessage({
        type: 'START_PRIME_CRAWL',
        itemId,
        focusWindow: true,
      } satisfies RuntimeMessage)) as { ok: boolean; state?: CrawlState };
      if (res?.state) {
        setCrawlState(res.state);
      }
    } catch {
      showToast('既読クロールの開始に失敗しました', 'error');
    }
  };

  /** 実行中の既読クロールを中断する */
  const handleCancelCrawl = async () => {
    try {
      await chrome.runtime.sendMessage({ type: 'CANCEL_CRAWL' } satisfies RuntimeMessage);
    } catch {
      // 無視
    }
  };

  /** ミニ画面ウィンドウを前面にフォーカスする */
  const handleFocusCrawlWindow = async () => {
    try {
      await chrome.runtime.sendMessage({ type: 'FOCUS_CRAWL_WINDOW' } satisfies RuntimeMessage);
    } catch {
      // 無視
    }
  };

  /** 完了・中断後の進捗バナーを閉じて待機状態に戻す */
  const handleDismissCrawlBanner = async () => {
    setCrawlState(INITIAL_CRAWL_STATE);
    try {
      await chrome.runtime.sendMessage({ type: 'CLEAR_CRAWL_STATE' } satisfies RuntimeMessage);
    } catch {
      // Ignore
    }
  };

  const handleSyncAll = async () => {
    setSyncing(true);
    try {
      const res = (await chrome.runtime.sendMessage({
        type: 'SYNC_ALL',
      } satisfies RuntimeMessage)) as { ok: boolean; syncedCount: number; errors: string[] };
      if (res.ok) {
        showToast(
          res.syncedCount > 0
            ? `${res.syncedCount} 件の作品を最新情報に同期しました`
            : '同期対象（AniList / TVMaze連携作品）は最新です'
        );
      } else {
        showToast(res.errors[0] || '一部作品の同期に失敗しました', 'error');
      }
      await refreshFromStorage();
    } catch {
      showToast('同期処理の実行に失敗しました', 'error');
    } finally {
      setSyncing(false);
    }
  };

  const handleUpdateItem = async (updated: TrackedItem) => {
    const next = await upsertItem(updated);
    setItems(next);
  };

  const handleDeleteItem = async (itemId: string) => {
    const next = await deleteItem(itemId);
    setItems(next);
    if (selectedItemId === itemId) {
      setSelectedItemId(null);
    }
    showToast('マイリストから削除しました');
  };

  const handleDeleteAllItems = async () => {
    const deletedCount = await deleteAllItems();
    setSelectedItemId(null);
    await refreshFromStorage();
    if (deletedCount > 0) {
      showToast(`登録されている番組（${deletedCount}件）をすべて削除しました`);
    }
  };

  const handleSaveSettings = async (nextSettings: AppSettings) => {
    await saveSettings(nextSettings);
    setSettings(nextSettings);
    showToast('設定を保存しました');
  };

  const selectedItem = selectedItemId
    ? items.find((i) => i.id === selectedItemId) ?? null
    : null;

  const totalUnwatched = getTotalBadgeCount(items);
  // 拡張機能の現在バージョン（Chrome 側で最新版が読み込まれているかの確認用）
  const extensionVersion =
    typeof chrome !== 'undefined' && chrome.runtime?.getManifest
      ? chrome.runtime.getManifest().version
      : '1.2.0';

  return (
    <div className="flex flex-col h-screen bg-[#090e1a] text-slate-100 select-none">
      {/* Top Header */}
      <header className="flex items-center justify-between px-4 py-3 border-b border-slate-800/80 bg-slate-950/90 backdrop-blur shrink-0">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-sky-500 to-cyan-600 flex items-center justify-center shadow-md shadow-sky-900/40">
            <Tv className="w-4 h-4 text-white" />
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <h1 className="text-sm font-bold tracking-tight text-white leading-tight">
                Prime Video Studio
              </h1>
              <span
                className="px-1.5 py-0.5 rounded bg-slate-800/90 border border-slate-700/80 text-[10px] font-mono text-sky-300 leading-none"
                title={`拡張機能バージョン v${extensionVersion}`}
              >
                v{extensionVersion}
              </span>
            </div>
            <p className="text-[10px] text-slate-400 leading-tight">
              {lastSyncAt
                ? `最終同期: ${new Date(lastSyncAt).toLocaleString('ja-JP', {
                    month: 'numeric',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}`
                : 'APIキー不要・新着＆既読管理'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleStartCrawl()}
            title="ミニ画面を開いてお気に入り作品の既読情報を自動クロール"
            className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-medium bg-sky-950/90 hover:bg-sky-900 text-sky-200 border border-sky-700/60 transition cursor-pointer"
          >
            <Eye className={`w-3.5 h-3.5 ${crawlState.status === 'running' ? 'animate-pulse text-sky-400' : ''}`} />
            <span>{crawlState.status === 'running' ? 'クロール中' : '既読取得'}</span>
          </button>

          <button
            type="button"
            onClick={handleSyncAll}
            disabled={syncing}
            title="AniList / TVMaze から最新エピソード情報を同期"
            className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-sky-300 border border-slate-700/80 disabled:opacity-50 transition cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            <span>{syncing ? '同期中' : '更新'}</span>
          </button>
        </div>
      </header>

      {/* Live Crawl Progress Banner */}
      <CrawlProgressBanner
        state={crawlState}
        onCancel={() => void handleCancelCrawl()}
        onFocusWindow={() => void handleFocusCrawlWindow()}
        onDismiss={() => void handleDismissCrawlBanner()}
      />

      {/* Toast Notification */}
      {toast && (
        <div
          className={`mx-3 mt-2 px-3 py-2 rounded-lg text-xs font-medium border shrink-0 ${
            toast.kind === 'error'
              ? 'bg-rose-950/80 border-rose-700/60 text-rose-200'
              : 'bg-sky-950/80 border-sky-700/60 text-sky-200'
          }`}
        >
          {toast.text}
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto px-3 py-3">
        {selectedItem ? (
          <ItemDetailView
            item={selectedItem}
            hasApiKey={Boolean(settings.tmdbApiKey.trim())}
            crawling={crawlState.status === 'running'}
            onBack={() => setSelectedItemId(null)}
            onUpdate={handleUpdateItem}
            onDelete={handleDeleteItem}
            onCrawlItem={(id) => void handleStartCrawl(id)}
            onNotify={showToast}
          />
        ) : activeTab === 'updates' ? (
          <UpdatesView
            items={items}
            onUpdateItem={handleUpdateItem}
            onSelectItem={(id) => setSelectedItemId(id)}
            onGoToAdd={() => setActiveTab('add')}
          />
        ) : activeTab === 'library' ? (
          <LibraryView
            items={items}
            onSelectItem={(id) => setSelectedItemId(id)}
            onGoToAdd={() => setActiveTab('add')}
          />
        ) : activeTab === 'add' ? (
          <AddSearchView
            items={items}
            watchHistory={watchHistory}
            pendingQuickAdd={pendingQuickAdd}
            onClearPendingQuickAdd={() => setPendingQuickAddState(null)}
            onAddItem={async (item) => {
              await handleUpdateItem(item);
              showToast(`「${item.title}」を登録しました`);
            }}
            onClearHistory={async () => {
              await clearWatchHistory();
              setWatchHistory([]);
              showToast('視聴履歴をクリアしました');
            }}
            onOpenDetail={(id) => {
              setSelectedItemId(id);
            }}
          />
        ) : (
          <SettingsView
            settings={settings}
            items={items}
            deviceId={deviceId}
            spaceId={spaceId}
            deletedItems={deletedItems}
            crawling={crawlState.status === 'running'}
            onSaveSettings={handleSaveSettings}
            onImportSnapshot={async (snapshot: SyncSnapshot) => {
              const result = await importSnapshotMerged(snapshot);
              await refreshFromStorage();
              showToast(
                `同期マージ完了（追加 ${result.addedFromRemote}件 / 更新 ${result.updatedFromRemote}件）`
              );
            }}
            onDeleteAllItems={handleDeleteAllItems}
          />
        )}
      </main>

      {/* Bottom Tab Bar */}
      <nav className="grid grid-cols-4 border-t border-slate-800/80 bg-slate-950/95 shrink-0">
        <TabButton
          active={!selectedItem && activeTab === 'updates'}
          onClick={() => {
            setSelectedItemId(null);
            setActiveTab('updates');
          }}
          icon={<Bell className="w-4 h-4" />}
          label="新着"
          badge={totalUnwatched}
        />
        <TabButton
          active={!selectedItem && activeTab === 'library'}
          onClick={() => {
            setSelectedItemId(null);
            setActiveTab('library');
          }}
          icon={<Film className="w-4 h-4" />}
          label="マイリスト"
        />
        <TabButton
          active={!selectedItem && activeTab === 'add'}
          onClick={() => {
            setSelectedItemId(null);
            setActiveTab('add');
          }}
          icon={<PlusCircle className="w-4 h-4" />}
          label="追加"
        />
        <TabButton
          active={!selectedItem && activeTab === 'settings'}
          onClick={() => {
            setSelectedItemId(null);
            setActiveTab('settings');
          }}
          icon={<Settings className="w-4 h-4" />}
          label="設定"
        />
      </nav>
    </div>
  );
}

function TabButton({
  active,
  onClick,
  icon,
  label,
  badge,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
  badge?: number;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`relative flex flex-col items-center justify-center py-2.5 gap-1 text-[11px] font-medium transition cursor-pointer ${
        active ? 'text-sky-400' : 'text-slate-400 hover:text-slate-200'
      }`}
    >
      <div className="relative">
        {icon}
        {badge !== undefined && badge > 0 && (
          <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-sky-500 text-white text-[10px] font-bold flex items-center justify-center">
            {badge > 99 ? '99+' : badge}
          </span>
        )}
      </div>
      <span>{label}</span>
      {active && (
        <span className="absolute top-0 left-3 right-3 h-0.5 bg-sky-400 rounded-full" />
      )}
    </button>
  );
}
