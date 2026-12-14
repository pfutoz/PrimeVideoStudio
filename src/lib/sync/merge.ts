import type { Episode, Season, TrackedItem } from '../../types';
import { recalculateStatus } from '../episodes';
import { SYNC_SCHEMA_VERSION, type SyncSnapshot } from './types';

/** ISO8601 日時文字列の大小比較（辞書順で時系列比較が可能） */
function compareIso(a?: string, b?: string): number {
  const av = a ?? '';
  const bv = b ?? '';
  if (av === bv) return 0;
  return av > bv ? 1 : -1;
}

/** 作品の最終更新タイムスタンプを取得（フォールバック付き） */
function getItemTimestamp(item: TrackedItem): string {
  return item.updatedAt || item.lastSyncedAt || item.addedAt || '';
}

/** エピソードの最終更新タイムスタンプを取得 */
function getEpisodeTimestamp(ep: Episode): string {
  return ep.updatedAt || ep.watchedAt || '';
}

/**
 * 同一エピソード（同じシーズン番号・話数）のローカル状態とリモート状態をマージします。
 * - 両方にタイムスタンプがある場合は新しい更新（LWW）を採用します。
 * - 片方にしかタイムスタンプがない旧データや同時刻の場合は、既読（watched: true）を優先して視聴履歴の消失を防ぎます。
 */
function mergeEpisodes(localEp: Episode, remoteEp: Episode): Episode {
  const localTs = getEpisodeTimestamp(localEp);
  const remoteTs = getEpisodeTimestamp(remoteEp);

  let watched: boolean;
  let watchedAt: string | undefined;
  let updatedAt: string | undefined;

  if (localTs && remoteTs) {
    if (compareIso(remoteTs, localTs) > 0) {
      watched = remoteEp.watched;
      watchedAt = remoteEp.watchedAt;
      updatedAt = remoteTs;
    } else if (compareIso(localTs, remoteTs) > 0) {
      watched = localEp.watched;
      watchedAt = localEp.watchedAt;
      updatedAt = localTs;
    } else {
      // 同時刻の競合時は既読を優先
      watched = localEp.watched || remoteEp.watched;
      watchedAt = localEp.watchedAt || remoteEp.watchedAt;
      updatedAt = localTs;
    }
  } else if (localTs) {
    watched = localEp.watched || remoteEp.watched;
    watchedAt = localEp.watchedAt || remoteEp.watchedAt;
    updatedAt = localTs;
  } else if (remoteTs) {
    watched = localEp.watched || remoteEp.watched;
    watchedAt = remoteEp.watchedAt || localEp.watchedAt;
    updatedAt = remoteTs;
  } else {
    watched = localEp.watched || remoteEp.watched;
    watchedAt = localEp.watchedAt || remoteEp.watchedAt;
    updatedAt = undefined;
  }

  return {
    id: localEp.id || remoteEp.id,
    seasonNumber: localEp.seasonNumber,
    episodeNumber: localEp.episodeNumber,
    // 仮タイトル（「第X話」）よりも具体的なサブタイトルを優先して保持
    name:
      remoteEp.name && remoteEp.name !== `第${remoteEp.episodeNumber}話`
        ? remoteEp.name
        : localEp.name || remoteEp.name,
    airDate: remoteEp.airDate || localEp.airDate,
    watched,
    watchedAt: watched ? watchedAt : undefined,
    updatedAt,
  };
}

/**
 * 2端末間のシーズン・エピソード構造を和集合でマージします。
 * 例: PC1で第2話を既読にし、PC2で第3話を既読にした場合、両方の既読が保持されます。
 */
function mergeSeasons(localSeasons: Season[], remoteSeasons: Season[]): Season[] {
  const seasonMap = new Map<number, { name: string; episodes: Map<number, Episode> }>();

  for (const s of localSeasons) {
    const epMap = new Map<number, Episode>();
    for (const ep of s.episodes) {
      epMap.set(ep.episodeNumber, ep);
    }
    seasonMap.set(s.seasonNumber, { name: s.name, episodes: epMap });
  }

  for (const s of remoteSeasons) {
    const existing = seasonMap.get(s.seasonNumber);
    if (!existing) {
      const epMap = new Map<number, Episode>();
      for (const ep of s.episodes) {
        epMap.set(ep.episodeNumber, ep);
      }
      seasonMap.set(s.seasonNumber, { name: s.name, episodes: epMap });
      continue;
    }
    if (s.name && (!existing.name || existing.name === `シーズン ${s.seasonNumber}`)) {
      existing.name = s.name;
    }
    for (const remoteEp of s.episodes) {
      const localEp = existing.episodes.get(remoteEp.episodeNumber);
      if (!localEp) {
        existing.episodes.set(remoteEp.episodeNumber, remoteEp);
      } else {
        existing.episodes.set(remoteEp.episodeNumber, mergeEpisodes(localEp, remoteEp));
      }
    }
  }

  return Array.from(seasonMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([seasonNumber, data]) => ({
      seasonNumber,
      name: data.name,
      episodes: Array.from(data.episodes.values()).sort(
        (a, b) => a.episodeNumber - b.episodeNumber
      ),
    }));
}

