import type { Episode, PrimeDetectedEpisode, Season, TrackedItem } from '../types';

/**
 * Returns today's date in local timezone as "YYYY-MM-DD".
 */
export function getTodayDateString(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Returns true if an episode or movie with the given air/release date is considered released.
 * Items without an airDate (e.g. manually added episodes) are treated as already released.
 */
export function isReleased(airDate: string | undefined, today: string = getTodayDateString()): boolean {
  if (!airDate || airDate.trim() === '') return true;
  return airDate <= today;
}

/**
 * Returns true if the airDate is within the last `days` days (inclusive) and already released.
 */
export function isRecentRelease(
  airDate: string | undefined,
  days: number = 14,
  now: Date = new Date()
): boolean {
  if (!airDate) return false;
  const today = getTodayDateString(now);
  if (airDate > today) return false;
  const cutoff = new Date(now);
  cutoff.setDate(cutoff.getDate() - days);
  const cutoffStr = getTodayDateString(cutoff);
  return airDate >= cutoffStr;
}

/**
 * Returns all episodes flattened and sorted by seasonNumber, episodeNumber.
 */
export function getAllEpisodes(item: TrackedItem): Episode[] {
  return item.seasons
    .slice()
    .sort((a, b) => a.seasonNumber - b.seasonNumber)
    .flatMap((s) =>
      s.episodes.slice().sort((a, b) => a.episodeNumber - b.episodeNumber)
    );
}

/**
 * Returns released, unwatched episodes for a TV item.
 */
export function getUnwatchedReleasedEpisodes(
  item: TrackedItem,
  today: string = getTodayDateString()
): Episode[] {
  if (item.mediaType !== 'tv') return [];
  return getAllEpisodes(item).filter((ep) => !ep.watched && isReleased(ep.airDate, today));
}

/**
 * Returns the unwatched released count for a single item (TV episodes or 1 for unwatched released movie).
 */
export function getUnwatchedReleasedCount(
  item: TrackedItem,
  today: string = getTodayDateString()
): number {
  if (item.status === 'on_hold') return 0;
  if (item.mediaType === 'movie') {
    if (item.movieWatched) return 0;
    return isReleased(item.releaseDate, today) ? 1 : 0;
  }
  return getUnwatchedReleasedEpisodes(item, today).length;
}

/**
 * Returns total unwatched released count across all tracked items for the extension badge.
 */
export function getTotalBadgeCount(
  items: TrackedItem[],
  today: string = getTodayDateString()
): number {
  return items.reduce((sum, item) => sum + getUnwatchedReleasedCount(item, today), 0);
}

/**
 * Returns watched / total released episode counts for progress display.
 */
export function getItemProgress(
  item: TrackedItem,
  today: string = getTodayDateString()
): { watched: number; released: number; total: number } {
  if (item.mediaType === 'movie') {
    const released = isReleased(item.releaseDate, today) ? 1 : 0;
    return {
      watched: item.movieWatched ? 1 : 0,
      released,
      total: 1,
    };
  }
  const all = getAllEpisodes(item);
  const released = all.filter((ep) => isReleased(ep.airDate, today));
  const watched = all.filter((ep) => ep.watched);
  return {
    watched: watched.length,
    released: released.length,
    total: all.length,
  };
}

/**
 * Returns upcoming releases within the next `days` days (strictly after today).
 */
export interface UpcomingRelease {
  item: TrackedItem;
  airDate: string;
  label: string;
  episode?: Episode;
}

export function getUpcomingReleases(
  items: TrackedItem[],
  days: number = 14,
  now: Date = new Date()
): UpcomingRelease[] {
  const today = getTodayDateString(now);
  const limit = new Date(now);
  limit.setDate(limit.getDate() + days);
  const limitStr = getTodayDateString(limit);

  const results: UpcomingRelease[] = [];

  for (const item of items) {
    if (item.mediaType === 'movie') {
      if (item.releaseDate && item.releaseDate > today && item.releaseDate <= limitStr) {
        results.push({
          item,
          airDate: item.releaseDate,
          label: '映画公開予定',
        });
      }
      continue;
    }

    for (const ep of getAllEpisodes(item)) {
      if (ep.airDate && ep.airDate > today && ep.airDate <= limitStr) {
        results.push({
          item,
          airDate: ep.airDate,
          label: `S${ep.seasonNumber} 第${ep.episodeNumber}話 ${ep.name}`,
          episode: ep,
        });
      }
    }
  }

  return results.sort((a, b) => a.airDate.localeCompare(b.airDate));
}

/**
 * Returns the latest airDate among unwatched released episodes (used to sort Updates view).
 */
export function getLatestUnwatchedAirDate(
  item: TrackedItem,
  today: string = getTodayDateString()
): string {
  if (item.mediaType === 'movie') {
    return item.releaseDate || item.addedAt.slice(0, 10);
  }
  const unwatched = getUnwatchedReleasedEpisodes(item, today);
  let latest = '';
  for (const ep of unwatched) {
    if (ep.airDate && ep.airDate > latest) {
      latest = ep.airDate;
    }
  }
  return latest || item.addedAt.slice(0, 10);
}

/**
 * Toggles a specific episode's watched state and automatically updates status if appropriate.
 */
export function toggleEpisodeWatched(
  item: TrackedItem,
  episodeId: string,
  watched?: boolean
): TrackedItem {
  const nowIso = new Date().toISOString();
  const seasons: Season[] = item.seasons.map((season) => ({
    ...season,
    episodes: season.episodes.map((ep) => {
      if (ep.id !== episodeId) return ep;
      const nextWatched = watched !== undefined ? watched : !ep.watched;
      return {
        ...ep,
        watched: nextWatched,
        watchedAt: nextWatched ? nowIso : undefined,
        updatedAt: nowIso,
      };
    }),
  }));

  return recalculateStatus({ ...item, seasons, updatedAt: nowIso });
}

/**
 * Marks all episodes in a season as watched or unwatched.
 */
export function markSeasonWatched(
  item: TrackedItem,
  seasonNumber: number,
  watched: boolean
): TrackedItem {
  const nowIso = new Date().toISOString();
  const seasons: Season[] = item.seasons.map((season) => {
    if (season.seasonNumber !== seasonNumber) return season;
    return {
      ...season,
      episodes: season.episodes.map((ep) => ({
        ...ep,
        watched,
        watchedAt: watched ? ep.watchedAt ?? nowIso : undefined,
        updatedAt: nowIso,
      })),
    };
  });
  return recalculateStatus({ ...item, seasons, updatedAt: nowIso });
}

/**
 * Marks all episodes in a season up to (and including) `upToEpisodeNumber` as watched.
 */
export function markEpisodesUpTo(
  item: TrackedItem,
  seasonNumber: number,
  upToEpisodeNumber: number
): TrackedItem {
  const nowIso = new Date().toISOString();
  const seasons: Season[] = item.seasons.map((season) => {
    if (season.seasonNumber !== seasonNumber) return season;
    return {
      ...season,
      episodes: season.episodes.map((ep) => {
        if (ep.episodeNumber <= upToEpisodeNumber) {
          return {
            ...ep,
            watched: true,
            watchedAt: ep.watchedAt ?? nowIso,
            updatedAt: nowIso,
          };
        }
        return ep;
      }),
    };
  });
  return recalculateStatus({ ...item, seasons, updatedAt: nowIso });
}

/**
 * Recalculates item status based on watch progress (preserves 'on_hold').
 */
export function recalculateStatus(
  item: TrackedItem,
  today: string = getTodayDateString()
): TrackedItem {
  if (item.status === 'on_hold') return item;

  if (item.mediaType === 'movie') {
    return {
      ...item,
      status: item.movieWatched ? 'completed' : item.status === 'completed' ? 'plan_to_watch' : item.status,
    };
  }

  const progress = getItemProgress(item, today);
  if (progress.total === 0) return item;
  if (progress.watched === 0) {
    return { ...item, status: 'plan_to_watch' };
  }
  if (progress.released > 0 && progress.watched >= progress.released && progress.watched >= progress.total) {
    return { ...item, status: 'completed' };
  }
  return { ...item, status: 'watching' };
}

/**
 * Merges freshly fetched seasons from TMDB with existing watched states so user progress is never lost.
 */
export function mergeSeasonsPreservingWatched(
  existingSeasons: Season[],
  incomingSeasons: Season[]
): Season[] {
  const watchedById = new Map<string, { watched: boolean; watchedAt?: string }>();
  const watchedByKey = new Map<string, { watched: boolean; watchedAt?: string }>();

  for (const s of existingSeasons) {
    for (const ep of s.episodes) {
      watchedById.set(ep.id, { watched: ep.watched, watchedAt: ep.watchedAt });
      watchedByKey.set(`${s.seasonNumber}:${ep.episodeNumber}`, {
        watched: ep.watched,
        watchedAt: ep.watchedAt,
      });
    }
  }

  return incomingSeasons.map((season) => ({
    ...season,
    episodes: season.episodes.map((ep) => {
      const prev =
        watchedById.get(ep.id) ??
        watchedByKey.get(`${season.seasonNumber}:${ep.episodeNumber}`);
      if (!prev) return ep;
      return {
        ...ep,
        watched: prev.watched,
        watchedAt: prev.watchedAt,
      };
    }),
  }));
}

/** Prime Video ページのクロール結果を既存作品へマージした際の統計情報 */
export interface PrimeCrawlMergeResult {
  item: TrackedItem;
  /** ページ上で検出されたエピソード数 */
  discoveredEpisodes: number;
  /** 今回のクロールで新たに既読へ更新された件数 */
  newlyMarkedWatched: number;
  /** 作品データに何らかの変更があったか */
  changed: boolean;
}

/**
 * Prime Video 詳細ページからクロール取得したエピソード一覧・既読状態を既存の TrackedItem にマージします。
 * - 既に既読となっているエピソードの watchedAt は上書きせず維持します。
 * - 新たに発見されたエピソードの追加や、視聴済みになったエピソードの既読反映を行い、ステータスを再計算します。
 */
export function mergePrimeCrawlResult(
  item: TrackedItem,
  crawl: {
    episodes?: PrimeDetectedEpisode[];
    movieWatched?: boolean;
    posterUrl?: string;
  },
  nowIso: string = new Date().toISOString()
): PrimeCrawlMergeResult {
  let changed = false;
  let newlyMarkedWatched = 0;

  if (item.mediaType === 'movie') {
    let nextItem = item;
    if (crawl.movieWatched && !item.movieWatched) {
      newlyMarkedWatched = 1;
      changed = true;
      nextItem = recalculateStatus({
        ...item,
        movieWatched: true,
        posterUrl: item.posterUrl || crawl.posterUrl,
        lastSyncedAt: nowIso,
        updatedAt: nowIso,
      });
    } else if (!item.posterUrl && crawl.posterUrl) {
      changed = true;
      nextItem = {
        ...item,
        posterUrl: crawl.posterUrl,
        lastSyncedAt: nowIso,
        updatedAt: nowIso,
      };
    } else {
      nextItem = { ...item, lastSyncedAt: nowIso };
    }
    return {
      item: nextItem,
      discoveredEpisodes: 0,
      newlyMarkedWatched,
      changed,
    };
  }

  const detected = crawl.episodes ?? [];
  if (detected.length === 0) {
    return {
      item: { ...item, lastSyncedAt: nowIso },
      discoveredEpisodes: 0,
      newlyMarkedWatched: 0,
      changed: false,
    };
  }

  const targetSeasonNum =
    detected[0]?.seasonNumber ?? item.seasons[0]?.seasonNumber ?? 1;

  const existingSeason = item.seasons.find((s) => s.seasonNumber === targetSeasonNum);
  const existingEpisodes = existingSeason ? existingSeason.episodes.slice() : [];
  const epByNumber = new Map<number, Episode>(
    existingEpisodes.map((ep) => [ep.episodeNumber, ep])
  );

  for (const det of detected) {
    const existing = epByNumber.get(det.episodeNumber);
    if (!existing) {
      const isWatched = Boolean(det.watched);
      if (isWatched) newlyMarkedWatched += 1;
      changed = true;
      epByNumber.set(det.episodeNumber, {
        id: `${item.id}-s${targetSeasonNum}-e${det.episodeNumber}`,
        seasonNumber: targetSeasonNum,
        episodeNumber: det.episodeNumber,
        name: det.name || `第${det.episodeNumber}話`,
        watched: isWatched,
        watchedAt: isWatched ? nowIso : undefined,
        updatedAt: nowIso,
      });
    } else {
      let epChanged = false;
      let nextEp = existing;
      if (det.watched && !existing.watched) {
        newlyMarkedWatched += 1;
        epChanged = true;
        nextEp = {
          ...nextEp,
          watched: true,
          watchedAt: nowIso,
          updatedAt: nowIso,
        };
      }
      if (
        det.name &&
        det.name !== `第${det.episodeNumber}話` &&
        (nextEp.name === `第${det.episodeNumber}話` || !nextEp.name)
      ) {
        epChanged = true;
        nextEp = { ...nextEp, name: det.name };
      }
      if (epChanged) {
        changed = true;
        epByNumber.set(det.episodeNumber, nextEp);
      }
    }
  }

  const mergedEpisodes = Array.from(epByNumber.values()).sort(
    (a, b) => a.episodeNumber - b.episodeNumber
  );

  const nextSeasons: Season[] = existingSeason
    ? item.seasons.map((s) =>
        s.seasonNumber === targetSeasonNum ? { ...s, episodes: mergedEpisodes } : s
      )
    : [
        ...item.seasons,
        {
          seasonNumber: targetSeasonNum,
          name: `シーズン ${targetSeasonNum}`,
          episodes: mergedEpisodes,
        },
      ].sort((a, b) => a.seasonNumber - b.seasonNumber);

  const nextPoster = item.posterUrl || crawl.posterUrl;
  if (nextPoster !== item.posterUrl) {
    changed = true;
  }

  const updatedItem = recalculateStatus({
    ...item,
    posterUrl: nextPoster,
    seasons: nextSeasons,
    lastSyncedAt: nowIso,
    updatedAt: changed ? nowIso : item.updatedAt,
  });

  return {
    item: updatedItem,
    discoveredEpisodes: detected.length,
    newlyMarkedWatched,
    changed,
  };
}
