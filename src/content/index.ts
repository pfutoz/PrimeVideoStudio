import {
  extractCurrentPlayingEpisodeNumber,
  extractPrimePageInfoFromDom,
  extractPrimeWatchHistoryFromDom,
  isPrimeLoginRequired,
  isPrimeVideoDetailUrl,
} from '../lib/primeParser';
import { CRAWL_STATE_KEY } from '../lib/storage';
import type { CrawlState, PrimePageInfo, RuntimeMessage } from '../types';
import { renderCrawlOverlay } from './crawlOverlay';

const WIDGET_HOST_ID = 'prime-video-studio-floating-host';
const TOAST_HOST_ID = 'prime-video-studio-toast-host';

/** このタブが既読クロール用のミニ画面タブであるかどうかのフラグ（true時は通常のPVSボタンや視聴記録を抑制） */
let isDedicatedCrawlTab = false;

/** 現在のページが Prime Video の作品詳細または再生プレイヤー表示中かを判定 */
function isActualPrimeVideoDom(): boolean {
  const href = window.location.href;
  // ストアフロント等からオーバーレイ再生プレイヤーを開いている場合も検出対象にする
  const hasWebPlayer = Boolean(
    document.querySelector('#dv-web-player video') ||
      document.querySelector('.atvwebplayersdk-title-text') ||
      document.querySelector('.webPlayerUIContainer video')
  );
  if (hasWebPlayer) {
    return true;
  }

  if (href.includes('primevideo.com') || href.includes('/gp/video/')) {
    return isPrimeVideoDetailUrl(href);
  }
  if (isPrimeVideoDetailUrl(href)) {
    return Boolean(
      document.querySelector('[data-automation-id="title"]') ||
        document.querySelector('#dv-web-player') ||
        document.querySelector('.av-detail-section') ||
        document.querySelector('[data-testid="title"]') ||
        document.title.toLowerCase().includes('prime video')
    );
  }
  return false;
}

function removeWidget(): void {
  const existing = document.getElementById(WIDGET_HOST_ID);
  if (existing) existing.remove();
}

function showAutoRegisterToast(title: string): void {
  const existing = document.getElementById(TOAST_HOST_ID);
  if (existing) existing.remove();

  const host = document.createElement('div');
  host.id = TOAST_HOST_ID;
  host.style.position = 'fixed';
  host.style.bottom = '72px';
  host.style.right = '20px';
  host.style.zIndex = '2147483645';
  document.body.appendChild(host);

  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = `
    <style>
      .pvs-toast {
        padding: 10px 14px;
        border-radius: 12px;
        background: rgba(15, 23, 42, 0.96);
        border: 1px solid rgba(16, 185, 129, 0.5);
        color: #ECFDF5;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        font-size: 12px;
        font-weight: 600;
        box-shadow: 0 10px 28px rgba(0, 0, 0, 0.5);
        max-width: 300px;
      }
      .pvs-sub {
        display: block;
        margin-top: 2px;
        font-size: 11px;
        font-weight: 400;
        color: #94A3B8;
      }
    </style>
    <div class="pvs-toast">
      「${title}」を自動登録しました
      <span class="pvs-sub">Prime Video Studio のマイリストに追加済み</span>
    </div>
  `;

  setTimeout(() => host.remove(), 5500);
}

