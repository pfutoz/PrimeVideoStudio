import { describe, expect, it, vi } from 'vitest';
import { fetchAniListItemDetails, searchAniList } from '../anilist';
import { fetchTvMazeItemDetails, searchTvMaze } from '../tvmaze';

describe('zero-key providers (AniList & TVMaze)', () => {
  it('searches AniList anime without API key', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        data: {
          Page: {
            media: [
              {
                id: 154587,
                title: { native: '葬送のフリーレン', romaji: 'Sousou no Frieren' },
                coverImage: { large: 'https://example.com/frieren.jpg' },
                episodes: 28,
                status: 'FINISHED',
                format: 'TV',
                startDate: { year: 2023, month: 9, day: 29 },
              },
            ],
          },
        },
      }),
    }) as unknown as typeof fetch;

    const results = await searchAniList('葬送のフリーレン', mockFetch);
    expect(results).toHaveLength(1);
    expect(results[0].provider).toBe('anilist');
    expect(results[0].title).toBe('葬送のフリーレン');
    expect(results[0].episodeCount).toBe(28);
  });

  it('builds airing and upcoming episodes from AniList nextAiringEpisode', async () => {
    const nextAiringUnix = Math.floor(new Date('2026-12-20T15:00:00Z').getTime() / 1000);
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        data: {
          Media: {
            id: 200001,
            title: { native: '放送中アニメ' },
            episodes: 12,
            status: 'RELEASING',
            format: 'TV',
            nextAiringEpisode: { episode: 5, airingAt: nextAiringUnix },
          },
        },
      }),
    }) as unknown as typeof fetch;

    const item = await fetchAniListItemDetails(200001, undefined, undefined, mockFetch);
    expect(item.source).toBe('anilist');
    expect(item.seasons[0].episodes).toHaveLength(12);
    expect(item.nextAiringAt).toBeDefined();
    expect(item.seasons[0].episodes[4].episodeNumber).toBe(5);
    expect(item.seasons[0].episodes[4].airDate).toContain('2026-12-2');
  });

  it('searches and fetches TVMaze show episodes without API key', async () => {
    const mockSearch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [
        { show: { id: 15299, name: 'The Boys', premiered: '2019-07-26' } },
      ],
    }) as unknown as typeof fetch;

    const searchRes = await searchTvMaze('The Boys', mockSearch);
    expect(searchRes).toHaveLength(1);
    expect(searchRes[0].externalId).toBe(15299);

    const mockDetail = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        id: 15299,
        name: 'The Boys',
        _embedded: {
          episodes: [
            { id: 1, season: 1, number: 1, name: 'The Name of the Game', airdate: '2019-07-26' },
            { id: 2, season: 2, number: 1, name: 'The Big Ride', airdate: '2020-09-04' },
          ],
        },
      }),
    }) as unknown as typeof fetch;

    const item = await fetchTvMazeItemDetails(15299, undefined, undefined, mockDetail);
    expect(item.source).toBe('tvmaze');
    expect(item.seasons).toHaveLength(2);
    expect(item.seasons[0].episodes[0].name).toBe('The Name of the Game');
  });
});
