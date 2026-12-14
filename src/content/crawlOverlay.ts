import type { CrawlPhase, CrawlState, RuntimeMessage } from '../types';

/** ミニ画面の上部に表示する進捗オーバーレイの Shadow DOM ホストID */
const OVERLAY_HOST_ID = 'prime-video-studio-crawl-overlay-host';

/** 作品名やエラー文を安全に HTML へ埋め込むためのエスケープ処理 */
function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** クロール処理フェーズを日本語ラベルへ変換 */
function getPhaseLabel(phase?: CrawlPhase): string {
  switch (phase) {
    case 'opening':
      return 'ミニ画面を起動中…';
    case 'loading':
      return 'ページを読み込み中…';
    case 'scanning':
      return 'エピソード・既読状態を取得中…';
    case 'saving':
      return '既読情報を保存中…';
    default:
      return '処理中…';
  }
}

/** ミニ画面の進捗オーバーレイをDOMから削除します */
export function removeCrawlOverlay(): void {
  const existing = document.getElementById(OVERLAY_HOST_ID);
  if (existing) existing.remove();
}

/**
 * クロール専用ミニ画面の最上部に、現在のコンテンツ名・進捗率・処理フェーズ・中断ボタンを表示します。
 * Prime Video 側の CSS と干渉しないよう Shadow DOM 内に隔離して描画します。
 */
export function renderCrawlOverlay(state: CrawlState): void {
  if (state.status === 'idle') {
    removeCrawlOverlay();
    return;
  }

  let host = document.getElementById(OVERLAY_HOST_ID);
  if (!host) {
    host = document.createElement('div');
    host.id = OVERLAY_HOST_ID;
    host.style.position = 'fixed';
    host.style.top = '0';
    host.style.left = '0';
    host.style.right = '0';
    host.style.zIndex = '2147483647';
    host.style.pointerEvents = 'auto';
    document.documentElement.appendChild(host);
  }

  const shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' });

  const total = Math.max(1, state.totalCount);
  const done = Math.min(total, state.completedCount);
  const currentNum =
    state.status === 'running'
      ? Math.max(1, Math.min(total, state.currentIndex || done + 1))
      : done;
  const percent =
    state.status === 'completed'
      ? 100
      : Math.min(100, Math.round((done / total) * 100));

  const titleText = state.currentTitle ? escapeHtml(state.currentTitle) : '読み込み中…';

  const statusHeading =
    state.status === 'running'
      ? `既読クロール中 (${currentNum} / ${total})`
      : state.status === 'completed'
        ? `クロール完了 (${done} / ${total})`
        : state.status === 'cancelled'
          ? 'クロールを中断しました'
          : 'クロールでエラーが発生しました';

  const subText =
    state.status === 'running'
      ? getPhaseLabel(state.currentPhase)
      : state.lastError
        ? escapeHtml(state.lastError)
        : 'まもなく自動で閉じます…';

  const accentColor =
    state.status === 'error'
      ? '#FB7185'
      : state.status === 'completed'
        ? '#34D399'
        : state.status === 'cancelled'
          ? '#FBBF24'
          : '#38BDF8';

  shadow.innerHTML = `
    <style>
      .pvs-bar-wrap {
        box-sizing: border-box;
        width: 100%;
        padding: 12px 14px;
        background: rgba(9, 14, 26, 0.96);
        border-bottom: 2px solid ${accentColor};
        color: #F8FAFC;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.55);
        backdrop-filter: blur(10px);
      }
      .pvs-top {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
      }
      .pvs-badge {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        font-size: 12px;
        font-weight: 700;
        color: ${accentColor};
      }
      .pvs-spinner {
        width: 12px;
        height: 12px;
        border-radius: 50%;
        border: 2px solid rgba(56, 189, 248, 0.25);
        border-top-color: ${accentColor};
        animation: pvs-spin 0.8s linear infinite;
        flex-shrink: 0;
      }
      @keyframes pvs-spin {
        to { transform: rotate(360deg); }
      }
      .pvs-title {
        margin-top: 6px;
        font-size: 14px;
        font-weight: 700;
        color: #FFFFFF;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .pvs-sub {
        margin-top: 2px;
        font-size: 11px;
        color: #94A3B8;
      }
      .pvs-track {
        margin-top: 8px;
        width: 100%;
        height: 6px;
        border-radius: 9999px;
        background: rgba(148, 163, 184, 0.2);
        overflow: hidden;
      }
      .pvs-fill {
        height: 100%;
        width: ${percent}%;
        background: ${accentColor};
        border-radius: 9999px;
        transition: width 0.25s ease;
      }
      .pvs-cancel {
        padding: 4px 10px;
        border-radius: 6px;
        border: 1px solid rgba(248, 113, 113, 0.5);
        background: rgba(127, 29, 29, 0.45);
        color: #FECACA;
        font-size: 11px;
        font-weight: 600;
        cursor: pointer;
        flex-shrink: 0;
      }
      .pvs-cancel:hover {
        background: rgba(153, 27, 27, 0.75);
      }
    </style>
    <div class="pvs-bar-wrap">
      <div class="pvs-top">
        <div class="pvs-badge">
          ${state.status === 'running' ? '<span class="pvs-spinner"></span>' : ''}
          <span>Prime Video Studio — ${statusHeading}</span>
        </div>
        ${
          state.status === 'running'
            ? '<button type="button" class="pvs-cancel" id="pvs-crawl-cancel">中断</button>'
            : ''
        }
      </div>
      <div class="pvs-title" title="${titleText}">作品: ${titleText}</div>
      <div class="pvs-sub">${subText} (${percent}%)</div>
      <div class="pvs-track"><div class="pvs-fill"></div></div>
    </div>
  `;

  const cancelBtn = shadow.getElementById('pvs-crawl-cancel');
  cancelBtn?.addEventListener('click', () => {
    void chrome.runtime.sendMessage({ type: 'CANCEL_CRAWL' } satisfies RuntimeMessage);
  });
}

