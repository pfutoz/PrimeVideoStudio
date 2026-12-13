import type { PrimePageInfo } from '../types';

/**
 * Normalizes a Prime Video URL by removing tracking query params while keeping the canonical detail path.
 */
export function normalizePrimeVideoUrl(rawUrl: string): string {
  try {
    const url = new URL(rawUrl);
    const cleanPath = url.pathname.replace(/\/ref=.*$/, '');
    return `${url.origin}${cleanPath}`;
  } catch {
    return rawUrl;
  }
}

/**
 * Cleans up Amazon Prime Video page titles by stripping site suffixes and noise.
 */
export function cleanPrimeVideoTitle(rawTitle: string): string {
  return rawTitle
    .replace(/^Amazon\.co\.jp:\s*/i, '')
    .replace(/^Prime Video:\s*/i, '')
    .replace(/\s*を観る\s*\|\s*Prime Video.*$/i, '')
    .replace(/\s*\|\s*Prime Video.*$/i, '')
    .replace(/\s*-\s*Prime Video.*$/i, '')
    .replace(/\s*:\s*Prime Video.*$/i, '')
    .replace(/\s*-\s*Amazon\.co\.jp.*$/i, '')
    .replace(/（字幕版）|（吹替版）|\(字幕版\)|\(吹替版\)/g, '')
    .trim();
}

/**
 * Checks whether a URL looks like a Prime Video title/detail page.
 */
export function isPrimeVideoDetailUrl(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    const host = url.hostname.toLowerCase();
    const path = url.pathname;
    if (host.includes('primevideo.com')) {
      return path.includes('/detail/') || path.includes('/region/');
    }
    if (host.includes('amazon.co.jp')) {
      return (
        path.includes('/gp/video/detail/') ||
        path.includes('/gp/video/offers') ||
        /^\/dp\/[A-Z0-9]{10}/i.test(path) ||
        /\/dp\/[A-Z0-9]{10}/i.test(path)
      );
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Parses an episode number from a string like "S1 E3 - Title", "エピソード3", "第3話", "3. Title".
 */
export function parseEpisodeNumberFromText(text: string): number | undefined {
  const patterns = [
    /S\d+\s*E(\d+)/i,
    /シーズン\s*\d+\s*エピソード\s*(\d+)/i,
    /エピソード\s*(\d+)/i,
    /第\s*(\d+)\s*話/,
    /Episode\s*(\d+)/i,
    /^(\d+)\.\s+/,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > 0 && n <= 2000) return n;
    }
  }
  return undefined;
}

/**
 * Extracts visible episodes from a Prime Video detail page DOM.
 */
export function extractPrimeEpisodesFromDom(
  doc: Document
): Array<{ episodeNumber: number; name: string }> {
  const selectors = [
    '[data-automation-id^="ep-title"]',
    '[data-testid="episode-title"]',
    'li[id^="av-ep-episodes"] h3',
    '.js-node-episode-container h3',
    'ol li h3',
  ];

  const seen = new Map<number, string>();
  let fallbackIndex = 1;

  for (const sel of selectors) {
    const nodes = doc.querySelectorAll(sel);
    if (nodes.length === 0) continue;

    nodes.forEach((node) => {
      const raw = node.textContent?.trim();
      if (!raw || raw.length > 160) return;
      const parsedNum = parseEpisodeNumberFromText(raw) ?? fallbackIndex++;
      if (!seen.has(parsedNum)) {
        const cleaned = raw
          .replace(/^S\d+\s*E\d+\s*[-–:]?\s*/i, '')
          .replace(/^エピソード\s*\d+\s*[-–:]?\s*/i, '')
          .replace(/^\d+\.\s*/, '')
          .trim();
        seen.set(parsedNum, cleaned || `第${parsedNum}話`);
      }
    });

    if (seen.size > 0) break;
  }

  return Array.from(seen.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([episodeNumber, name]) => ({ episodeNumber, name }));
}

/**
 * Extracts currently playing episode number from Prime Video web player overlay if open.
 */
export function extractCurrentPlayingEpisodeNumber(doc: Document): number | undefined {
  const playerSelectors = [
    '.atvwebplayersdk-subtitle-text',
    '.atvwebplayersdk-title-text',
    '[data-automation-id="player-subtitle"]',
    '.webPlayerUIContainer h2',
  ];
  for (const sel of playerSelectors) {
    const text = doc.querySelector(sel)?.textContent?.trim();
    if (!text) continue;
    const ep = parseEpisodeNumberFromText(text);
    if (ep !== undefined) return ep;
  }
  return undefined;
}

/**
 * Extracts watch history / My Stuff titles from Prime Video watch-history or watchlist pages.
 */
export function extractPrimeWatchHistoryFromDom(
  doc: Document,
  origin: string
): Array<{ title: string; url: string }> {
  const results = new Map<string, { title: string; url: string }>();

  const links = doc.querySelectorAll<HTMLAnchorElement>(
    'a[href*="/gp/video/detail/"], a[href*="/detail/"], a[href*="/dp/"]'
  );

  links.forEach((a) => {
    const href = a.getAttribute('href');
    if (!href) return;
    let fullUrl: string;
    try {
      fullUrl = normalizePrimeVideoUrl(new URL(href, origin).toString());
    } catch {
      return;
    }
    if (!isPrimeVideoDetailUrl(fullUrl)) return;

    const rawTitle =
      a.getAttribute('aria-label') ||
      a.getAttribute('title') ||
      a.textContent?.trim() ||
      '';
    const title = cleanPrimeVideoTitle(rawTitle);
    if (!title || title.length < 2 || title.length > 140) return;
    // Skip generic button texts
    if (/^(詳細|再生|続きを観る|エピソード|ウォッチリスト|削除)/.test(title)) return;

    if (!results.has(fullUrl)) {
      results.set(fullUrl, { title, url: fullUrl });
    }
  });

  return Array.from(results.values()).slice(0, 60);
}

/**
 * Extracts title, poster, episodes & canonical URL from the live Prime Video DOM.
 */
export function extractPrimePageInfoFromDom(doc: Document, href: string): PrimePageInfo {
  const isDetail = isPrimeVideoDetailUrl(href);

  const selectors = [
    '[data-automation-id="title"]',
    'h1[data-automation-id="title"]',
    '.avu-full-width h1',
    'h1#title',
    'main h1',
    'h1',
  ];

  let rawTitle = '';
  for (const sel of selectors) {
    const el = doc.querySelector(sel);
    const text = el?.textContent?.trim();
    if (text && text.length > 0 && text.length < 180) {
      rawTitle = text;
      break;
    }
  }

  if (!rawTitle) {
    rawTitle = doc.title || '';
  }

  const title = cleanPrimeVideoTitle(rawTitle);
  const ogImage = doc
    .querySelector<HTMLMetaElement>('meta[property="og:image"]')
    ?.getAttribute('content');

  const episodes = isDetail ? extractPrimeEpisodesFromDom(doc) : [];

  return {
    title,
    url: normalizePrimeVideoUrl(href),
    posterUrl: ogImage || undefined,
    episodes: episodes.length > 0 ? episodes : undefined,
    isPrimeVideoPage: isDetail && title.length > 0,
    detectedAt: new Date().toISOString(),
  };
}
