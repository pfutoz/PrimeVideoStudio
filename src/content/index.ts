import {
  extractCurrentPlayingEpisodeNumber,
  extractPrimePageInfoFromDom,
  extractPrimeWatchHistoryFromDom,
  isPrimeVideoDetailUrl,
} from '../lib/primeParser';
import type { PrimePageInfo, RuntimeMessage } from '../types';

const WIDGET_HOST_ID = 'prime-video-studio-floating-host';
const TOAST_HOST_ID = 'prime-video-studio-toast-host';

function isActualPrimeVideoDom(): boolean {
  const href = window.location.href;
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
  if (!isActualPrimeVideoDom()) {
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
  if (!isActualPrimeVideoDom()) return;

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
  if (!isActualPrimeVideoDom()) return;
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

// Listen for requests from the Side Panel
chrome.runtime.onMessage.addListener((message: RuntimeMessage, _sender, sendResponse) => {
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
    const entries = extractPrimeWatchHistoryFromDom(document, window.location.origin);
    sendResponse({ entries });
    return true;
  }

  return false;
});

// Initial render + route change detection + playback watcher
let lastHref = window.location.href;
void renderWidget();
setTimeout(() => void recordPageVisit(), 1500);

setInterval(() => {
  if (window.location.href !== lastHref) {
    lastHref = window.location.href;
    setTimeout(() => {
      void renderWidget();
      void recordPageVisit();
    }, 1000);
  }
}, 1500);

setInterval(() => {
  void pollVideoPlayback();
}, 10000);

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === 'local' && changes.primeVideoStudioData) {
    void renderWidget();
  }
});
