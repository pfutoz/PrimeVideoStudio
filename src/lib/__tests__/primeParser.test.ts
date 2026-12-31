import { describe, expect, it } from 'vitest';
import {
  cleanPrimeVideoTitle,
  extractPrimeEpisodesFromDom,
  extractPrimePageInfoFromDom,
  extractPrimeVideoId,
  extractPrimeWatchHistoryFromDom,
  isPrimeLoginRequired,
  isPrimeVideoDetailUrl,
  isPrimeVideoListOrHistoryUrl,
  normalizePrimeVideoUrl,
  normalizeTitleForMatch,
  parseEpisodeNumberFromText,
  parseSeasonNumberFromText,
} from '../primeParser';

function createMockElement(opts: {
  textContent?: string;
  attrs?: Record<string, string>;
  children?: Record<string, unknown[]>;
  closestEl?: unknown;
}): Element {
  const attrs = opts.attrs ?? {};
  const children = opts.children ?? {};
  return {
    textContent: opts.textContent ?? '',
    getAttribute: (name: string) => attrs[name] ?? null,
    querySelector: (sel: string) => {
      for (const [key, list] of Object.entries(children)) {
        if (sel.includes(key) && list.length > 0) return list[0];
      }
      return null;
    },
    querySelectorAll: (sel: string) => {
      const matched: unknown[] = [];
      for (const [key, list] of Object.entries(children)) {
        if (sel.includes(key)) matched.push(...list);
      }
      return matched;
    },
    closest: () => opts.closestEl ?? null,
    parentElement: (opts.closestEl as HTMLElement) ?? null,
  } as unknown as Element;
}

