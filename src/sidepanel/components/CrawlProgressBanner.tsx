import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Loader2,
  SkipForward,
  Square,
  X,
} from 'lucide-react';
import type { CrawlPhase, CrawlState } from '../../types';

/** Side Panel 上部に表示するリアルタイム既読クロール進捗バナーのプロパティ */
interface CrawlProgressBannerProps {
  /** 現在のクロール進捗状態（chrome.storage.local からリアルタイム購読） */
  state: CrawlState;
  /** 「中断」ボタン押下時のコールバック */
  onCancel: () => void;
  /** 「ミニ画面」ボタン押下時にポップアップウィンドウを前面表示するコールバック */
  onFocusWindow: () => void;
  /** 完了・中断・エラー後のサマリーバナーを閉じるコールバック */
  onDismiss: () => void;
}

/** 内部フェーズ値をユーザー向けの日本語テキストへ変換 */
function getPhaseText(phase?: CrawlPhase): string {
  switch (phase) {
    case 'opening':
      return 'ミニ画面を起動中…';
    case 'loading':
      return 'ページ読み込み中…';
    case 'scanning':
      return '既読状態を読み取り中…';
    case 'saving':
      return '保存中…';
    default:
      return '処理中…';
  }
}

/**
 * 既読クロールの進捗（現在処理中のコンテンツ名・進捗バー・対象作品ごとの結果）を
 * Side Panel 内でリアルタイムに表示するコンポーネント。
 */
export function CrawlProgressBanner({
  state,
  onCancel,
  onFocusWindow,
  onDismiss,
}: CrawlProgressBannerProps) {
  const [expanded, setExpanded] = useState(false);

  if (state.status === 'idle') return null;

  const isRunning = state.status === 'running';
  const total = Math.max(1, state.totalCount);
  const done = Math.min(total, state.completedCount);
  const currentNum = isRunning
    ? Math.max(1, Math.min(total, state.currentIndex || done + 1))
    : done;
  const percent =
    state.status === 'completed'
      ? 100
      : Math.min(100, Math.round((done / total) * 100));

  const totalNewlyWatched = state.items.reduce(
    (sum, item) => sum + (item.newlyMarkedWatched ?? 0),
    0
  );
  const skippedCount = state.items.filter((i) => i.status === 'skipped').length;
  const errorCount = state.items.filter((i) => i.status === 'error').length;

  const borderClass =
    state.status === 'error'
      ? 'bg-rose-950/75 border-rose-700/60'
      : state.status === 'completed'
        ? 'bg-emerald-950/70 border-emerald-700/60'
        : state.status === 'cancelled'
          ? 'bg-amber-950/70 border-amber-700/60'
          : 'bg-sky-950/80 border-sky-700/60';

  return (
    <div className={`mx-3 mt-2 rounded-xl border p-3 shrink-0 space-y-2 ${borderClass}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-xs font-bold text-white">
            {isRunning ? (
              <Loader2 className="w-3.5 h-3.5 text-sky-400 animate-spin shrink-0" />
            ) : state.status === 'completed' ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            )}
            <span className="truncate">
              {isRunning
                ? `既読クロール中 (${currentNum} / ${total})`
                : state.status === 'completed'
                  ? `既読クロール完了 (${done}件確認・新規既読 ${totalNewlyWatched}件)`
                  : state.status === 'cancelled'
                    ? '既読クロールを中断しました'
                    : '既読クロールでエラー'}
            </span>
          </div>

          {isRunning && state.currentTitle && (
            <p className="mt-1 text-xs font-semibold text-sky-200 truncate" title={state.currentTitle}>
              現在: {state.currentTitle}
            </p>
          )}

          <p className="mt-0.5 text-[11px] text-slate-300">
            {isRunning
              ? `${getPhaseText(state.currentPhase)} (${percent}%)`
              : state.lastError ||
                [
                  skippedCount > 0 ? `スキップ ${skippedCount}件` : '',
                  errorCount > 0 ? `エラー ${errorCount}件` : '',
                ]
                  .filter(Boolean)
                  .join(' / ') ||
                'すべての対象作品を確認しました'}
          </p>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {isRunning ? (
            <>
              <button
                type="button"
                onClick={onFocusWindow}
                title="クロール中のミニ画面を前面に表示"
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-slate-900/90 hover:bg-slate-800 text-sky-300 text-[11px] font-medium border border-slate-700 cursor-pointer"
              >
                <ExternalLink className="w-3 h-3" />
                <span>ミニ画面</span>
              </button>
              <button
                type="button"
                onClick={onCancel}
                title="クロールを中断"
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-rose-950/80 hover:bg-rose-900 text-rose-200 text-[11px] font-medium border border-rose-700/60 cursor-pointer"
              >
                <Square className="w-2.5 h-2.5 fill-current" />
                <span>中断</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={onDismiss}
              title="閉じる"
              className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-slate-800/70 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Progress Bar */}
      <div className="w-full h-1.5 rounded-full bg-slate-900/90 overflow-hidden">
        <div
          className={`h-full transition-all duration-300 ${
            state.status === 'error'
              ? 'bg-rose-400'
              : state.status === 'completed'
                ? 'bg-emerald-400'
                : state.status === 'cancelled'
                  ? 'bg-amber-400'
                  : 'bg-sky-400'
          }`}
          style={{ width: `${percent}%` }}
        />
      </div>

      {/* Expandable Item Breakdown */}
      {state.items.length > 0 && (
        <div>
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="inline-flex items-center gap-1 text-[11px] text-slate-300 hover:text-white cursor-pointer"
          >
            {expanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            <span>対象作品一覧 ({state.items.length}件)</span>
          </button>

          {expanded && (
            <ul className="mt-1.5 max-h-36 overflow-y-auto space-y-1 pr-1">
              {state.items.map((item) => (
                <li
                  key={item.itemId}
                  className="flex items-center justify-between gap-2 text-[11px] px-2 py-1 rounded-md bg-slate-950/70"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    {item.status === 'running' ? (
                      <Loader2 className="w-3 h-3 text-sky-400 animate-spin shrink-0" />
                    ) : item.status === 'done' ? (
                      <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />
                    ) : item.status === 'skipped' ? (
                      <SkipForward className="w-3 h-3 text-slate-500 shrink-0" />
                    ) : item.status === 'error' ? (
                      <AlertTriangle className="w-3 h-3 text-rose-400 shrink-0" />
                    ) : (
                      <span className="w-2 h-2 rounded-full bg-slate-600 shrink-0 ml-0.5" />
                    )}
                    <span className="truncate text-slate-200">{item.title}</span>
                  </div>
                  <span className="text-[10px] text-slate-400 shrink-0">
                    {item.message || (item.status === 'pending' ? '待機中' : '')}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

