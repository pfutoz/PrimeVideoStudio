import type { Episode, ExternalSearchResult, Season, TrackedItem } from '../types';
import { mergeSeasonsPreservingWatched, recalculateStatus } from './episodes';

const TVMAZE_BASE = 'https://api.tvmaze.com';

interface TvMazeShow {
  id: number;
  name: string;
  premiered?: string | null;
  summary?: string | null;
  image?: {
    medium?: string | null;
    original?: string | null;
  } | null;
  _embedded?: {
    episodes?: Array<{
      id: number;
      season: number;
      number: number | null;
      name: string;
      airdate?: string | null;
    }>;
  };
}

function stripHtml(text?: string | null): string | undefined {
  if (!text) return undefined;
  return text.replace(/<[^>]+>/g, '').trim();
}

export async function searchTvMaze(
  query: string,
  fetchImpl: typeof fetch = fetch
): Promise<ExternalSearchResult[]> {
  const q = query.trim();
  if (!q) return [];

  const res = await fetchImpl(`${TVMAZE_BASE}/search/shows?q=${encodeURIComponent(q)}`);
  if (!res.ok) {
    throw new Error(`TVMaze API エラー (${res.status})`);
  }
  const list = (await res.json()) as Array<{ show: TvMazeShow }>;
  return list.slice(0, 12).map(({ show }) => ({
    provider: 'tvmaze',
    externalId: show.id,
    mediaType: 'tv',
    title: show.name,
    posterUrl: show.image?.medium || show.image?.original || undefined,
    releaseDate: show.premiered || undefined,
    overview: stripHtml(show.summary),
  }));
}

export async function fetchTvMazeItemDetails(
  tvmazeId: number,
  existingItem?: TrackedItem,
  primeVideoUrl?: string,
  fetchImpl: typeof fetch = fetch
): Promise<TrackedItem> {
  const res = await fetchImpl(`${TVMAZE_BASE}/shows/${tvmazeId}?embed=episodes`);
  if (!res.ok) {
    throw new Error(`TVMaze API エラー (${res.status})`);
  }
  const show = (await res.json()) as TvMazeShow;
  const rawEpisodes = show._embedded?.episodes ?? [];

  const seasonMap = new Map<number, Episode[]>();
  for (const ep of rawEpisodes) {
    if (ep.number === null || ep.number === undefined) continue;
    const list = seasonMap.get(ep.season) ?? [];
    list.push({
      id: `tvmaze-ep-${ep.id}`,
      seasonNumber: ep.season,
      episodeNumber: ep.number,
      name: ep.name || `第${ep.number}話`,
      airDate: ep.airdate || undefined,
      watched: false,
    });
    seasonMap.set(ep.season, list);
  }

  const incomingSeasons: Season[] = Array.from(seasonMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([seasonNumber, episodes]) => ({
      seasonNumber,
      name: `シーズン ${seasonNumber}`,
      episodes: episodes.sort((a, b) => a.episodeNumber - b.episodeNumber),
    }));

  const mergedSeasons = existingItem
    ? mergeSeasonsPreservingWatched(existingItem.seasons, incomingSeasons)
    : incomingSeasons;

  const nowIso = new Date().toISOString();

  return recalculateStatus({
    id: existingItem?.id ?? `tvmaze-tv-${tvmazeId}`,
    source: 'tvmaze',
    mediaType: 'tv',
    tvmazeId,
    title: existingItem?.title || show.name,
    originalTitle: show.name,
    posterUrl: show.image?.medium || show.image?.original || existingItem?.posterUrl,
    primeVideoUrl: primeVideoUrl ?? existingItem?.primeVideoUrl,
    status: existingItem?.status ?? 'watching',
    seasons: mergedSeasons,
    manualNote: existingItem?.manualNote,
    addedAt: existingItem?.addedAt ?? nowIso,
    lastSyncedAt: nowIso,
  });
}
