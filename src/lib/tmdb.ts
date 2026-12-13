import type {
  Episode,
  MediaType,
  PrimeAvailability,
  Season,
  TmdbSearchResult,
  TrackedItem,
} from '../types';
import { mergeSeasonsPreservingWatched, recalculateStatus } from './episodes';

const TMDB_BASE = 'https://api.themoviedb.org/3';
const TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p/w342';

// Amazon Prime Video provider IDs on TMDB (JustWatch JP):
// 9 = Amazon Prime Video, 119 = Amazon Prime Video (regional variant), 10 = Amazon Video (rent/buy)
const PRIME_FLATRATE_PROVIDER_IDS = new Set([9, 119]);
const PRIME_STORE_PROVIDER_IDS = new Set([10, 9, 119]);

/**
 * Detects whether the user provided a v4 Read Access Token (JWT-like, long) or a v3 API key.
 */
export function isBearerToken(apiKey: string): boolean {
  const trimmed = apiKey.trim();
  return trimmed.startsWith('eyJ') || trimmed.length > 40;
}

async function tmdbFetch<T>(
  path: string,
  apiKey: string,
  params: Record<string, string> = {},
  fetchImpl: typeof fetch = fetch
): Promise<T> {
  const trimmedKey = apiKey.trim();
  if (!trimmedKey) {
    throw new Error('TMDB API キーが設定されていません。設定タブから入力してください。');
  }

  const url = new URL(`${TMDB_BASE}${path}`);
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, v);
  }

  const headers: Record<string, string> = {
    Accept: 'application/json',
  };

  if (isBearerToken(trimmedKey)) {
    headers['Authorization'] = `Bearer ${trimmedKey}`;
  } else {
    url.searchParams.set('api_key', trimmedKey);
  }

  const res = await fetchImpl(url.toString(), { headers });
  if (!res.ok) {
    if (res.status === 401) {
      throw new Error('TMDB API キーが無効です（401 Unauthorized）。設定を確認してください。');
    }
    throw new Error(`TMDB API エラー (${res.status}): ${res.statusText}`);
  }
  return (await res.json()) as T;
}

export async function testTmdbConnection(
  apiKey: string,
  fetchImpl: typeof fetch = fetch
): Promise<{ ok: boolean; message: string }> {
  try {
    await tmdbFetch<{ images: unknown }>('/configuration', apiKey, {}, fetchImpl);
    return { ok: true, message: 'TMDB API への接続に成功しました！' };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : '接続に失敗しました。',
    };
  }
}

interface TmdbMultiSearchResponse {
  results: Array<{
    id: number;
    media_type: string;
    name?: string;
    title?: string;
    original_name?: string;
    original_title?: string;
    poster_path?: string | null;
    first_air_date?: string;
    release_date?: string;
    overview?: string;
  }>;
}

export async function searchTmdb(
  query: string,
  apiKey: string,
  fetchImpl: typeof fetch = fetch
): Promise<TmdbSearchResult[]> {
  const q = query.trim();
  if (!q) return [];

  const data = await tmdbFetch<TmdbMultiSearchResponse>(
    '/search/multi',
    apiKey,
    {
      query: q,
      language: 'ja-JP',
      include_adult: 'false',
      page: '1',
    },
    fetchImpl
  );

  return data.results
    .filter((r) => r.media_type === 'tv' || r.media_type === 'movie')
    .slice(0, 15)
    .map((r) => ({
      tmdbId: r.id,
      mediaType: r.media_type as MediaType,
      title: r.name || r.title || '(無題)',
      originalTitle: r.original_name || r.original_title,
      posterUrl: r.poster_path ? `${TMDB_IMAGE_BASE}${r.poster_path}` : undefined,
      releaseDate: r.first_air_date || r.release_date || undefined,
      overview: r.overview || undefined,
    }));
}

interface TmdbWatchProvidersResponse {
  results?: Record<
    string,
    {
      flatrate?: Array<{ provider_id: number; provider_name: string }>;
      rent?: Array<{ provider_id: number; provider_name: string }>;
      buy?: Array<{ provider_id: number; provider_name: string }>;
    }
  >;
}

export function parsePrimeAvailability(
  providersResp: TmdbWatchProvidersResponse | undefined,
  region: string = 'JP'
): PrimeAvailability {
  const regional = providersResp?.results?.[region];
  const flatrate = Boolean(
    regional?.flatrate?.some((p) => PRIME_FLATRATE_PROVIDER_IDS.has(p.provider_id))
  );
  const rent = Boolean(
    regional?.rent?.some((p) => PRIME_STORE_PROVIDER_IDS.has(p.provider_id))
  );
  const buy = Boolean(
    regional?.buy?.some((p) => PRIME_STORE_PROVIDER_IDS.has(p.provider_id))
  );
  return {
    flatrate,
    rent,
    buy,
    checkedAt: new Date().toISOString(),
  };
}