async function renderWidget(): Promise<void> {
  if (isDedicatedCrawlTab || !isActualPrimeVideoDom()) {
    removeWidget();
    return;
  }

  const pageInfo: PrimePageInfo = extractPrimePageInfoFromDom(document, window.location.href);
  if (!pageInfo.isPrimeVideoPage || !pageInfo.title) {
    removeWidget();
    return;
  }

  let status: { tracked: boolean; unwatchedCount?: number } = { tracked: false };
  try {
    status = await chrome.runtime.sendMessage({
      type: 'GET_PAGE_TRACK_STATUS',
      url: pageInfo.url,
      title: pageInfo.title,
    } satisfies RuntimeMessage);
  } catch {
    return;
  }

  let host = document.getElementById(WIDGET_HOST_ID);
  if (!host) {
    host = document.createElement('div');
    host.id = WIDGET_HOST_ID;
    host.style.position = 'fixed';
    host.style.bottom = '20px';
    host.style.right = '20px';
    host.style.zIndex = '2147483640';
    document.body.appendChild(host);
  }

  const shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' });

  const badgeText = status.tracked
    ? status.unwatchedCount && status.unwatchedCount > 0
      ? `未視聴 ${status.unwatchedCount}話`
      : '登録済み・視聴完了'
    : 'Studio に登録';

  const dotColor = status.tracked
    ? status.unwatchedCount && status.unwatchedCount > 0
      ? '#00A8E1'
      : '#10B981'
    : '#38BDF8';

  shadow.innerHTML = `
    <style>
      .pvs-btn {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        padding: 10px 14px;
        border-radius: 9999px;
        border: 1px solid rgba(56, 189, 248, 0.35);
        background: rgba(15, 23, 42, 0.94);
        color: #F8FAFC;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        font-size: 13px;
        font-weight: 600;
        cursor: pointer;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
        backdrop-filter: blur(8px);
        transition: transform 0.15s ease, border-color 0.15s ease, background 0.15s ease;
      }
      .pvs-btn:hover {
        transform: translateY(-1px);
        border-color: rgba(56, 189, 248, 0.8);
        background: rgba(15, 23, 42, 1);
      }
      .pvs-dot {
        width: 8px;
        height: 8px;
        border-radius: 50%;
        background: ${dotColor};
        box-shadow: 0 0 8px ${dotColor};
        flex-shrink: 0;
      }
      .pvs-brand {
        color: #94A3B8;
        font-size: 11px;
        font-weight: 500;
      }
    </style>
    <button class="pvs-btn" type="button" title="Prime Video Studio サイドパネルを開く">
      <span class="pvs-dot"></span>
      <span>${badgeText}</span>
      <span class="pvs-brand">PVS</span>
    </button>
  `;

  const btn = shadow.querySelector('button');
  btn?.addEventListener('click', () => {
    const latestInfo = extractPrimePageInfoFromDom(document, window.location.href);
    chrome.runtime.sendMessage({
      type: 'OPEN_SIDEPANEL',
      pageInfo: latestInfo,
    } satisfies RuntimeMessage);
  });
}

// Track active video playback every 10 seconds to record watch history & auto-register favorites
async function pollVideoPlayback(): Promise<void> {
  if (isDedicatedCrawlTab || !isActualPrimeVideoDom()) return;

  const videos = Array.from(document.querySelectorAll('video'));
  const playingVideo = videos.find((v) => !v.paused && !v.ended && v.readyState >= 2 && v.currentTime > 1);
  if (!playingVideo) return;

  const pageInfo = extractPrimePageInfoFromDom(document, window.location.href);
  if (!pageInfo.title) return;

  const currentEpisodeNumber = extractCurrentPlayingEpisodeNumber(document);

  try {
    const res = (await chrome.runtime.sendMessage({
      type: 'RECORD_WATCH_PROGRESS',
      pageInfo,
      deltaSeconds: 10,
      currentEpisodeNumber,
    } satisfies RuntimeMessage)) as { ok: boolean; autoRegistered?: boolean };

    if (res?.autoRegistered) {
      showAutoRegisterToast(pageInfo.title);
      void renderWidget();
    }
  } catch {
    // Ignore when extension reloads
  }
}

// Record a lightweight visit (0 seconds) on detail pages so user can also pick recently viewed items
async function recordPageVisit(): Promise<void> {
  if (isDedicatedCrawlTab || !isActualPrimeVideoDom()) return;
  const pageInfo = extractPrimePageInfoFromDom(document, window.location.href);
  if (!pageInfo.isPrimeVideoPage || !pageInfo.title) return;
  try {
    await chrome.runtime.sendMessage({
      type: 'RECORD_WATCH_PROGRESS',
      pageInfo,
      deltaSeconds: 0,
    } satisfies RuntimeMessage);
  } catch {
    // Ignore
  }
}

/**
 * Prime Video ページのエピソードDOMが遅延描画されるのを最大4秒待機し、
 * タイトル・エピソード一覧・既読状態・ログイン要否を抽出して返します。
 */