describe('primeParser', () => {
  it('cleans Prime Video suffixes and subtitle/dub tags', () => {
    expect(cleanPrimeVideoTitle('Amazon.co.jp: フォールアウト（吹替版）を観る | Prime Video')).toBe(
      'フォールアウト'
    );
    expect(cleanPrimeVideoTitle('Prime Video: ザ・ボーイズ (字幕版)')).toBe('ザ・ボーイズ');
  });

  it('normalizes Prime Video URLs by stripping ref and query params', () => {
    expect(
      normalizePrimeVideoUrl(
        'https://www.amazon.co.jp/gp/video/detail/B0CV555555/ref=atv_dp_share_cu_r?utm_source=test'
      )
    ).toBe('https://www.amazon.co.jp/gp/video/detail/B0CV555555');
  });

  it('identifies Prime Video detail URLs', () => {
    expect(isPrimeVideoDetailUrl('https://www.amazon.co.jp/gp/video/detail/B0CV555555')).toBe(
      true
    );
    expect(isPrimeVideoDetailUrl('https://www.primevideo.com/detail/0ABC12345')).toBe(true);
    expect(isPrimeVideoDetailUrl('https://www.amazon.co.jp/gp/video/storefront')).toBe(false);
  });

  it('parses episode numbers from Japanese and English Prime Video labels', () => {
    expect(parseEpisodeNumberFromText('S1 E4 - タイトル')).toBe(4);
    expect(parseEpisodeNumberFromText('シーズン1 エピソード7')).toBe(7);
    expect(parseEpisodeNumberFromText('第12話 旅立ち')).toBe(12);
    expect(parseEpisodeNumberFromText('3. Episode Three')).toBe(3);
    expect(parseSeasonNumberFromText('S2 E4 - タイトル')).toBe(2);
    expect(parseSeasonNumberFromText('シーズン3 エピソード1')).toBe(3);
  });

  it('extracts watched state from progress bars and watched labels in episode DOM', () => {
    const watchedContainer1 = createMockElement({
      children: {
        progress: [createMockElement({ attrs: { value: '95', max: '100' } })],
      },
    });
    const unwatchedContainer2 = createMockElement({
      children: {
        progress: [createMockElement({ attrs: { value: '30', max: '100' } })],
      },
    });
    const watchedContainer3 = createMockElement({
      children: {
        button: [createMockElement({ textContent: 'もう一度観る' })],
      },
    });

    const epNodes = [
      createMockElement({ textContent: 'S1 E1 - はじまり', closestEl: watchedContainer1 }),
      createMockElement({ textContent: 'S1 E2 - 旅立ち', closestEl: unwatchedContainer2 }),
      createMockElement({ textContent: 'S1 E3 - 決戦', closestEl: watchedContainer3 }),
    ];

    const mockDoc = {
      querySelectorAll: (sel: string) =>
        sel === '[data-automation-id^="ep-title"]' ? epNodes : [],
    } as unknown as Document;

    const extracted = extractPrimeEpisodesFromDom(mockDoc);
    expect(extracted).toHaveLength(3);
    expect(extracted[0]).toMatchObject({ episodeNumber: 1, seasonNumber: 1, watched: true, progressPercent: 95 });
    expect(extracted[1]).toMatchObject({ episodeNumber: 2, watched: false, progressPercent: 30 });
    expect(extracted[2]).toMatchObject({ episodeNumber: 3, watched: true });
  });

  it('detects Prime Video login-required pages', () => {
    const emptyDoc = { querySelector: () => null } as unknown as Document;
    expect(isPrimeLoginRequired(emptyDoc, 'https://www.amazon.co.jp/ap/signin?openid=1')).toBe(true);
    expect(isPrimeLoginRequired(emptyDoc, 'https://www.amazon.co.jp/gp/video/detail/B0CV555555')).toBe(false);
  });

  it('recognizes watch-history, product, and slugged dp URLs', () => {
    expect(isPrimeVideoDetailUrl('https://www.amazon.co.jp/Fallout/dp/B0CV555555')).toBe(true);
    expect(isPrimeVideoDetailUrl('https://www.amazon.co.jp/gp/product/B0CV555555')).toBe(true);
    expect(isPrimeVideoDetailUrl('https://www.amazon.co.jp/gp/video/watch/B0CV555555')).toBe(true);
    expect(
      isPrimeVideoListOrHistoryUrl('https://www.amazon.co.jp/-/ja/gp/video/settings/watch-history')
    ).toBe(true);
  });

  it('extracts watch history candidates using img alt, thumbnail src, and split links', () => {
    const imgOnlyAnchor = createMockElement({
      attrs: { href: '/gp/product/B0CV111111/ref=atv_hist' },
      children: {
        img: [
          createMockElement({
            attrs: {
              alt: '葬送のフリーレン（字幕版）',
              src: 'https://m.media-amazon.com/images/I/frieren.jpg',
            },
          }),
        ],
      },
    });
    const textAnchor = createMockElement({
      attrs: { href: '/gp/video/detail/B0CV222222' },
      textContent: '薬屋のひとりごと',
    });
    const separateImgAnchor = createMockElement({
      attrs: { href: '/gp/video/detail/B0CV222222/ref=atv_img' },
      children: {
        img: [
          createMockElement({
            attrs: {
              'data-src': 'https://m.media-amazon.com/images/I/kusuriya.jpg',
            },
          }),
        ],
      },
    });
    const mockDoc = {
      querySelectorAll: () => [imgOnlyAnchor, textAnchor, separateImgAnchor],
    } as unknown as Document;

    const entries = extractPrimeWatchHistoryFromDom(mockDoc, 'https://www.amazon.co.jp');
    expect(entries).toHaveLength(2);
    expect(entries[0]).toEqual({
      title: '葬送のフリーレン',
      url: 'https://www.amazon.co.jp/gp/product/B0CV111111',
      posterUrl: 'https://m.media-amazon.com/images/I/frieren.jpg',
    });
    expect(entries[1]).toEqual({
      title: '薬屋のひとりごと',
      url: 'https://www.amazon.co.jp/gp/video/detail/B0CV222222',
      posterUrl: 'https://m.media-amazon.com/images/I/kusuriya.jpg',
    });
  });

  it('detects active web player video even on storefront URL', () => {
    const mockDoc = {
      title: 'Prime Video',
      querySelector: (sel: string) =>
        sel === '.atvwebplayersdk-title-text'
          ? createMockElement({ textContent: 'フォールアウト' })
          : null,
      querySelectorAll: () => [],
    } as unknown as Document;

    const info = extractPrimePageInfoFromDom(
      mockDoc,
      'https://www.amazon.co.jp/gp/video/storefront'
    );
    expect(info.isPrimeVideoPage).toBe(true);
    expect(info.title).toBe('フォールアウト');
  });

  it('extracts consistent Prime Video ASIN across different URL formats and normalizes titles', () => {
    expect(extractPrimeVideoId('https://www.amazon.co.jp/gp/video/detail/B0CV555555')).toBe(
      'B0CV555555'
    );
    expect(extractPrimeVideoId('https://www.amazon.co.jp/Fallout/dp/B0CV555555')).toBe(
      'B0CV555555'
    );
    expect(extractPrimeVideoId('https://www.amazon.co.jp/gp/product/B0CV555555')).toBe(
      'B0CV555555'
    );
    expect(normalizeTitleForMatch('葬送のフリーレン シーズン1（字幕版）')).toBe(
      normalizeTitleForMatch('葬送のフリーレン')
    );
  });
});
