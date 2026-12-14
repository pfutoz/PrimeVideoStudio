import { useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCheck,
  Eye,
  ExternalLink,
  Film,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import {
  isRecentRelease,
  isReleased,
  markEpisodesUpTo,
  markSeasonWatched,
  recalculateStatus,
  toggleEpisodeWatched,
} from '../../lib/episodes';
import { getPrimeVideoFallbackUrl } from '../../lib/tmdb';
import type { RuntimeMessage, TrackedItem, WatchStatus } from '../../types';

interface ItemDetailViewProps {
  item: TrackedItem;
  hasApiKey: boolean;
  crawling?: boolean;
  onBack: () => void;
  onUpdate: (item: TrackedItem) => Promise<void>;
  onDelete: (itemId: string) => Promise<void>;
  onCrawlItem?: (itemId: string) => void;
  onNotify: (text: string, kind?: 'info' | 'error') => void;
}

export function ItemDetailView({
  item,
  hasApiKey,
  crawling,
  onBack,
  onUpdate,
  onDelete,
  onCrawlItem,
  onNotify,
}: ItemDetailViewProps) {
  const [selectedSeasonNum, setSelectedSeasonNum] = useState<number>(
    item.seasons[0]?.seasonNumber ?? 1
  );
  const [syncing, setSyncing] = useState(false);
  const [editingMeta, setEditingMeta] = useState(false);
  const [urlInput, setUrlInput] = useState(item.primeVideoUrl ?? '');
  const [noteInput, setNoteInput] = useState(item.manualNote ?? '');

  const currentSeason =
    item.seasons.find((s) => s.seasonNumber === selectedSeasonNum) ?? item.seasons[0];

  const watchUrl = item.primeVideoUrl || getPrimeVideoFallbackUrl(item.title);

  const handleSyncSingle = async () => {
    setSyncing(true);
    try {
      const res = (await chrome.runtime.sendMessage({
        type: 'SYNC_ITEM',
        itemId: item.id,
      } satisfies RuntimeMessage)) as { ok: boolean; error?: string };
      if (res.ok) {
        onNotify('最新エピソード情報を取得しました');
      } else {
        onNotify(res.error || '同期に失敗しました', 'error');
      }
    } finally {
      setSyncing(false);
    }
  };

  const handleAddManualEpisode = async () => {
    const targetSeasonNum = currentSeason?.seasonNumber ?? 1;
    const seasons = item.seasons.length
      ? item.seasons.map((s) => {
          if (s.seasonNumber !== targetSeasonNum) return s;
          const nextNum =
            s.episodes.reduce((max, ep) => Math.max(max, ep.episodeNumber), 0) + 1;
          return {
            ...s,
            episodes: [
              ...s.episodes,
              {
                id: `${item.id}-s${targetSeasonNum}-e${nextNum}-${Date.now()}`,
                seasonNumber: targetSeasonNum,
                episodeNumber: nextNum,
                name: `第${nextNum}話`,
                watched: false,
              },
            ],
          };
        })
      : [
          {
            seasonNumber: 1,
            name: 'シーズン 1',
            episodes: [
              {
                id: `${item.id}-s1-e1-${Date.now()}`,
                seasonNumber: 1,
                episodeNumber: 1,
                name: '第1話',
                watched: false,
              },
            ],
          },
        ];

    await onUpdate(recalculateStatus({ ...item, seasons }));
    onNotify('エピソードを追加しました');
  };

  const handleSaveMeta = async () => {
    await onUpdate({
      ...item,
      primeVideoUrl: urlInput.trim() || undefined,
      manualNote: noteInput.trim() || undefined,
    });
    setEditingMeta(false);
    onNotify('リンク・メモを保存しました');
  };

  return (
    <div className="space-y-4">
      {/* Top Bar */}
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1 text-xs text-slate-300 hover:text-white cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>戻る</span>
        </button>

        <div className="flex items-center gap-1.5">
          {item.primeVideoUrl && onCrawlItem && (
            <button
              type="button"
              onClick={() => onCrawlItem(item.id)}
              disabled={crawling}
              title="ミニ画面で Prime Video ページを開き既読状態を取得"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-sky-950/90 hover:bg-sky-900 text-sky-200 border border-sky-700/60 text-[11px] font-medium cursor-pointer disabled:opacity-50"
            >
              <Eye className="w-3 h-3" />
              <span>既読取得</span>
            </button>
          )}
          {(item.source === 'anilist' ||
            item.source === 'tvmaze' ||
            (item.source === 'tmdb' && hasApiKey)) && (
            <button
              type="button"
              onClick={handleSyncSingle}
              disabled={syncing}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-sky-300 text-[11px] font-medium cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3 h-3 ${syncing ? 'animate-spin' : ''}`} />
              <span>同期</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              if (confirm(`「${item.title}」をマイリストから削除しますか？`)) {
                void onDelete(item.id);
              }
            }}
            className="p-1.5 rounded-md bg-slate-900 hover:bg-rose-950 text-slate-400 hover:text-rose-400 border border-slate-800 cursor-pointer"
            title="作品を削除"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Header Card */}
      <div className="flex gap-3 p-3 rounded-xl bg-slate-900/90 border border-slate-800">
        <div className="w-16 h-24 rounded-lg overflow-hidden bg-slate-800 shrink-0 flex items-center justify-center">
          {item.posterUrl ? (
            <img
              src={item.posterUrl}
              alt={item.title}
              className="w-full h-full object-cover"
            />
          ) : (
            <Film className="w-6 h-6 text-slate-600" />
          )}
        </div>

        <div className="flex-1 min-w-0 space-y-1.5">
          <h2 className="text-sm font-bold text-white leading-snug">{item.title}</h2>

          <div className="flex flex-wrap gap-1.5 text-[10px]">
            {item.primeAvailability?.flatrate && (
              <span className="px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 font-semibold">
                Prime 見放題 (JP)
              </span>
            )}
            {!item.primeAvailability?.flatrate &&
              (item.primeAvailability?.rent || item.primeAvailability?.buy) && (
                <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30 font-semibold">
                  レンタル・購入
                </span>
              )}
            {item.source === 'anilist' && (
              <span className="px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 border border-sky-500/30 font-semibold">
                AniList 自動同期
              </span>
            )}
            {item.source === 'tvmaze' && (
              <span className="px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 font-semibold">
                TVMaze 自動同期
              </span>
            )}
            {item.source === 'prime' && (
              <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-semibold">
                {item.autoAdded ? '視聴自動登録' : 'Primeページ連携'}
              </span>
            )}
            {item.source === 'manual' && (
              <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
                手動管理
              </span>
            )}
          </div>

          {/* Status Selector */}
          <div className="flex items-center gap-2 pt-1">
            <select
              value={item.status}
              onChange={(e) =>
                void onUpdate({ ...item, status: e.target.value as WatchStatus })
              }
              className="px-2 py-1 rounded-md bg-slate-950 border border-slate-700 text-[11px] text-slate-200 focus:outline-none focus:border-sky-500"
            >
              <option value="watching">視聴中</option>
              <option value="plan_to_watch">見たい</option>
              <option value="completed">視聴済み</option>
              <option value="on_hold">一時停止（バッジ除外）</option>
            </select>

            <a
              href={watchUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-sky-500 hover:bg-sky-400 text-slate-950 text-[11px] font-bold transition"
            >
              <ExternalLink className="w-3 h-3" />
              <span>Primeで開く</span>
            </a>
          </div>
        </div>
      </div>

      {/* Note & URL Editor */}
      <div className="rounded-xl bg-slate-900/60 border border-slate-800/80 p-3 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold text-slate-400">
            メモ・Prime Video リンク
          </span>
          <button
            type="button"
            onClick={() => setEditingMeta(!editingMeta)}
            className="text-[11px] text-sky-400 hover:underline cursor-pointer"
          >
            {editingMeta ? '閉じる' : '編集'}
          </button>
        </div>

        {editingMeta ? (
          <div className="space-y-2">
            <input
              type="url"
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="Prime Video 作品URL (https://www.amazon.co.jp/...)"
              className="w-full px-2.5 py-1.5 rounded-md bg-slate-950 border border-slate-700 text-xs text-slate-100"
            />
            <input
              type="text"
              value={noteInput}
              onChange={(e) => setNoteInput(e.target.value)}
              placeholder="メモ（例: 毎週日曜 24:00 新着配信）"
              className="w-full px-2.5 py-1.5 rounded-md bg-slate-950 border border-slate-700 text-xs text-slate-100"
            />
            <button
              type="button"
              onClick={handleSaveMeta}
              className="px-3 py-1 rounded-md bg-sky-500 text-slate-950 text-xs font-bold cursor-pointer"
            >
              保存
            </button>
          </div>
        ) : (
          <p className="text-xs text-slate-300">
            {item.manualNote || 'メモは未登録です（更新曜日などを記録できます）'}
          </p>
        )}
      </div>

      {/* Movie Watch Toggle OR Episode List */}
      {item.mediaType === 'movie' ? (
        <div className="rounded-xl bg-slate-900 border border-slate-800 p-4 flex items-center justify-between">
          <div>
            <p className="text-xs font-bold text-white">映画の視聴状態</p>
            {item.releaseDate && (
              <p className="text-[11px] text-slate-400 mt-0.5">
                公開日: {item.releaseDate}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() =>
              void onUpdate(
                recalculateStatus({ ...item, movieWatched: !item.movieWatched })
              )
            }
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
              item.movieWatched
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                : 'bg-slate-800 text-slate-200 hover:bg-slate-700 border border-slate-700'
            }`}
          >
            <Check className="w-4 h-4" />
            <span>{item.movieWatched ? '視聴済み' : '未視聴'}</span>
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {/* Season Tabs */}
          {item.seasons.length > 0 && (
            <div className="flex gap-1.5 overflow-x-auto pb-1">
              {item.seasons.map((s) => (
                <button
                  key={s.seasonNumber}
                  type="button"
                  onClick={() => setSelectedSeasonNum(s.seasonNumber)}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold whitespace-nowrap transition cursor-pointer ${
                    currentSeason?.seasonNumber === s.seasonNumber
                      ? 'bg-sky-500 text-slate-950'
                      : 'bg-slate-900 text-slate-400 border border-slate-800 hover:text-white'
                  }`}
                >
                  {s.name || `シーズン ${s.seasonNumber}`}
                </button>
              ))}
            </div>
          )}

          {/* Bulk Season Actions */}
          {currentSeason && (
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    void onUpdate(markSeasonWatched(item, currentSeason.seasonNumber, true))
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 text-[11px] font-semibold cursor-pointer"
                >
                  <CheckCheck className="w-3.5 h-3.5" />
                  <span>すべて既読</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void onUpdate(markSeasonWatched(item, currentSeason.seasonNumber, false))
                  }
                  className="px-2 py-1 rounded-md bg-slate-900 hover:bg-slate-800 text-slate-400 border border-slate-800 text-[11px] cursor-pointer"
                >
                  すべて未読
                </button>
              </div>

              {(item.source === 'manual' || item.source === 'prime') && (
                <button
                  type="button"
                  onClick={handleAddManualEpisode}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-500/30 text-[11px] font-semibold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>話数を追加</span>
                </button>
              )}
            </div>
          )}

          {/* Episode List */}
          <div className="space-y-1.5">
            {(currentSeason?.episodes ?? []).map((ep) => {
              const released = isReleased(ep.airDate);
              const isNew = !ep.watched && isRecentRelease(ep.airDate);

              return (
                <div
                  key={ep.id}
                  className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border transition ${
                    ep.watched
                      ? 'bg-slate-900/40 border-slate-800/60 opacity-75'
                      : released
                      ? 'bg-slate-900 border-slate-800'
                      : 'bg-slate-950/60 border-slate-800/50 opacity-60'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => void onUpdate(toggleEpisodeWatched(item, ep.id))}
                    className="flex items-center gap-2.5 flex-1 min-w-0 text-left cursor-pointer"
                  >
                    <span
                      className={`w-5 h-5 rounded-md flex items-center justify-center border shrink-0 transition ${
                        ep.watched
                          ? 'bg-emerald-500 border-emerald-500 text-slate-950'
                          : 'bg-slate-950 border-slate-600 text-transparent hover:border-sky-400'
                      }`}
                    >
                      <Check className="w-3.5 h-3.5 stroke-[3]" />
                    </span>

                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-bold text-slate-200 shrink-0">
                          第{ep.episodeNumber}話
                        </span>
                        <span className="text-xs text-slate-300 truncate">
                          {ep.name !== `第${ep.episodeNumber}話` ? ep.name : ''}
                        </span>
                        {isNew && (
                          <span className="px-1 py-0.2 rounded bg-sky-500/20 text-sky-300 text-[9px] font-bold shrink-0">
                            NEW
                          </span>
                        )}
                        {!released && (
                          <span className="px-1 py-0.2 rounded bg-slate-800 text-slate-400 text-[9px] shrink-0">
                            未公開
                          </span>
                        )}
                      </div>
                      {ep.airDate && (
                        <p className="text-[10px] text-slate-500">{ep.airDate}</p>
                      )}
                    </div>
                  </button>

                  {!ep.watched && released && ep.episodeNumber > 1 && (
                    <button
                      type="button"
                      title={`第${ep.episodeNumber}話まで一括で既読にする`}
                      onClick={() =>
                        void onUpdate(
                          markEpisodesUpTo(
                            item,
                            currentSeason.seasonNumber,
                            ep.episodeNumber
                          )
                        )
                      }
                      className="text-[10px] text-slate-500 hover:text-sky-400 px-1.5 py-0.5 rounded shrink-0 cursor-pointer"
                    >
                      ここまで既読
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