interface TmdbTvDetailResponse {
  id: number;
  name: string;
  original_name?: string;
  poster_path?: string | null;
  seasons?: Array<{
    season_number: number;
    name: string;
    episode_count: number;
  }>;
  'watch/providers'?: TmdbWatchProvidersResponse;
}

interface TmdbSeasonResponse {
  season_number: number;
  name: string;
  episodes?: Array<{
    id: number;
    episode_number: number;
    name: string;
    air_date?: string | null;
  }>;
}

interface TmdbMovieDetailResponse {
  id: number;
  title: string;
  original_title?: string;
  poster_path?: string | null;
  release_date?: string;
  'watch/providers'?: TmdbWatchProvidersResponse;
}

export async function fetchTmdbItemDetails(
  tmdbId: number,
  mediaType: MediaType,
  apiKey: string,
  region: string = 'JP',
  existingItem?: TrackedItem,
  primeVideoUrl?: string,
  fetchImpl: typeof fetch = fetch
): Promise<TrackedItem> {
  const nowIso = new Date().toISOString();

  if (mediaType === 'movie') {
    const detail = await tmdbFetch<TmdbMovieDetailResponse>(
      `/movie/${tmdbId}`,
      apiKey,
      { language: 'ja-JP', append_to_response: 'watch/providers' },
      fetchImpl
    );

    const item: TrackedItem = {
      id: existingItem?.id ?? `tmdb-movie-${tmdbId}`,
      source: 'tmdb',
      mediaType: 'movie',
      tmdbId,
      title: detail.title || existingItem?.title || '(無題)',
      originalTitle: detail.original_title,
      posterUrl: detail.poster_path
        ? `${TMDB_IMAGE_BASE}${detail.poster_path}`
        : existingItem?.posterUrl,
      primeVideoUrl: primeVideoUrl ?? existingItem?.primeVideoUrl,
      status: existingItem?.status ?? 'plan_to_watch',
      seasons: [],
      movieWatched: existingItem?.movieWatched ?? false,
      releaseDate: detail.release_date || existingItem?.releaseDate,
      primeAvailability: parsePrimeAvailability(detail['watch/providers'], region),
      manualNote: existingItem?.manualNote,
      addedAt: existingItem?.addedAt ?? nowIso,
      lastSyncedAt: nowIso,
    };

    return recalculateStatus(item);
  }

  // TV show
  const detail = await tmdbFetch<TmdbTvDetailResponse>(
    `/tv/${tmdbId}`,
    apiKey,
    { language: 'ja-JP', append_to_response: 'watch/providers' },
    fetchImpl
  );

  // Exclude season 0 (specials) unless it's the only season
  const rawSeasons = detail.seasons ?? [];
  const regularSeasons = rawSeasons.filter((s) => s.season_number > 0);
  const targetSeasons = regularSeasons.length > 0 ? regularSeasons : rawSeasons;

  const fetchedSeasons: Season[] = [];
  for (const s of targetSeasons) {
    try {
      const seasonData = await tmdbFetch<TmdbSeasonResponse>(
        `/tv/${tmdbId}/season/${s.season_number}`,
        apiKey,
        { language: 'ja-JP' },
        fetchImpl
      );
      const episodes: Episode[] = (seasonData.episodes ?? []).map((ep) => ({
        id: `tmdb-ep-${ep.id}`,
        seasonNumber: s.season_number,
        episodeNumber: ep.episode_number,
        name: ep.name || `第${ep.episode_number}話`,
        airDate: ep.air_date || undefined,
        watched: false,
      }));
      fetchedSeasons.push({
        seasonNumber: s.season_number,
        name: seasonData.name || s.name || `シーズン ${s.season_number}`,
        episodes,
      });
    } catch {
      // Skip seasons that fail to load individually
    }
  }

  const mergedSeasons = existingItem
    ? mergeSeasonsPreservingWatched(existingItem.seasons, fetchedSeasons)
    : fetchedSeasons;

  const item: TrackedItem = {
    id: existingItem?.id ?? `tmdb-tv-${tmdbId}`,
    source: 'tmdb',
    mediaType: 'tv',
    tmdbId,
    title: detail.name || existingItem?.title || '(無題)',
    originalTitle: detail.original_name,
    posterUrl: detail.poster_path
      ? `${TMDB_IMAGE_BASE}${detail.poster_path}`
      : existingItem?.posterUrl,
    primeVideoUrl: primeVideoUrl ?? existingItem?.primeVideoUrl,
    status: existingItem?.status ?? 'watching',
    seasons: mergedSeasons,
    primeAvailability: parsePrimeAvailability(detail['watch/providers'], region),
    manualNote: existingItem?.manualNote,
    addedAt: existingItem?.addedAt ?? nowIso,
    lastSyncedAt: nowIso,
  };

  return recalculateStatus(item);
}

/**
 * Generates a fallback Amazon Prime Video JP search URL when no direct link is saved.
 */
export function getPrimeVideoFallbackUrl(title: string): string {
  const encoded = encodeURIComponent(title);
  return `https://www.amazon.co.jp/s?k=${encoded}&i=instant-video`;
}
