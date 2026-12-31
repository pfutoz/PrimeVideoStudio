import type { PrimeDetectedEpisode, PrimePageInfo } from '../types';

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
 * Prime Video / Amazon URL から作品識別子（ASIN / detail ID）を抽出します。
 * /gp/video/detail/B0... と /dp/B0... や /gp/product/B0... のような URL 形式違いを同一作品として突合するために使用します。
 */
export function extractPrimeVideoId(rawUrl: string): string | undefined {
  try {
    const url = new URL(rawUrl);
    const match = url.pathname.match(
      /\/(?:gp\/video\/detail|gp\/video\/watch|detail|dp|gp\/product)\/([A-Z0-9]{8,20})/i
    );
    return match ? match[1].toUpperCase() : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 作品タイトルの表記ゆれ（全角/半角・空白・字幕/吹替タグ・シーズン表記など）を吸収して比較用に正規化します。
 */
export function normalizeTitleForMatch(rawTitle: string): string {
  return cleanPrimeVideoTitle(rawTitle)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s*(?:シーズン|season)\s*\d+\s*$/i, '')
    .replace(/[\s\-‐‑–—―・:：!！?？「」『』()（）[\]【】]/g, '')
    .trim();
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
 * URL が Prime Video の作品詳細・再生ページかどうかを判定します。
 */
export function isPrimeVideoDetailUrl(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    const host = url.hostname.toLowerCase();
    const path = url.pathname;
    if (host.includes('primevideo.com')) {
      return (
        path.includes('/detail/') ||
        path.includes('/watch/') ||
        path.includes('/region/fe/detail/')
      );
    }
    if (host.includes('amazon.co.jp')) {
      return (
        path.includes('/gp/video/detail/') ||
        path.includes('/gp/video/watch/') ||
        path.includes('/gp/video/offers') ||
        /\/dp\/[A-Z0-9]{10}/i.test(path) ||
        /\/gp\/product\/[A-Z0-9]{10}/i.test(path)
      );
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * URL が Prime Video の視聴履歴・マイアイテム・一覧系ページかどうかを判定します。
 */
export function isPrimeVideoListOrHistoryUrl(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    const host = url.hostname.toLowerCase();
    const path = url.pathname.toLowerCase();
    if (host.includes('primevideo.com')) {
      return !isPrimeVideoDetailUrl(rawUrl);
    }
    if (host.includes('amazon.co.jp')) {
      return (
        path.includes('/gp/video/settings/watch-history') ||
        path.includes('/gp/video/mystuff') ||
        path.includes('/gp/video/storefront') ||
        path.includes('/gp/video/search') ||
        path.includes('/gp/video/watchlist') ||
        path.includes('/gp/video/library')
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
 * "S2 E3 - タイトル" や "シーズン2 エピソード3" などの文字列からシーズン番号を抽出します。
 */
export function parseSeasonNumberFromText(text: string): number | undefined {
  const patterns = [/S(\d+)\s*E\d+/i, /シーズン\s*(\d+)/i, /Season\s*(\d+)/i];
  for (const re of patterns) {
    const m = text.match(re);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > 0 && n <= 100) return n;
    }
  }
  return undefined;
}

/** 再生プログレスバーがこの割合（%）以上なら視聴済み（既読）とみなすしきい値 */
const WATCHED_PERCENT_THRESHOLD = 85;
/** ボタン・ラベル等のテキストから視聴済みを示す表現を判定する正規表現 */
const WATCHED_TEXT_REGEX = /(視聴済|もう一度観る|もう一度再生|watch again|\bwatched\b)/i;

/**
 * エピソードカード等のコンテナ要素内から再生進捗率（0〜100%）を読み取ります。
 * Prime Video の DOM 構造バリエーションに耐えられるよう、3段階でフォールバック探索します。
 */
function extractProgressPercentFromElement(container: Element): number | undefined {
  // 1. HTML標準の <progress value="..." max="..."> 要素
  const progressEl = container.querySelector('progress');
  if (progressEl) {
    const val = Number(progressEl.getAttribute('value'));
    const max = Number(progressEl.getAttribute('max') || '100');
    if (Number.isFinite(val) && Number.isFinite(max) && max > 0) {
      const pct = max <= 1 ? val * 100 : (val / max) * 100;
      return Math.max(0, Math.min(100, Math.round(pct)));
    }
  }

  // 2. WAI-ARIA の [role="progressbar"] 要素
  const ariaBar = container.querySelector('[role="progressbar"]');
  if (ariaBar) {
    const now = Number(ariaBar.getAttribute('aria-valuenow'));
    const max = Number(ariaBar.getAttribute('aria-valuemax') || '100');
    if (Number.isFinite(now) && Number.isFinite(max) && max > 0) {
      const pct = max <= 1 ? now * 100 : (now / max) * 100;
      return Math.max(0, Math.min(100, Math.round(pct)));
    }
  }

  // 3. プログレスバーのインライン style="width: XX%"（誤検知防止のためクラス名や属性も確認）
  const barCandidates = container.querySelectorAll<HTMLElement>(
    '[data-automation-id*="progress"], [class*="progress"], [class*="Progress"], [style*="width"]'
  );
  for (const el of Array.from(barCandidates)) {
    const styleAttr = el.getAttribute('style') || '';
    const match = styleAttr.match(/width\s*:\s*([0-9]+(?:\.[0-9]+)?)%/i);
    if (match) {
      const pct = Number(match[1]);
      if (Number.isFinite(pct) && pct >= 0 && pct <= 100) {
        const cls = (el.getAttribute('class') || '').toLowerCase();
        const aid = (el.getAttribute('data-automation-id') || '').toLowerCase();
        const role = (el.getAttribute('role') || '').toLowerCase();
        if (
          cls.includes('progress') ||
          aid.includes('progress') ||
          role === 'progressbar' ||
          el.parentElement?.className?.toLowerCase?.().includes('progress')
        ) {
          return Math.round(pct);
        }
      }
    }
  }

  return undefined;
}

/**
 * 1エピソードのカード要素内から、進捗バー・視聴済みバッジ・ボタン文言を総合して既読状態を判定します。
 */
function detectWatchedInContainer(container: Element | null): {
  watched: boolean;
  progressPercent?: number;
} {
  if (!container) return { watched: false };

  // 進捗バーがしきい値（85%）以上であれば既読と判定
  const progressPercent = extractProgressPercentFromElement(container);
  if (progressPercent !== undefined && progressPercent >= WATCHED_PERCENT_THRESHOLD) {
    return { watched: true, progressPercent };
  }

  // 視聴済みバッジ・aria-label による判定
  if (
    container.querySelector(
      '[data-automation-id*="watched"], [data-testid*="watched"], [aria-label*="視聴済"], [aria-label*="Watched"], [aria-label*="もう一度観る"], [aria-label*="Watch again"]'
    )
  ) {
    return { watched: true, progressPercent: progressPercent ?? 100 };
  }

  // カード内のボタン・ラベル文言（「もう一度観る」等）による判定
  const labelNodes = container.querySelectorAll(
    'button, a, span, div[aria-label], [data-automation-id]'
  );
  for (const el of Array.from(labelNodes)) {
    const aria = el.getAttribute('aria-label') || '';
    if (aria && WATCHED_TEXT_REGEX.test(aria)) {
      return { watched: true, progressPercent: progressPercent ?? 100 };
    }
    const text = el.textContent?.trim() || '';
    if (text.length > 0 && text.length <= 40 && WATCHED_TEXT_REGEX.test(text)) {
      return { watched: true, progressPercent: progressPercent ?? 100 };
    }
  }

  return { watched: false, progressPercent };
}

/**
 * Prime Video 作品詳細ページの DOM から、エピソード一覧と各話の既読状態を抽出します。
 */
export function extractPrimeEpisodesFromDom(doc: Document): PrimeDetectedEpisode[] {
  const selectors = [
    '[data-automation-id^="ep-title"]',
    '[data-testid="episode-title"]',
    'li[id^="av-ep-episodes"] h3',
    '.js-node-episode-container h3',
    'ol li h3',
  ];

  const seen = new Map<number, PrimeDetectedEpisode>();
  let fallbackIndex = 1;

  for (const sel of selectors) {
    const nodes = doc.querySelectorAll(sel);
    if (nodes.length === 0) continue;

    nodes.forEach((node) => {
      const raw = node.textContent?.trim();
      if (!raw || raw.length > 160) return;
      const parsedNum = parseEpisodeNumberFromText(raw) ?? fallbackIndex++;
      const parsedSeason = parseSeasonNumberFromText(raw);

      const container =
        node.closest(
          'li[id^="av-ep-episodes"], [data-automation-id^="ep-listitem"], [data-testid="episode-card"], .js-node-episode-container, li, article'
        ) ?? node.parentElement;

      const watchedInfo = detectWatchedInContainer(container);

      const existing = seen.get(parsedNum);
      if (!existing) {
        const cleaned = raw
          .replace(/^S\d+\s*E\d+\s*[-–:]?\s*/i, '')
          .replace(/^エピソード\s*\d+\s*[-–:]?\s*/i, '')
          .replace(/^\d+\.\s*/, '')
          .trim();
        seen.set(parsedNum, {
          episodeNumber: parsedNum,
          seasonNumber: parsedSeason,
          name: cleaned || `第${parsedNum}話`,
          watched: watchedInfo.watched,
          progressPercent: watchedInfo.progressPercent,
        });
      } else if (watchedInfo.watched && !existing.watched) {
        seen.set(parsedNum, {
          ...existing,
          watched: true,
          progressPercent: watchedInfo.progressPercent ?? existing.progressPercent,
        });
      }
    });

    if (seen.size > 0) break;
  }

  return Array.from(seen.values()).sort((a, b) => a.episodeNumber - b.episodeNumber);
}

/**
 * 映画の詳細ページから、既に視聴済み（「もう一度観る」表示や進捗バー85%以上）かを判定します。
 */
export function extractPrimeMovieWatchedFromDom(doc: Document): boolean {
  const detailArea =
    doc.querySelector('.av-detail-section, [data-automation-id="detail-header"], main') ??
    doc.body;
  if (!detailArea) return false;

  const primaryActions = detailArea.querySelectorAll(
    'a[data-automation-id*="play"], button[data-automation-id*="play"], [data-testid*="play"], a[href*="/gp/video/detail/"], button'
  );
  for (const el of Array.from(primaryActions)) {
    const text = `${el.textContent || ''} ${el.getAttribute('aria-label') || ''}`.trim();
    if (text.length <= 80 && WATCHED_TEXT_REGEX.test(text)) {
      return true;
    }
  }

  const progress = extractProgressPercentFromElement(detailArea);
  return progress !== undefined && progress >= WATCHED_PERCENT_THRESHOLD;
}

/**
 * サインイン画面へのリダイレクトやログインフォームの存在から、Amazon 未ログイン状態かを判定します。
 */
export function isPrimeLoginRequired(doc: Document, href: string): boolean {
  try {
    const url = new URL(href);
    if (url.pathname.includes('/ap/signin') || url.pathname.includes('/signin')) {
      return true;
    }
  } catch {
    // ignore invalid URL
  }
  return Boolean(
    doc.querySelector('form[name="signIn"], input#ap_email, input#ap_password')
  );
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
 * Prime Video の Web プレイヤーが画面上で再生中（または開いている）場合に作品タイトルを取得します。
 */
export function extractActivePlayerTitle(doc: Document): string {
  const selectors = [
    '.atvwebplayersdk-title-text',
    '[data-automation-id="player-title"]',
    '#dv-web-player h1',
    '.webPlayerUIContainer h1',
  ];
  for (const sel of selectors) {
    const text = doc.querySelector(sel)?.textContent?.trim();
    if (text && text.length > 0 && text.length < 180) {
      return cleanPrimeVideoTitle(text);
    }
  }
  return '';
}

/**
 * img 要素から有効なサムネイル画像 URL を抽出します（src / data-src / srcset / data-a-dynamic-image 対応）。
 * 1px 透過ピクセルや SVG などのプレースホルダは除外します。
 */
export function extractImageUrlFromElement(
  img: Element | null | undefined,
  origin: string
): string | undefined {
  if (!img) return undefined;

  const candidates: string[] = [];
  const dataSrc = img.getAttribute('data-src')?.trim();
  const src = img.getAttribute('src')?.trim();
  const srcset = img.getAttribute('srcset')?.trim();
  const dynamicImg = img.getAttribute('data-a-dynamic-image')?.trim();

  if (dataSrc) candidates.push(dataSrc);
  if (src) candidates.push(src);
  if (srcset) {
    const first = srcset.split(',')[0]?.trim().split(/\s+/)[0];
    if (first) candidates.push(first);
  }
  if (dynamicImg && dynamicImg.startsWith('{')) {
    try {
      const parsed = JSON.parse(dynamicImg) as Record<string, unknown>;
      const firstKey = Object.keys(parsed)[0];
      if (firstKey) candidates.push(firstKey);
    } catch {
      // ignore invalid JSON
    }
  }

  for (const raw of candidates) {
    if (!raw || raw.startsWith('data:')) continue;
    const lower = raw.toLowerCase();
    if (
      lower.includes('transparent-pixel') ||
      lower.includes('grey-pixel') ||
      lower.includes('spinner') ||
      lower.endsWith('.svg')
    ) {
      continue;
    }
    try {
      const resolved = new URL(raw, origin).toString();
      if (resolved.startsWith('http://') || resolved.startsWith('https://')) {
        return resolved;
      }
    } catch {
      // ignore invalid URL
    }
  }
  return undefined;
}

/**
 * Prime Video の視聴履歴・マイアイテム・一覧ページ DOM から作品候補（タイトル＋URL＋サムネイル）を抽出します。
 * リンク直下のテキストだけでなく、aria-label / title / 内包する img[alt] / 近傍の見出し・画像要素も探索し、
 * 同一URLの画像リンクとテキストリンクに分かれている場合も自動でマージします。
 */
export function extractPrimeWatchHistoryFromDom(
  doc: Document,
  origin: string
): Array<{ title: string; url: string; posterUrl?: string }> {
  const results = new Map<string, { title: string; url: string; posterUrl?: string }>();
  const postersByUrl = new Map<string, string>();

  const links = doc.querySelectorAll<HTMLAnchorElement>(
    'a[href*="/gp/video/detail/"], a[href*="/gp/video/watch/"], a[href*="/gp/video/offers"], a[href*="/detail/"], a[href*="/dp/"], a[href*="/gp/product/"]'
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

    const container = a.closest('li, article, section, [data-testid], [data-automation-id]');
    const directImg = a.querySelector('img');
    const containerImg = container?.querySelector('img');
    const posterUrl =
      extractImageUrlFromElement(directImg, origin) ??
      extractImageUrlFromElement(containerImg, origin);

    if (posterUrl && !postersByUrl.has(fullUrl)) {
      postersByUrl.set(fullUrl, posterUrl);
    }

    const imgAlt = directImg?.getAttribute('alt') || '';
    const nearbyTitle =
      container
        ?.querySelector('h1, h2, h3, h4, [data-automation-id*="title"]')
        ?.textContent?.trim() || '';

    const rawTitle =
      a.getAttribute('aria-label') ||
      a.getAttribute('title') ||
      a.textContent?.trim() ||
      imgAlt ||
      nearbyTitle ||
      '';
    const title = cleanPrimeVideoTitle(rawTitle);
    if (!title || title.length < 2 || title.length > 140) return;
    // 汎用的なボタン文言や操作ラベルを除外
    if (
      /^(詳細|再生|続きを観る|エピソード|ウォッチリスト|削除|視聴履歴から削除|評価|設定|ログイン|サインイン|Prime Video|もっと見る|すべて表示)/.test(
        title
      )
    ) {
      return;
    }

    const existing = results.get(fullUrl);
    const resolvedPoster = posterUrl ?? postersByUrl.get(fullUrl);
    if (!existing) {
      results.set(fullUrl, {
        title,
        url: fullUrl,
        ...(resolvedPoster ? { posterUrl: resolvedPoster } : {}),
      });
    } else {
      const nextTitle =
        title.length > existing.title.length && existing.title.length < 6
          ? title
          : existing.title;
      const nextPoster = existing.posterUrl ?? resolvedPoster;
      results.set(fullUrl, {
        title: nextTitle,
        url: fullUrl,
        ...(nextPoster ? { posterUrl: nextPoster } : {}),
      });
    }
  });

  // 画像リンクがテキストリンクより後に現れた場合にもサムネイルを補完する
  return Array.from(results.values())
    .map((entry) => {
      if (entry.posterUrl) return entry;
      const fallbackPoster = postersByUrl.get(entry.url);
      return fallbackPoster ? { ...entry, posterUrl: fallbackPoster } : entry;
    })
    .slice(0, 300);
}

/**
 * Prime Video ページ（詳細ページまたは再生プレイヤー表示中）のタイトル・ポスター・話数・既読状態を抽出します。
 */
export function extractPrimePageInfoFromDom(doc: Document, href: string): PrimePageInfo {
  const isDetail = isPrimeVideoDetailUrl(href);
  const playerTitle = extractActivePlayerTitle(doc);
  const hasActivePlayer = Boolean(
    playerTitle ||
      doc.querySelector('#dv-web-player video, .webPlayerUIContainer video')
  );

  const selectors = [
    '[data-automation-id="title"]',
    'h1[data-automation-id="title"]',
    '.avu-full-width h1',
    'h1#title',
    'main h1',
    'h1',
  ];

  let rawTitle = playerTitle;
  if (!rawTitle && isDetail) {
    for (const sel of selectors) {
      const el = doc.querySelector(sel);
      const text = el?.textContent?.trim();
      if (text && text.length > 0 && text.length < 180) {
        rawTitle = text;
        break;
      }
    }
  }

  if (!rawTitle && isDetail) {
    rawTitle = doc.title || '';
  }

  const title = cleanPrimeVideoTitle(rawTitle);
  const ogImage = doc
    .querySelector<HTMLMetaElement>('meta[property="og:image"]')
    ?.getAttribute('content');

  const episodes = isDetail ? extractPrimeEpisodesFromDom(doc) : [];
  const loginRequired = isPrimeLoginRequired(doc, href);
  const movieWatched =
    isDetail && episodes.length === 0 ? extractPrimeMovieWatchedFromDom(doc) : undefined;

  return {
    title,
    url: normalizePrimeVideoUrl(href),
    posterUrl: ogImage || undefined,
    episodes: episodes.length > 0 ? episodes : undefined,
    movieWatched,
    loginRequired: loginRequired || undefined,
    isPrimeVideoPage: (isDetail || hasActivePlayer) && title.length > 0 && !loginRequired,
    detectedAt: new Date().toISOString(),
  };
}
