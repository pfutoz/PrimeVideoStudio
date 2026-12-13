import { describe, expect, it } from 'vitest';
import {
  cleanPrimeVideoTitle,
  isPrimeVideoDetailUrl,
  normalizePrimeVideoUrl,
  parseEpisodeNumberFromText,
} from '../primeParser';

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
  });
});
