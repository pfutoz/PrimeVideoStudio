import { useState } from 'react';
import { Film, PlusCircle, Search } from 'lucide-react';
import { getItemProgress, getUnwatchedReleasedCount } from '../../lib/episodes';
import type { TrackedItem, WatchStatus } from '../../types';

interface LibraryViewProps {
  items: TrackedItem[];
  onSelectItem: (itemId: string) => void;
  onGoToAdd: () => void;
}

type FilterKey = 'all' | 'unwatched' | WatchStatus;

const FILTER_LABELS: Array<{ key: FilterKey; label: string }> = [
  { key: 'all', label: 'すべて' },
  { key: 'unwatched', label: '未視聴あり' },
  { key: 'watching', label: '視聴中' },
  { key: 'plan_to_watch', label: '見たい' },
  { key: 'completed', label: '視聴済み' },
  { key: 'on_hold', label: '一時停止' },
];

export function LibraryView({ items, onSelectItem, onGoToAdd }: LibraryViewProps) {
  const [filter, setFilter] = useState<FilterKey>('all');
  const [query, setQuery] = useState('');

  const filtered = items.filter((item) => {
    if (query.trim()) {
      const q = query.trim().toLowerCase();
      const hit =
        item.title.toLowerCase().includes(q) ||
        (item.originalTitle?.toLowerCase().includes(q) ?? false) ||
        (item.manualNote?.toLowerCase().includes(q) ?? false);
      if (!hit) return false;
    }

    if (filter === 'all') return true;
    if (filter === 'unwatched') return getUnwatchedReleasedCount(item) > 0;
    return item.status === filter;
  });

  return (
    <div className="space-y-3">
      {/* Search Input */}
      <div className="relative">
        <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="マイリスト内を検索..."
          className="w-full pl-8 pr-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
        />
      </div>

      {/* Filter Pills */}
      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {FILTER_LABELS.map((f) => (
          <button
            key={f.key}
            type="button"
            onClick={() => setFilter(f.key)}
            className={`px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap transition cursor-pointer ${
              filter === f.key
                ? 'bg-sky-500 text-slate-950 font-bold'
                : 'bg-slate-900 text-slate-400 border border-slate-800 hover:text-slate-200'
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {/* Items List */}
      {filtered.length === 0 ? (
        <div className="rounded-xl bg-slate-900/60 border border-slate-800/80 p-8 text-center">
          <p className="text-xs text-slate-400">
            {items.length === 0
              ? 'まだ作品が登録されていません。'
              : '条件に一致する作品がありません。'}
          </p>
          {items.length === 0 && (
            <button
              type="button"
              onClick={onGoToAdd}
              className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-500 text-slate-950 text-xs font-bold cursor-pointer"
            >
              <PlusCircle className="w-3.5 h-3.5" />
              <span>作品を追加</span>
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          {filtered.map((item) => {
            const progress = getItemProgress(item);
            const unwatched = getUnwatchedReleasedCount(item);
            const pct =
              progress.released > 0
                ? Math.min(100, Math.round((progress.watched / progress.released) * 100))
                : 0;

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectItem(item.id)}
                className="w-full text-left flex gap-3 p-2.5 rounded-xl bg-slate-900/90 hover:bg-slate-800/80 border border-slate-800 hover:border-slate-700 transition cursor-pointer"
              >
                <div className="w-11 h-16 rounded-lg overflow-hidden bg-slate-800 shrink-0 flex items-center justify-center">
                  {item.posterUrl ? (
                    <img
                      src={item.posterUrl}
                      alt={item.title}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <Film className="w-5 h-5 text-slate-600" />
                  )}
                </div>

                <div className="flex-1 min-w-0 flex flex-col justify-between py-0.5">
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-xs font-bold text-white truncate">
                        {item.title}
                      </h3>
                      {unwatched > 0 ? (
                        <span className="px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 border border-sky-500/30 text-[10px] font-bold shrink-0">
                          未視聴 {unwatched}
                        </span>
                      ) : (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px] font-semibold shrink-0">
                          完了
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2 mt-1 text-[10px] text-slate-400">
                      <span>{item.mediaType === 'tv' ? 'シリーズ' : '映画'}</span>
                      {item.source === 'anilist' && (
                        <span className="text-sky-400 font-semibold">AniList</span>
                      )}
                      {item.source === 'tvmaze' && (
                        <span className="text-indigo-400 font-semibold">TVMaze</span>
                      )}
                      {item.source === 'prime' && (
                        <span className="text-emerald-400 font-semibold">
                          {item.autoAdded ? '自動登録' : 'Prime連携'}
                        </span>
                      )}
                      {item.source === 'manual' && (
                        <span className="text-amber-400/90">手動管理</span>
                      )}
                    </div>
                  </div>

                  {/* Progress Bar */}
                  <div className="mt-2">
                    <div className="flex items-center justify-between text-[10px] text-slate-400 mb-1">
                      <span>
                        視聴済み {progress.watched} / 公開済み {progress.released}
                      </span>
                      <span>{pct}%</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          pct === 100 ? 'bg-emerald-400' : 'bg-sky-400'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
