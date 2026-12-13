import type { Episode, ExternalSearchResult, Season, TrackedItem } from '../types';
import { getTodayDateString, mergeSeasonsPreservingWatched, recalculateStatus } from './episodes';

const ANILIST_ENDPOINT = 'https://graphql.anilist.co';

interface AniListMedia {
  id: number;
  title: {
    native?: string | null;
    romaji?: string | null;
    english?: string | null;
  };
  coverImage?: {
    large?: string | null;
    medium?: string | null;
  } | null;
  episodes?: number | null;
  status?: string | null;
  format?: string | null;
  description?: string | null;
  startDate?: {
    year?: number | null;
    month?: number | null;
    day?: number | null;
  } | null;
  nextAiringEpisode?: {
    episode: number;
    airingAt: number; // unix seconds
  } | null;
}

async function anilistQuery<T>(
  query: string,
  variables: Record<string, unknown>,
  fetchImpl: typeof fetch = fetch
): Promise<T> {
  const res = await fetchImpl(ANILIST_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ query, variables }),
  });

  if (!res.ok) {
    throw new Error(`AniList API エラー (${res.status})`);
  }

  const json = (await res.json()) as { data?: T; errors?: Array<{ message: string }> };
  if (json.errors?.length) {
    throw new Error(json.errors[0].message);
  }
  if (!json.data) {
    throw new Error('AniList からデータを取得できませんでした。');
  }
  return json.data;
}

function formatStartDate(d?: AniListMedia['startDate']): string | undefined {
  if (!d?.year) return undefined;
  const m = String(d.month ?? 1).padStart(2, '0');
  const day = String(d.day ?? 1).padStart(2, '0');
  return `${d.year}-${m}-${day}`;
}

function stripHtml(text?: string | null): string | undefined {
  if (!text) return undefined;
  return text.replace(/<[^>]+>/g, '').trim();
}

export async function searchAniList(
  search: string,
  fetchImpl: typeof fetch = fetch
): Promise<ExternalSearchResult[]> {
  const q = search.trim();
  if (!q) return [];

  const query = `
    query ($search: String) {
      Page(page: 1, perPage: 12) {
        media(search: $search, type: ANIME, sort: POPULARITY_DESC) {
          id
          title { native romaji english }
          coverImage { large medium }
          episodes
          status
          format
          description(asHtml: false)
          startDate { year month day }
          nextAiringEpisode { episode airingAt }
        }
      }
    }
  `;

  const data = await anilistQuery<{ Page: { media: AniListMedia[] } }>(
    query,
    { search: q },
    fetchImpl
  );

  return data.Page.media.map((m) => ({
    provider: 'anilist',
    externalId: m.id,
    mediaType: m.format === 'MOVIE' ? 'movie' : 'tv',
    title: m.title.native || m.title.romaji || m.title.english || '(無題)',
    originalTitle: m.title.romaji || m.title.english || undefined,
    posterUrl: m.coverImage?.large || m.coverImage?.medium || undefined,
    releaseDate: formatStartDate(m.startDate),
    overview: stripHtml(m.description),
    episodeCount: m.episodes ?? (m.nextAiringEpisode ? m.nextAiringEpisode.episode : undefined),
  }));
}

export async function fetchAniListItemDetails(
  anilistId: number,
  existingItem?: TrackedItem,
  primeVideoUrl?: string,
  fetchImpl: typeof fetch = fetch
): Promise<TrackedItem> {
  const query = `
    query ($id: Int) {
      Media(id: $id, type: ANIME) {
        id
        title { native romaji english }
        coverImage { large medium }
        episodes
        status
        format
        startDate { year month day }
        nextAiringEpisode { episode airingAt }
      }
    }
  `;

  const data = await anilistQuery<{ Media: AniListMedia }>(
    query,
    { id: anilistId },
    fetchImpl
  );
  const m = data.Media;
  const nowIso = new Date().toISOString();
  const title = m.title.native || m.title.romaji || m.title.english || existingItem?.title || '(無題)';
  const posterUrl = m.coverImage?.large || m.coverImage?.medium || existingItem?.posterUrl;
  const isMovie = m.format === 'MOVIE';

  if (isMovie) {
    return recalculateStatus({
      id: existingItem?.id ?? `anilist-movie-${anilistId}`,
      source: 'anilist',
      mediaType: 'movie',
      anilistId,
      title,
      originalTitle: m.title.romaji || undefined,
      posterUrl,
      primeVideoUrl: primeVideoUrl ?? existingItem?.primeVideoUrl,
      status: existingItem?.status ?? 'plan_to_watch',
      seasons: [],
      movieWatched: existingItem?.movieWatched ?? false,
      releaseDate: formatStartDate(m.startDate) ?? existingItem?.releaseDate,
      manualNote: existingItem?.manualNote,
      addedAt: existingItem?.addedAt ?? nowIso,
      lastSyncedAt: nowIso,
    });
  }

  // Build episode list from AniList airing status
  const nextEp = m.nextAiringEpisode;
  const releasedCount = nextEp
    ? Math.max(0, nextEp.episode - 1)
    : m.status === 'FINISHED'
    ? m.episodes ?? 1
    : m.episodes ?? 1;

  const totalCount = Math.max(
    releasedCount,
    nextEp ? nextEp.episode : releasedCount,
    m.episodes ?? 0
  );

  const today = getTodayDateString();
  const episodes: Episode[] = [];

  for (let epNum = 1; epNum <= totalCount; epNum++) {
    let airDate: string | undefined;
    if (nextEp && epNum === nextEp.episode) {
      airDate = getTodayDateString(new Date(nextEp.airingAt * 1000));
    } else if (nextEp && epNum > nextEp.episode) {
      // Future episode after next airing (estimate +7 days per episode)
      const est = new Date((nextEp.airingAt + (epNum - nextEp.episode) * 7 * 86400) * 1000);
      airDate = getTodayDateString(est);
    } else if (epNum <= releasedCount) {
      // Already released
      airDate = existingItem?.seasons[0]?.episodes.find((e) => e.episodeNumber === epNum)?.airDate ?? today;
    }

    episodes.push({
      id: `anilist-${anilistId}-e${epNum}`,
      seasonNumber: 1,
      episodeNumber: epNum,
      name: `第${epNum}話`,
      airDate,
      watched: false,
    });
  }

  const incomingSeasons: Season[] = [
    {
      seasonNumber: 1,
      name: 'シーズン 1',
      episodes,
    },
  ];

  const mergedSeasons = existingItem
    ? mergeSeasonsPreservingWatched(existingItem.seasons, incomingSeasons)
    : incomingSeasons;

  return recalculateStatus({
    id: existingItem?.id ?? `anilist-tv-${anilistId}`,
    source: 'anilist',
    mediaType: 'tv',
    anilistId,
    title,
    originalTitle: m.title.romaji || undefined,
    posterUrl,
    primeVideoUrl: primeVideoUrl ?? existingItem?.primeVideoUrl,
    status: existingItem?.status ?? 'watching',
    seasons: mergedSeasons,
    nextAiringAt: nextEp ? new Date(nextEp.airingAt * 1000).toISOString() : undefined,
    manualNote: existingItem?.manualNote,
    addedAt: existingItem?.addedAt ?? nowIso,
    lastSyncedAt: nowIso,
  });
}
