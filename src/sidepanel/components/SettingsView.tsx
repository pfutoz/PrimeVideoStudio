import { useState } from 'react';
import { Download, Sparkles, Upload } from 'lucide-react';
import { exportBackupJson, parseImportBackupJson } from '../../lib/storage';
import type { AppSettings, TrackedItem } from '../../types';

interface SettingsViewProps {
  settings: AppSettings;
  items: TrackedItem[];
  onSaveSettings: (settings: AppSettings) => Promise<void>;
  onImportItems: (items: TrackedItem[]) => Promise<void>;
}

export function SettingsView({
  settings,
  items,
  onSaveSettings,
  onImportItems,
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
  const [importError, setImportError] = useState<string | null>(null);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSaveSettings({
      ...settings,
      autoRegisterOnWatch,
      autoRegisterThresholdMinutes,
      autoMarkWatchedOnPlayback,
      autoSyncEnabled,
      syncIntervalHours,
    });
  };

  const handleExport = () => {
    const json = exportBackupJson({ items, settings });
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `prime-video-studio-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setImportError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseImportBackupJson(text);
      await onImportItems(parsed);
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

        <button
          type="submit"
          className="w-full py-2.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-bold transition cursor-pointer"
        >
          設定を保存する
        </button>
      </form>

      {/* Backup & Restore */}
      <section className="rounded-xl bg-slate-900/90 border border-slate-800 p-3.5 space-y-3">
        <h2 className="text-xs font-bold text-white">バックアップと復元</h2>
        <p className="text-[11px] text-slate-400">
          登録作品（{items.length}件）と既読履歴を JSON ファイルで保存・復元できます。データはすべてお使いのブラウザ内のみに保存されます。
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
    </div>
  );
}
