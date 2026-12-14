import type { AppSettings, TrackedItem } from '../../types';

/** 同期スナップショットおよびストレージのスキーマバージョン */
export const SYNC_SCHEMA_VERSION = 3;

/**
 * 同期先プロバイダーへ渡す認証情報（同期キー／トークン方式）。
 * ブラウザ種別（Chrome / Edge / Brave 等）に依存せず、同じキーで同一ユーザー空間を識別します。
 */
export interface SyncCredentials {
  /** 複数ブラウザ・PCで共有する同期キー（例: PVS-XXXX-XXXX-XXXX） */
  syncKey: string;
  /** 外部クラウド同期アダプター用の認証トークン（任意） */
  syncToken?: string;
  /** カスタム REST API 等を利用する場合の接続先URL（任意） */
  endpointUrl?: string;
}

/**
 * 端末間同期およびJSONバックアップでやり取りするスナップショット形式。
 * deletedItems（削除トゥームストーン）を含めることで、オフライン削除も他端末へ安全に伝播できます。
 */
export interface SyncSnapshot {
  schemaVersion: number;
  exportedAt: string;
  deviceId: string;
  /** syncKey から決定論的に導出される同期空間識別子 */
  spaceId?: string;
  items: TrackedItem[];
  deletedItems: Record<string, string>;
  settings?: Partial<AppSettings>;
}

/** リモート同期先からの取得（pull）結果 */
export interface SyncPullResult {
  snapshot: SyncSnapshot | null;
  revision?: string;
}

/** リモート同期先への保存（push）結果 */
export interface SyncPushResult {
  revision?: string;
}

/**
 * 差し替え可能な同期バックエンドの共通インターフェース。
 * 将来的に GitHub Gist / Cloudflare Workers / Supabase / WebDAV 等を追加する際は
 * このインターフェースを実装するだけで SyncEngine に組み込めます。
 */
export interface SyncAdapter {
  readonly id: string;
  readonly label: string;
  /** 同期に必要な認証情報が揃っているかを検証する */
  isConfigured(credentials: SyncCredentials): Promise<boolean>;
  /** リモート上の最新スナップショットを取得する */
  pull(credentials: SyncCredentials): Promise<SyncPullResult>;
  /** マージ済みスナップショットをリモートへ保存する */
  push(
    credentials: SyncCredentials,
    snapshot: SyncSnapshot,
    expectedRevision?: string
  ): Promise<SyncPushResult>;
}

// 誤読しやすい文字（0/O, 1/I）を除いた同期キー用アルファベット
const KEY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/**
 * 複数ブラウザ・PC間で入力しやすい形式のランダムな同期キーを生成します。
 * 例: "PVS-7K9M-2X4Q-8R5N"
 */
export function generateSyncKey(): string {
  const bytes = new Uint8Array(12);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const chars = Array.from(bytes, (b) => KEY_ALPHABET[b % KEY_ALPHABET.length]).join('');
  return `PVS-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

/**
 * ブラウザ／PCごとに一意な端末識別子（deviceId）を生成します。
 */
export function generateDeviceId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `dev-${crypto.randomUUID().slice(0, 12)}`;
  }
  return `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * 同期キー（syncKey）から決定論的な匿名同期空間ID（spaceId）を導出します。
 * 大文字・小文字や前後空白を正規化してから SHA-256 でハッシュ化するため、
 * 異なるブラウザやPCでも同じ同期キーを入力すれば必ず同じ spaceId になります。
 */
export async function deriveSpaceId(syncKey: string): Promise<string | undefined> {
  const normalized = syncKey.trim().toUpperCase();
  if (!normalized) return undefined;

  if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
    const data = new TextEncoder().encode(`prime-video-studio:${normalized}`);
    const digest = await crypto.subtle.digest('SHA-256', data);
    const hex = Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    return `space-${hex.slice(0, 16)}`;
  }

  // Web Crypto subtle が利用できない環境向けの決定論的フォールバック（FNV-1a）
  let hash = 0x811c9dc5;
  for (let i = 0; i < normalized.length; i += 1) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `space-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}
