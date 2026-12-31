import { useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { exportBackupJson, parseImportSnapshotJson } from '../../lib/storage';
import { generateSyncKey, type SyncSnapshot } from '../../lib/sync/types';
import type { AppSettings, TrackedItem } from '../../types';

interface SettingsViewProps {
  settings: AppSettings;
  items: TrackedItem[];
  deviceId: string;
  spaceId?: string;
  deletedItems: Record<string, string>;
  crawling?: boolean;
  onSaveSettings: (settings: AppSettings) => Promise<void>;
  onImportSnapshot: (snapshot: SyncSnapshot) => Promise<void>;
  onDeleteAllItems: () => Promise<void>;
}

export function SettingsView({
  settings,
  items,
  deviceId,
  spaceId,
  deletedItems,
  crawling = false,
  onSaveSettings,
  onImportSnapshot,
  onDeleteAllItems,
}: SettingsViewProps) {
  const [autoRegisterOnWatch, setAutoRegisterOnWatch] = useState(
    settings.autoRegisterOnWatch
  );
  const [autoRegisterThresholdMinutes, setAutoRegisterThresholdMinutes] = useState(
    settings.autoRegisterThresholdMinutes
  );
  const [autoMarkWatchedOnPlayback, setAutoMarkWatchedOnPlayback] = useState(
    settings.autoMarkWatchedOnPlayback
  );
  const [autoSyncEnabled, setAutoSyncEnabled] = useState(settings.autoSyncEnabled);
  const [syncIntervalHours, setSyncIntervalHours] = useState(settings.syncIntervalHours);
  const [autoCrawlWatchedEnabled, setAutoCrawlWatchedEnabled] = useState(
    settings.autoCrawlWatchedEnabled
  );
  const [crawlIntervalHours, setCrawlIntervalHours] = useState(settings.crawlIntervalHours);
  const [syncKey, setSyncKey] = useState(settings.syncKey);
  const [syncToken, setSyncToken] = useState(settings.syncToken);
  const [showToken, setShowToken] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [confirmDeleteAll, setConfirmDeleteAll] = useState(false);
  const [deletingAll, setDeletingAll] = useState(false);

  const handleConfirmDeleteAll = async () => {
    if (deletingAll || items.length === 0) return;
    setDeletingAll(true);
    try {
      await onDeleteAllItems();
      setConfirmDeleteAll(false);
    } finally {
      setDeletingAll(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSaveSettings({
      ...settings,
      autoRegisterOnWatch,
      autoRegisterThresholdMinutes,
      autoMarkWatchedOnPlayback,
      autoSyncEnabled,
      syncIntervalHours,
      autoCrawlWatchedEnabled,
      crawlIntervalHours,
      syncKey: syncKey.trim(),
      syncToken: syncToken.trim(),
    });
  };

  /** 新しいランダム同期キー（PVS-XXXX-XXXX-XXXX）を発行して入力欄へ反映 */
  const handleGenerateKey = () => {
    setSyncKey(generateSyncKey());
  };

  /** 同期キーをクリップボードへコピー（別ブラウザ・別PCへの貼り付け用） */
  const handleCopyKey = async () => {
    if (!syncKey.trim()) return;
    try {
      await navigator.clipboard.writeText(syncKey.trim());
      setCopiedKey(true);
      setTimeout(() => setCopiedKey(false), 2000);
    } catch {
      // クリップボード権限エラー時は無視
    }
  };

  /** 現在の作品一覧・削除トゥームストーンを v3 スナップショット JSON としてエクスポート */
  const handleExport = () => {
    const json = exportBackupJson({
      items,
      settings,
      deviceId,
      deletedItems,
      syncMeta: { spaceId },
    });
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `prime-video-studio-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  /** バックアップ JSON を読み込み、同期マージエンジン経由で既存データと安全に統合 */
  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setImportError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const snapshot = parseImportSnapshotJson(text);
      await onImportSnapshot(snapshot);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'インポートに失敗しました。');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="space-y-4">
      <form onSubmit={handleSave} className="space-y-4">
        {/* Auto-register on Watch */}
        <section className="rounded-xl bg-slate-900/90 border border-slate-800 p-3.5 space-y-3">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-sky-400" />
            <h2 className="text-xs font-bold text-white">視聴による自動登録</h2>
          </div>

          <p className="text-[11px] text-slate-400 leading-relaxed">
            Prime Video で動画を一定時間再生すると、自動でお気に入り（マイリスト）に登録します。アカウント登録や API キーは不要です。
          </p>

          <label className="flex items-center justify-between cursor-pointer">
            <span className="text-xs text-slate-200">一定時間の視聴で自動登録する</span>
            <input
              type="checkbox"
              checked={autoRegisterOnWatch}
              onChange={(e) => setAutoRegisterOnWatch(e.target.checked)}
              className="w-4 h-4 accent-sky-500"
            />
          </label>

          <div>
            <label className="block text-[11px] text-slate-400 mb-1">
              自動登録までの視聴時間
            </label>
            <select
              value={autoRegisterThresholdMinutes}
              onChange={(e) => setAutoRegisterThresholdMinutes(Number(e.target.value))}
              className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-100"
            >
              <option value={1}>1分以上視聴したら自動登録</option>
              <option value={3}>3分以上視聴したら自動登録（推奨）</option>
              <option value={5}>5分以上視聴したら自動登録</option>
              <option value={10}>10分以上視聴したら自動登録</option>
            </select>
          </div>

          <label className="flex items-center justify-between cursor-pointer">
            <span className="text-xs text-slate-200">再生中のエピソードを自動で既読にする</span>
            <input
              type="checkbox"
              checked={autoMarkWatchedOnPlayback}
              onChange={(e) => setAutoMarkWatchedOnPlayback(e.target.checked)}
              className="w-4 h-4 accent-sky-500"
            />
          </label>
        </section>

        {/* Sync Schedule (Zero-key) */}
        <section className="rounded-xl bg-slate-900/90 border border-slate-800 p-3.5 space-y-3">
          <h2 className="text-xs font-bold text-white">
            新着エピソードの自動チェック（APIキー不要）
          </h2>
          <p className="text-[11px] text-slate-400">
            アニメ検索（AniList）・ドラマ検索（TVMaze）で登録した作品の最新話をバックグラウンドで自動チェックします。
          </p>

          <label className="flex items-center justify-between cursor-pointer">
            <span className="text-xs text-slate-200">定期的に最新話をチェックする</span>
            <input
              type="checkbox"
              checked={autoSyncEnabled}
              onChange={(e) => setAutoSyncEnabled(e.target.checked)}
              className="w-4 h-4 accent-sky-500"
            />
          </label>

          <div>
            <label className="block text-[11px] text-slate-400 mb-1">チェック間隔</label>
            <select
              value={syncIntervalHours}
              onChange={(e) => setSyncIntervalHours(Number(e.target.value))}
              className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-100"
            >
              <option value={1}>1時間ごと</option>
              <option value={6}>6時間ごと（推奨）</option>
              <option value={12}>12時間ごと</option>
              <option value={24}>24時間ごと</option>
            </select>
          </div>
        </section>

        {/* Prime Video Watched Crawl Schedule */}
        <section className="rounded-xl bg-slate-900/90 border border-slate-800 p-3.5 space-y-3">
          <h2 className="text-xs font-bold text-white">既読情報の自動クロール（ミニ画面）</h2>
          <p className="text-[11px] text-slate-400">
            お気に入り作品の Prime Video ページをミニ画面で巡回し、視聴済み（既読）状態を自動で取り込みます。
          </p>

          <label className="flex items-center justify-between cursor-pointer">
            <span className="text-xs text-slate-200">定期的に既読クロールを自動実行する</span>
            <input
              type="checkbox"
              checked={autoCrawlWatchedEnabled}
              onChange={(e) => setAutoCrawlWatchedEnabled(e.target.checked)}
              className="w-4 h-4 accent-sky-500"
            />
          </label>

          {autoCrawlWatchedEnabled && (
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">自動クロール間隔</label>
              <select
                value={crawlIntervalHours}
                onChange={(e) => setCrawlIntervalHours(Number(e.target.value))}
                className="w-full px-2.5 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-100"
              >
                <option value={6}>6時間ごと</option>
                <option value={12}>12時間ごと（推奨）</option>
                <option value={24}>24時間ごと</option>
              </select>
            </div>
          )}
        </section>

        {/* Cross-Browser / Multi-PC Sync Foundation */}
        <section className="rounded-xl bg-slate-900/90 border border-slate-800 p-3.5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-sky-400" />
              <h2 className="text-xs font-bold text-white">複数ブラウザ・PC 同期基盤</h2>
            </div>
            <span className="px-2 py-0.5 rounded-full bg-slate-800 text-[10px] text-sky-300 border border-slate-700">
              基盤準備済み
            </span>
          </div>

          <p className="text-[11px] text-slate-400 leading-relaxed">
            Chrome / Edge / Brave や別 PC を横断して同じデータをマージするための同期キー・トークン方式の基盤です。同じ同期キーを各ブラウザに設定することで同一同期空間として識別されます。
          </p>

          <div className="space-y-1.5">
            <label className="block text-[11px] text-slate-400">
              同期キー（Sync Key）
            </label>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={syncKey}
                onChange={(e) => setSyncKey(e.target.value)}
                placeholder="PVS-XXXX-XXXX-XXXX"
                className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs font-mono text-slate-100 focus:outline-none focus:border-sky-500"
              />
              <button
                type="button"
                onClick={handleGenerateKey}
                className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] text-sky-300 border border-slate-700 shrink-0 cursor-pointer"
              >
                新規発行
              </button>
              <button
                type="button"
                onClick={() => void handleCopyKey()}
                disabled={!syncKey.trim()}
                title="同期キーをコピー"
                className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 disabled:opacity-40 shrink-0 cursor-pointer"
              >
                {copiedKey ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-[11px] text-slate-400">
              認証トークン（将来のクラウド同期アダプター用・任意）
            </label>
            <div className="flex gap-1.5">
              <input
                type={showToken ? 'text' : 'password'}
                value={syncToken}
                onChange={(e) => setSyncToken(e.target.value)}
                placeholder="同期先プロバイダーのトークン"
                className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs font-mono text-slate-100 focus:outline-none focus:border-sky-500"
              />
              <button
                type="button"
                onClick={() => setShowToken((prev) => !prev)}
                className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 shrink-0 cursor-pointer"
                title={showToken ? '隠す' : '表示'}
              >
                {showToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>

          <div className="rounded-lg bg-slate-950/80 border border-slate-800 px-2.5 py-2 space-y-1 text-[10px] font-mono text-slate-400">
            <div className="flex justify-between gap-2">
              <span>バージョン:</span>
              <span className="text-emerald-300">
                v
                {typeof chrome !== 'undefined' && chrome.runtime?.getManifest
                  ? chrome.runtime.getManifest().version
                  : '1.2.0'}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span>端末 ID:</span>
              <span className="text-slate-200 truncate">{deviceId || '生成中...'}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span>同期空間 ID:</span>
              <span className="text-sky-300 truncate">{spaceId || '未設定（同期キー保存で生成）'}</span>
            </div>
          </div>
        </section>

        <button
          type="submit"
          className="w-full py-2.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-bold transition cursor-pointer"
        >
          設定を保存する
        </button>
      </form>

      {/* Backup & Restore */}
      <section className="rounded-xl bg-slate-900/90 border border-slate-800 p-3.5 space-y-3">
        <h2 className="text-xs font-bold text-white">バックアップとクロスデバイスマージ</h2>
        <p className="text-[11px] text-slate-400">
          登録作品（{items.length}件）と既読履歴をスナップショット JSON で保存・復元できます。インポート時は同期マージエンジンにより別端末の既読を失わずに統合します。
        </p>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={handleExport}
            className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold border border-slate-700 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>エクスポート</span>
          </button>

          <label className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold border border-slate-700 cursor-pointer">
            <Upload className="w-3.5 h-3.5" />
            <span>インポート</span>
            <input
              type="file"
              accept="application/json"
              onChange={handleImportFile}
              className="hidden"
            />
          </label>
        </div>

        {importError && <p className="text-[11px] text-rose-400">{importError}</p>}
      </section>

      {/* Bulk Delete Registered Items */}
      <section className="rounded-xl bg-slate-900/90 border border-rose-900/50 p-3.5 space-y-3">
        <div className="flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-rose-400" />
          <h2 className="text-xs font-bold text-rose-200">登録番組の一括削除</h2>
        </div>

        <p className="text-[11px] text-slate-400 leading-relaxed">
          マイリストに登録されているすべての番組（{items.length}件）と既読状態を一括削除します。設定や同期キーは保持されます。必要に応じて事前に上の「エクスポート」でバックアップを保存してください。
        </p>

        {confirmDeleteAll && items.length > 0 ? (
          <div className="rounded-lg bg-rose-950/60 border border-rose-800/70 p-3 space-y-2.5">
            <p className="text-[11px] font-medium text-rose-200 leading-relaxed">
              本当に登録されている全 {items.length} 件の番組を削除しますか？この操作は取り消せません。
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteAll(false)}
                disabled={deletingAll}
                className="py-2 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold border border-slate-700 disabled:opacity-50 cursor-pointer"
              >
                キャンセル
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDeleteAll()}
                disabled={deletingAll || crawling}
                className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold disabled:opacity-50 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{deletingAll ? '削除中...' : 'すべて削除する'}</span>
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmDeleteAll(true)}
            disabled={items.length === 0 || crawling}
            className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-rose-950/80 hover:bg-rose-900/90 text-rose-200 text-xs font-semibold border border-rose-800/70 disabled:opacity-40 disabled:cursor-not-allowed transition cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>
              {crawling
                ? '既読クロール実行中は削除できません'
                : items.length > 0
                  ? `登録番組をすべて削除（${items.length}件）`
                  : '登録されている番組はありません'}
            </span>
          </button>
        )}
      </section>
    </div>
  );
}
