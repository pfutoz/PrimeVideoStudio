import { describe, expect, it } from 'vitest';
import {
  getTotalBadgeCount,
  getUpcomingReleases,
  getUnwatchedReleasedCount,
  markEpisodesUpTo,
  markSeasonWatched,
  mergePrimeCrawlResult,
  mergeSeasonsPreservingWatched,
  toggleEpisodeWatched,
} from '../episodes';
import type { Season, TrackedItem } from '../../types';

function makeSampleTv(): TrackedItem {
  return {
    id: 'tmdb-tv-1',
    source: 'tmdb',
    mediaType: 'tv',
    tmdbId: 1,
    title: 'サンプルアニメ',
    status: 'watching',
    addedAt: '2026-12-01T00:00:00.000Z',
    seasons: [
      {
        seasonNumber: 1,
        name: 'シーズン 1',
        episodes: [
          {
            id: 'ep-1',
            seasonNumber: 1,
            episodeNumber: 1,
            name: '第1話',
            airDate: '2026-12-01',
            watched: true,
          },
          {
            id: 'ep-2',
            seasonNumber: 1,
            episodeNumber: 2,
            name: '第2話',
            airDate: '2026-12-08',
            watched: false,
          },
          {
            id: 'ep-3',
            seasonNumber: 1,
            episodeNumber: 3,
            name: '第3話',
            airDate: '2026-12-14',
            watched: false,
          },
          {
            id: 'ep-4',
            seasonNumber: 1,
            episodeNumber: 4,
            name: '第4話（未公開）',
            airDate: '2026-12-21',
            watched: false,
          },
        ],
      },
    ],
  };
}

describe('episodes logic', () => {
  it('counts only released unwatched episodes', () => {
    const item = makeSampleTv();
    expect(getUnwatchedReleasedCount(item, '2026-12-14')).toBe(2);
    expect(getUnwatchedReleasedCount(item, '2026-12-21')).toBe(3);
  });

  it('excludes on_hold items from badge count', () => {
    const active = makeSampleTv();
    const paused: TrackedItem = { ...makeSampleTv(), id: 'paused', status: 'on_hold' };
    expect(getTotalBadgeCount([active, paused], '2026-12-14')).toBe(2);
  });

  it('toggles episode watched and updates status automatically', () => {
    let item = makeSampleTv();
    item = toggleEpisodeWatched(item, 'ep-2', true);
    expect(getUnwatchedReleasedCount(item, '2026-12-14')).toBe(1);
    expect(item.status).toBe('watching');

    item = markSeasonWatched(item, 1, true);
    expect(getUnwatchedReleasedCount(item, '2026-12-21')).toBe(0);
    expect(item.status).toBe('completed');
  });

  it('marks episodes up to a given episode number', () => {
    const item = markEpisodesUpTo(makeSampleTv(), 1, 3);
    expect(getUnwatchedReleasedCount(item, '2026-12-14')).toBe(0);
    expect(item.seasons[0].episodes[3].watched).toBe(false);
  });

  it('extracts upcoming releases within 14 days', () => {
    const item = makeSampleTv();
    const upcoming = getUpcomingReleases([item], 14, new Date('2026-12-14T10:00:00'));
    expect(upcoming).toHaveLength(1);
    expect(upcoming[0].airDate).toBe('2026-12-21');
    expect(upcoming[0].episode?.id).toBe('ep-4');
  });

  it('preserves watched state when merging updated TMDB seasons', () => {
    const existing: Season[] = makeSampleTv().seasons;
    const incoming: Season[] = [
      {
        seasonNumber: 1,
        name: 'シーズン 1',
        episodes: [
          { id: 'ep-1', seasonNumber: 1, episodeNumber: 1, name: '第1話 改', airDate: '2026-12-01', watched: false },
          { id: 'ep-2', seasonNumber: 1, episodeNumber: 2, name: '第2話', airDate: '2026-12-08', watched: false },
          { id: 'ep-5', seasonNumber: 1, episodeNumber: 5, name: '第5話 新着', airDate: '2026-12-28', watched: false },
        ],
      },
    ];
    const merged = mergeSeasonsPreservingWatched(existing, incoming);
    expect(merged[0].episodes[0].watched).toBe(true);
    expect(merged[0].episodes[0].name).toBe('第1話 改');
    expect(merged[0].episodes[1].watched).toBe(false);
    expect(merged[0].episodes[2].watched).toBe(false);
  });

  it('merges crawled Prime Video watched statuses and newly discovered episodes', () => {
    const item = makeSampleTv();
    const res = mergePrimeCrawlResult(
      item,
      {
        episodes: [
          { episodeNumber: 1, name: '第1話', watched: true },
          { episodeNumber: 2, name: '第2話 タイトル更新', watched: true },
          { episodeNumber: 5, name: '第5話 新着', watched: false },
        ],
      },
      '2026-12-14T12:00:00.000Z'
    );

    expect(res.changed).toBe(true);
    expect(res.discoveredEpisodes).toBe(3);
    expect(res.newlyMarkedWatched).toBe(1);
    const eps = res.item.seasons[0].episodes;
    expect(eps.find((e) => e.episodeNumber === 2)?.watched).toBe(true);
    expect(eps.find((e) => e.episodeNumber === 2)?.watchedAt).toBe('2026-12-14T12:00:00.000Z');
    expect(eps.find((e) => e.episodeNumber === 5)?.name).toBe('第5話 新着');
  });

  it('merges crawled movieWatched state for movies', () => {
    const movie: TrackedItem = {
      id: 'movie-1',
      source: 'prime',
      mediaType: 'movie',
      title: 'テスト映画',
      status: 'plan_to_watch',
      seasons: [],
      movieWatched: false,
      addedAt: '2026-12-01T00:00:00.000Z',
    };
    const res = mergePrimeCrawlResult(movie, { movieWatched: true }, '2026-12-14T12:00:00.000Z');
    expect(res.changed).toBe(true);
    expect(res.newlyMarkedWatched).toBe(1);
    expect(res.item.movieWatched).toBe(true);
    expect(res.item.status).toBe('completed');
  });
});
