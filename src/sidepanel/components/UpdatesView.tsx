import { Calendar, Check, ExternalLink, Film, PlusCircle, Sparkles } from 'lucide-react';
import {
  getLatestUnwatchedAirDate,
  getUpcomingReleases,
  getUnwatchedReleasedCount,
  getUnwatchedReleasedEpisodes,
  isRecentRelease,
  recalculateStatus,
  toggleEpisodeWatched,
} from '../../lib/episodes';
import { getPrimeVideoFallbackUrl } from '../../lib/tmdb';
import type { TrackedItem } from '../../types';

interface UpdatesViewProps {
  items: TrackedItem[];
  onUpdateItem: (item: TrackedItem) => Promise<void>;
  onSelectItem: (itemId: string) => void;
  onGoToAdd: () => void;
}

export function UpdatesView({
  items,
  onUpdateItem,
  onSelectItem,
  onGoToAdd,
}: UpdatesViewProps) {
  const itemsWithUnwatched = items
    .filter((item) => getUnwatchedReleasedCount(item) > 0)
    .sort((a, b) => getLatestUnwatchedAirDate(b).localeCompare(getLatestUnwatchedAirDate(a)));

  const totalUnwatchedEpisodes = itemsWithUnwatched.reduce(
    (sum, item) => sum + getUnwatchedReleasedCount(item),
    0
  );

  const upcoming = getUpcomingReleases(items, 14);

  if (items.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center text-center py-14 px-4">
        <div className="w-14 h-14 rounded-2xl bg-slate-900 border border-slate-800 flex items-center justify-center mb-4">
          <Sparkles className="w-7 h-7 text-sky-400" />
        </div>
        <h2 className="text-base font-bold text-white mb-1.5">
          お気に入り作品を登録しましょう
        </h2>
        <p className="text-xs text-slate-400 leading-relaxed mb-5 max-w-[260px]">
          Prime Video の作品ページからワンクリック登録するか、TMDB 検索・手動登録で最新話と既読をまとめて管理できます。
        </p>
        <button
          type="button"
          onClick={onGoToAdd}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-xs transition cursor-pointer"
        >
          <PlusCircle className="w-4 h-4" />
          <span>作品を追加する</span>
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Summary Cards */}
      <div className="grid grid-cols-2 gap-2.5">
        <div className="rounded-xl bg-slate-900/90 border border-slate-800 p-3">
          <p className="text-[11px] text-slate-400">未視聴の公開済み</p>
          <p className="text-xl font-bold text-sky-400 mt-0.5">
            {totalUnwatchedEpisodes}
            <span className="text-xs font-normal text-slate-400 ml-1">件</span>
          </p>
        </div>
        <div className="rounded-xl bg-slate-900/90 border border-slate-800 p-3">
          <p className="text-[11px] text-slate-400">今後14日の公開予定</p>
          <p className="text-xl font-bold text-emerald-400 mt-0.5">
            {upcoming.length}
            <span className="text-xs font-normal text-slate-400 ml-1">件</span>
          </p>
        </div>
      </div>

      {/* Unwatched Released Section */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-300">
            新着・未視聴エピソード
          </h2>
          <span className="text-[11px] text-slate-500">
            {itemsWithUnwatched.length} 作品
          </span>
        </div>

        {itemsWithUnwatched.length === 0 ? (
          <div className="rounded-xl bg-slate-900/60 border border-slate-800/80 p-5 text-center">
            <p className="text-xs font-medium text-emerald-400">
              すべて視聴済みです！
            </p>
            <p className="text-[11px] text-slate-400 mt-1">
              新しいエピソードが公開されるとここに表示されます。
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {itemsWithUnwatched.map((item) => {
              const unwatchedEps = getUnwatchedReleasedEpisodes(item);
              const nextEp = unwatchedEps[0];
              const unwatchedCount = getUnwatchedReleasedCount(item);
              const hasNew =
                item.mediaType === 'movie'
                  ? isRecentRelease(item.releaseDate)
                  : unwatchedEps.some((ep) => isRecentRelease(ep.airDate));
              const watchUrl = item.primeVideoUrl || getPrimeVideoFallbackUrl(item.title);

              return (
                <div
                  key={item.id}
                  className="rounded-xl bg-slate-900/90 border border-slate-800 hover:border-slate-700 p-3 transition"
                >
                  <div className="flex gap-3">
                    <button
                      type="button"
                      onClick={() => onSelectItem(item.id)}
                      className="w-12 h-16 rounded-lg overflow-hidden bg-slate-800 shrink-0 flex items-center justify-center cursor-pointer"
                    >
                      {item.posterUrl ? (
                        <img
                          src={item.posterUrl}
                          alt={item.title}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <Film className="w-5 h-5 text-slate-600" />
                      )}
                    </button>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => onSelectItem(item.id)}
                          className="text-left text-xs font-bold text-white hover:text-sky-300 truncate cursor-pointer"
                        >
                          {item.title}
                        </button>
                        <div className="flex items-center gap-1 shrink-0">
                          {hasNew && (
                            <span className="px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 text-[10px] font-bold border border-sky-500/30">
                              NEW
                            </span>
                          )}
                          <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-200 text-[10px] font-semibold">
                            残り {unwatchedCount}
                          </span>
                        </div>
                      </div>

                      {item.primeAvailability?.flatrate && (
                        <span className="inline-block mt-1 text-[10px] font-semibold text-cyan-400">
                          Prime 見放題
                        </span>
                      )}

                      {nextEp ? (
                        <p className="text-[11px] text-slate-300 mt-1 truncate">
                          次: S{nextEp.seasonNumber} 第{nextEp.episodeNumber}話 {nextEp.name}
                          {nextEp.airDate && (
                            <span className="text-slate-500 ml-1.5">{nextEp.airDate}</span>
                          )}
                        </p>
                      ) : (
                        <p className="text-[11px] text-slate-300 mt-1">
                          映画（未視聴）
                          {item.releaseDate && (
                            <span className="text-slate-500 ml-1.5">{item.releaseDate}</span>
                          )}
                        </p>
                      )}

                      <div className="flex items-center gap-2 mt-2.5">
                        <button
                          type="button"
                          onClick={async () => {
                            if (item.mediaType === 'movie') {
                              await onUpdateItem(
                                recalculateStatus({ ...item, movieWatched: true })
                              );
                            } else if (nextEp) {
                              await onUpdateItem(toggleEpisodeWatched(item, nextEp.id, true));
                            }
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 text-[11px] font-semibold transition cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>
                            {nextEp
                              ? `第${nextEp.episodeNumber}話を既読`
                              : '視聴済みにする'}
                          </span>
                        </button>

                        <a
                          href={watchUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-medium transition"
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span>Prime</span>
                        </a>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Upcoming Releases */}
      {upcoming.length > 0 && (
        <section className="space-y-2">
          <div className="flex items-center gap-1.5">
            <Calendar className="w-3.5 h-3.5 text-emerald-400" />
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-300">
              もうすぐ公開（14日以内）
            </h2>
          </div>

          <div className="space-y-1.5">
            {upcoming.slice(0, 10).map((u, idx) => (
              <button
                key={`${u.item.id}-${u.airDate}-${idx}`}
                type="button"
                onClick={() => onSelectItem(u.item.id)}
                className="w-full text-left flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-900/70 hover:bg-slate-800/80 border border-slate-800/80 transition cursor-pointer"
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-100 truncate">
                    {u.item.title}
                  </p>
                  <p className="text-[11px] text-slate-400 truncate">{u.label}</p>
                </div>
                <span className="text-[11px] font-mono text-emerald-300 bg-emerald-950/60 border border-emerald-800/50 px-2 py-0.5 rounded shrink-0">
                  {u.airDate}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