async function waitForCrawlDomAndExtract(): Promise<PrimePageInfo> {
  const deadline = Date.now() + 4000;
  let info = extractPrimePageInfoFromDom(document, window.location.href);

  while (Date.now() < deadline) {
    // ログイン画面へ飛ばされている場合は待機せず即座に返す
    if (isPrimeLoginRequired(document, window.location.href)) {
      return extractPrimePageInfoFromDom(document, window.location.href);
    }
    if (info.episodes && info.episodes.length > 0) {
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
    info = extractPrimePageInfoFromDom(document, window.location.href);
  }
  return info;
}

/**
 * ページ読み込み直後に Background へ問い合わせ、このタブがクロール専用ミニ画面であれば
 * 進捗オーバーレイを即座に表示して通常のフローティングボタンを非表示にします。
 */
async function detectIfCrawlTab(): Promise<void> {
  try {
    const res = (await chrome.runtime.sendMessage({
      type: 'IS_CRAWL_TAB',
    } satisfies RuntimeMessage)) as { isCrawlTab?: boolean; state?: CrawlState } | undefined;
    if (res?.isCrawlTab) {
      isDedicatedCrawlTab = true;
      removeWidget();
      if (res.state) {
        renderCrawlOverlay(res.state);
      }
    }
  } catch {
    // 拡張機能リロード直後の接続エラーは無視
  }
}

/**
 * Amazon の視聴履歴ページ（無限スクロール）を段階的にスクロールし、
 * スピナーで遅延読み込みされる過去の視聴履歴をまとめて DOM に展開してから抽出します。
 */
async function collectPrimeHistoryWithAutoScroll(
  maxSteps: number = 8
): Promise<Array<{ title: string; url: string; posterUrl?: string }>> {
  const originalY = window.scrollY;
  let lastCount = extractPrimeWatchHistoryFromDom(document, window.location.origin).length;
  let stagnantSteps = 0;

  for (let step = 0; step < maxSteps; step += 1) {
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'auto' });
    // Amazon の無限スクロール読み込み完了を待機
    await new Promise((resolve) => setTimeout(resolve, 1100));

    const currentCount = extractPrimeWatchHistoryFromDom(document, window.location.origin).length;
    if (currentCount <= lastCount) {
      stagnantSteps += 1;
      // 2回連続で件数が増えなければ末尾に到達したとみなして終了
      if (stagnantSteps >= 2) break;
    } else {
      stagnantSteps = 0;
      lastCount = currentCount;
    }
  }

  const allEntries = extractPrimeWatchHistoryFromDom(document, window.location.origin);
  window.scrollTo({ top: originalY, behavior: 'auto' });
  return allEntries;
}

// 既存タブへのオンデマンド注入（chrome.scripting.executeScript）で二重初期化されないようガード
const pvsWindow = window as unknown as { __pvsContentInitialized?: boolean };
if (!pvsWindow.__pvsContentInitialized) {
  pvsWindow.__pvsContentInitialized = true;

  // Side Panel およびバックグラウンドクロールエンジンからのメッセージを受信
  chrome.runtime.onMessage.addListener((message: RuntimeMessage, _sender, sendResponse) => {
    if (message.type === 'CRAWL_SCAN_PAGE') {
      isDedicatedCrawlTab = true;
      removeWidget();
      renderCrawlOverlay(message.crawlState);
      void waitForCrawlDomAndExtract().then((pageInfo) => {
        sendResponse(pageInfo);
      });
      return true;
    }

    if (message.type === 'GET_ACTIVE_PRIME_PAGE') {
      if (!isActualPrimeVideoDom()) {
        sendResponse({
          isPrimeVideoPage: false,
          title: '',
          url: window.location.href,
          detectedAt: new Date().toISOString(),
        });
      } else {
        sendResponse(extractPrimePageInfoFromDom(document, window.location.href));
      }
      return true;
    }

    if (message.type === 'GET_PRIME_HISTORY_FROM_TAB') {
      if (message.autoScroll) {
        void collectPrimeHistoryWithAutoScroll(message.maxScrollSteps ?? 8).then((entries) => {
          sendResponse({ entries });
        });
      } else {
        const entries = extractPrimeWatchHistoryFromDom(document, window.location.origin);
        sendResponse({ entries });
      }
      return true;
    }

    return false;
  });

  // 初期描画 + ルート変更監視 + 再生進捗ポーリング
  let lastHref = window.location.href;
  void detectIfCrawlTab().then(() => {
    if (!isDedicatedCrawlTab) {
      void renderWidget();
      setTimeout(() => void recordPageVisit(), 1500);
    }
  });

  setInterval(() => {
    if (window.location.href !== lastHref) {
      lastHref = window.location.href;
      if (!isDedicatedCrawlTab) {
        setTimeout(() => {
          void renderWidget();
          void recordPageVisit();
        }, 1000);
      }
    }
  }, 1500);

  setInterval(() => {
    void pollVideoPlayback();
  }, 10000);

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    if (changes.primeVideoStudioData && !isDedicatedCrawlTab) {
      void renderWidget();
    }
    if (changes[CRAWL_STATE_KEY] && isDedicatedCrawlTab) {
      const nextState = changes[CRAWL_STATE_KEY].newValue as CrawlState | undefined;
      if (nextState) {
        renderCrawlOverlay(nextState);
      }
    }
  });
}