/**
 * 同一作品（同じ item.id）のメタデータとシーズン進捗を統合します。
 * 更新日時が新しい側を基本としつつ、primeVideoUrl や外部IDが片方にしかない場合は欠落しないよう補完します。
 */
function mergeItems(localItem: TrackedItem, remoteItem: TrackedItem): TrackedItem {
  const localTs = getItemTimestamp(localItem);
  const remoteTs = getItemTimestamp(remoteItem);
  const primary = compareIso(remoteTs, localTs) > 0 ? remoteItem : localItem;
  const secondary = primary === remoteItem ? localItem : remoteItem;

  const seasons = mergeSeasons(localItem.seasons, remoteItem.seasons);
  const movieWatched =
    primary.mediaType === 'movie'
      ? primary.movieWatched ?? secondary.movieWatched
      : primary.movieWatched;

  const merged: TrackedItem = {
    ...secondary,
    ...primary,
    primeVideoUrl: primary.primeVideoUrl || secondary.primeVideoUrl,
    posterUrl: primary.posterUrl || secondary.posterUrl,
    anilistId: primary.anilistId ?? secondary.anilistId,
    tvmazeId: primary.tvmazeId ?? secondary.tvmazeId,
    tmdbId: primary.tmdbId ?? secondary.tmdbId,
    manualNote: primary.manualNote || secondary.manualNote,
    seasons,
    movieWatched,
    // 登録日時はより古い方（最初に登録された日時）を維持
    addedAt:
      compareIso(localItem.addedAt, remoteItem.addedAt) <= 0
        ? localItem.addedAt
        : remoteItem.addedAt,
    updatedAt: compareIso(remoteTs, localTs) >= 0 ? remoteTs || undefined : localTs || undefined,
  };

  return recalculateStatus(merged);
}

/** スナップショットマージの実行結果サマリー */
export interface MergeSnapshotsResult {
  snapshot: SyncSnapshot;
  /** リモート側から新たに追加された作品数 */
  addedFromRemote: number;
  /** リモート側の情報で更新された作品数 */
  updatedFromRemote: number;
  /** 削除トゥームストーンにより削除された作品数 */
  deletedByTombstone: number;
}

/**
 * ローカルとリモートのスナップショットを決定論的にマージします（複数ブラウザ・PC対応の中核ロジック）。
 * - 削除トゥームストーン（deletedItems）の日時が作品の最終更新日時以上なら削除を優先します。
 * - 削除後に別端末でより新しい日時に再登録された場合は、古いトゥームストーンを消去して作品を復活させます。
 * - エピソード単位の既読状態を統合し、別端末で視聴した記録が上書きで消えないようにします。
 */
export function mergeSnapshots(
  local: SyncSnapshot,
  remote: SyncSnapshot
): MergeSnapshotsResult {
  // 1. 両端末の削除トゥームストーンを統合（より新しい削除日時を保持）
  const deletedItems: Record<string, string> = { ...local.deletedItems };
  for (const [id, deletedAt] of Object.entries(remote.deletedItems ?? {})) {
    if (!deletedItems[id] || compareIso(deletedAt, deletedItems[id]) > 0) {
      deletedItems[id] = deletedAt;
    }
  }

  const localMap = new Map(local.items.map((i) => [i.id, i]));
  const remoteMap = new Map(remote.items.map((i) => [i.id, i]));
  const allIds = new Set<string>([...localMap.keys(), ...remoteMap.keys()]);

  const mergedItems: TrackedItem[] = [];
  let addedFromRemote = 0;
  let updatedFromRemote = 0;
  let deletedByTombstone = 0;

  // 2. 全作品IDごとに生存判定・マージを実行
  for (const id of allIds) {
    const l = localMap.get(id);
    const r = remoteMap.get(id);
    const tombstoneAt = deletedItems[id];

    const latestItemTs =
      l && r
        ? compareIso(getItemTimestamp(r), getItemTimestamp(l)) > 0
          ? getItemTimestamp(r)
          : getItemTimestamp(l)
        : getItemTimestamp((l ?? r)!);

    // トゥームストーンの方が新しい（または同時刻）場合は削除されたとみなす
    if (tombstoneAt && compareIso(tombstoneAt, latestItemTs) >= 0) {
      if (l) deletedByTombstone += 1;
      continue;
    }

    // 作品の方が新しいため、古いトゥームストーンは破棄して生存させる
    if (tombstoneAt) {
      delete deletedItems[id];
    }

    if (l && r) {
      const merged = mergeItems(l, r);
      mergedItems.push(merged);
      if (JSON.stringify(merged) !== JSON.stringify(l)) {
        updatedFromRemote += 1;
      }
    } else if (l) {
      mergedItems.push(l);
    } else if (r) {
      mergedItems.push(r);
      addedFromRemote += 1;
    }
  }

  // 登録日時の新しい順に整列
  mergedItems.sort((a, b) => compareIso(b.addedAt, a.addedAt));

  return {
    snapshot: {
      schemaVersion: Math.max(SYNC_SCHEMA_VERSION, local.schemaVersion, remote.schemaVersion),
      exportedAt: new Date().toISOString(),
      deviceId: local.deviceId,
      spaceId: local.spaceId || remote.spaceId,
      items: mergedItems,
      deletedItems,
      settings: local.settings,
    },
    addedFromRemote,
    updatedFromRemote,
    deletedByTombstone,
  };
}
