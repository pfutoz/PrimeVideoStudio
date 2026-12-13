import { describe, expect, it, vi } from 'vitest';
import {
  fetchTmdbItemDetails,
  isBearerToken,
  parsePrimeAvailability,
  searchTmdb,
} from '../tmdb';

describe('tmdb client', () => {
  it('distinguishes v3 API keys and v4 Bearer tokens', () => {
    expect(isBearerToken('a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4')).toBe(false);
    expect(isBearerToken('eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiIxMjM0NSJ9.signature')).toBe(true);
  });

  it('parses JP Amazon Prime Video availability correctly', () => {
    const avail = parsePrimeAvailability(
      {
        results: {
          JP: {
            flatrate: [{ provider_id: 9, provider_name: 'Amazon Prime Video' }],
            rent: [{ provider_id: 10, provider_name: 'Amazon Video' }],
          },
        },
      },
      'JP'
    );
    expect(avail.flatrate).toBe(true);
    expect(avail.rent).toBe(true);
    expect(avail.buy).toBe(false);
  });

  it('searches TMDB and filters out person results', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        results: [
          {
            id: 76479,
            media_type: 'tv',
            name: 'ザ・ボーイズ',
            poster_path: '/poster.jpg',
            first_air_date: '2019-07-25',
          },
          {
            id: 999,
            media_type: 'person',
            name: 'Some Actor',
          },
        ],
      }),
    }) as unknown as typeof fetch;

    const results = await searchTmdb('ザ・ボーイズ', 'v3_test_key_12345', mockFetch);
    expect(results).toHaveLength(1);
    expect(results[0].tmdbId).toBe(76479);
    expect(results[0].mediaType).toBe('tv');
    expect(results[0].posterUrl).toContain('/poster.jpg');
  });

  it('fetches TV details with seasons and preserves existing watched state', async () => {
    const mockFetch = vi.fn(async (url: string) => {
      if (url.includes('/tv/100/season/1')) {
        return {
          ok: true,
          json: async () => ({
            season_number: 1,
            name: 'シーズン 1',
            episodes: [
              { id: 1001, episode_number: 1, name: 'パイロット', air_date: '2026-11-01' },
              { id: 1002, episode_number: 2, name: '新着回', air_date: '2026-12-10' },
            ],
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          id: 100,
          name: 'テストドラマ',
          poster_path: '/drama.jpg',
          seasons: [
            { season_number: 0, name: 'スペシャル', episode_count: 1 },
            { season_number: 1, name: 'シーズン 1', episode_count: 2 },
          ],
          'watch/providers': {
            results: {
              JP: { flatrate: [{ provider_id: 9, provider_name: 'Amazon Prime Video' }] },
            },
          },
        }),
      };
    }) as unknown as typeof fetch;

    const existing = {
      id: 'tmdb-tv-100',
      source: 'tmdb' as const,
      mediaType: 'tv' as const,
      tmdbId: 100,
      title: 'テストドラマ',
      status: 'watching' as const,
      addedAt: '2026-11-01T00:00:00.000Z',
      seasons: [
        {
          seasonNumber: 1,
          name: 'シーズン 1',
          episodes: [
            {
              id: 'tmdb-ep-1001',
              seasonNumber: 1,
              episodeNumber: 1,
              name: 'パイロット',
              airDate: '2026-11-01',
              watched: true,
            },
          ],
        },
      ],
    };

    const updated = await fetchTmdbItemDetails(
      100,
      'tv',
      'v3_test_key_12345',
      'JP',
      existing,
      undefined,
      mockFetch
    );

    expect(updated.primeAvailability?.flatrate).toBe(true);
    expect(updated.seasons).toHaveLength(1);
    expect(updated.seasons[0].episodes).toHaveLength(2);
    expect(updated.seasons[0].episodes[0].watched).toBe(true);
    expect(updated.seasons[0].episodes[1].watched).toBe(false);
  });
});
