import { mergeSnapshots } from './merge';
import {
  deriveSpaceId,
  SYNC_SCHEMA_VERSION,
  type SyncAdapter,
  type SyncCredentials,
  type SyncPullResult,
  type SyncPushResult,
  type SyncSnapshot,
} from './types';

/**
 * 既定のローカル専用アダプター。
 * リモート通信は行わずローカル完結で動作しますが、SyncEngine と同じインターフェースを満たすため、
 * 将来 GitHub Gist やカスタム REST API アダプターへ差し替える際も呼び出し側の変更が不要です。
 */
export class LocalOnlySyncAdapter implements SyncAdapter {
  readonly id = 'local';
  readonly label = 'ローカル専用（同期基盤準備済み）';

  async isConfigured(_credentials: SyncCredentials): Promise<boolean> {
    return true;
  }

  async pull(_credentials: SyncCredentials): Promise<SyncPullResult> {
    return { snapshot: null };
  }

  async push(
    _credentials: SyncCredentials,
    _snapshot: SyncSnapshot
  ): Promise<SyncPushResult> {
    return {};
  }
}

/** SyncEngine による1回の同期サイクル結果 */
export interface SyncRunResult {
  ok: boolean;
  adapterId: string;
  spaceId?: string;
  mergedSnapshot: SyncSnapshot;
  revision?: string;
  addedFromRemote: number;
  updatedFromRemote: number;
  deletedByTombstone: number;
  error?: string;
}

/**
 * クロスブラウザ・複数PC同期のオーケストレーションを担当するエンジン。
 * 任意の SyncAdapter に対して「pull（取得） → mergeSnapshots（競合解決マージ） → push（反映）」の
 * 統一フローを実行します。
 */
export class SyncEngine {
  constructor(private readonly adapter: SyncAdapter) {}

  async sync(
    localSnapshot: SyncSnapshot,
    credentials: SyncCredentials,
    expectedRevision?: string
  ): Promise<SyncRunResult> {
    // 同期キーから匿名空間ID（spaceId）を導出してスナップショットに付与
    const spaceId = await deriveSpaceId(credentials.syncKey);
    const enrichedLocal: SyncSnapshot = {
      ...localSnapshot,
      schemaVersion: SYNC_SCHEMA_VERSION,
      spaceId,
    };

    // アダプターの設定要件（同期キー・トークン等）を検証
    const configured = await this.adapter.isConfigured(credentials);
    if (!configured) {
      return {
        ok: false,
        adapterId: this.adapter.id,
        spaceId,
        mergedSnapshot: enrichedLocal,
        addedFromRemote: 0,
        updatedFromRemote: 0,
        deletedByTombstone: 0,
        error: '同期設定（同期キーまたはトークン）が未設定です。',
      };
    }

    // 1. リモートから最新スナップショットを取得
    const pulled = await this.adapter.pull(credentials);

    let mergedSnapshot = enrichedLocal;
    let addedFromRemote = 0;
    let updatedFromRemote = 0;
    let deletedByTombstone = 0;

    // 2. リモートデータが存在する場合はローカルと決定論的にマージ
    if (pulled.snapshot) {
      const merged = mergeSnapshots(enrichedLocal, pulled.snapshot);
      mergedSnapshot = merged.snapshot;
      addedFromRemote = merged.addedFromRemote;
      updatedFromRemote = merged.updatedFromRemote;
      deletedByTombstone = merged.deletedByTombstone;
    }

    // 3. マージ後の最新スナップショットをリモートへ書き戻す
    const pushed = await this.adapter.push(
      credentials,
      mergedSnapshot,
      pulled.revision ?? expectedRevision
    );

    return {
      ok: true,
      adapterId: this.adapter.id,
      spaceId,
      mergedSnapshot,
      revision: pushed.revision ?? pulled.revision,
      addedFromRemote,
      updatedFromRemote,
      deletedByTombstone,
    };
  }
}
