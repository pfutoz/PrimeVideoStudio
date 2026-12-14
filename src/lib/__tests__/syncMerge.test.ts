import { describe, expect, it } from 'vitest';
import { SyncEngine } from '../sync/engine';
import { mergeSnapshots } from '../sync/merge';
import {
  deriveSpaceId,
  generateSyncKey,
  SYNC_SCHEMA_VERSION,
  type SyncAdapter,
  type SyncCredentials,
  type SyncSnapshot,
} from '../sync/types';
import type { TrackedItem } from '../../types';

function makeItem(overrides: Partial<TrackedItem> = {}): TrackedItem {
  return {
    id: 'item-1',
    source: 'prime',
    mediaType: 'tv',
    title: 'テスト作品',
    primeVideoUrl: 'https://www.amazon.co.jp/gp/video/detail/B0TEST0001',
    status: 'watching',
    addedAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-10T00:00:00.000Z',
    seasons: [
      {
        seasonNumber: 1,
        name: 'シーズン 1',
        episodes: [
          {
            id: 'item-1-s1-e1',
            seasonNumber: 1,
            episodeNumber: 1,
            name: '第1話',
            watched: true,
            watchedAt: '2026-12-02T00:00:00.000Z',
            updatedAt: '2026-12-02T00:00:00.000Z',
          },
          {
            id: 'item-1-s1-e2',
            seasonNumber: 1,
            episodeNumber: 2,
            name: '第2話',
            watched: false,
          },
          {
            id: 'item-1-s1-e3',
            seasonNumber: 1,
            episodeNumber: 3,
            name: '第3話',
            watched: false,
          },
        ],
      },
    ],
    ...overrides,
  };
}

describe('sync foundation', () => {
  it('generates formatted sync keys and derives deterministic spaceId across devices', async () => {
    const key = generateSyncKey();
    expect(key).toMatch(/^PVS-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);

    const spaceA = await deriveSpaceId(key);
    const spaceB = await deriveSpaceId(`  ${key.toLowerCase()}  `);
    expect(spaceA).toBeDefined();
    expect(spaceA).toBe(spaceB);
  });

  it('merges watched progress from two different browsers without losing either device', () => {
    const localItem = makeItem({
      updatedAt: '2026-12-12T10:00:00.000Z',
      seasons: [
        {
          seasonNumber: 1,
          name: 'シーズン 1',
          episodes: [
            {
              id: 'item-1-s1-e1',
              seasonNumber: 1,
              episodeNumber: 1,
              name: '第1話',
              watched: true,
              watchedAt: '2026-12-02T00:00:00.000Z',
              updatedAt: '2026-12-02T00:00:00.000Z',
            },
            {
              id: 'item-1-s1-e2',
              seasonNumber: 1,
              episodeNumber: 2,
              name: '第2話',
              watched: true,
              watchedAt: '2026-12-12T10:00:00.000Z',
              updatedAt: '2026-12-12T10:00:00.000Z',
            },
            {
              id: 'item-1-s1-e3',
              seasonNumber: 1,
              episodeNumber: 3,
              name: '第3話',
              watched: false,
            },
          ],
        },
      ],
    });

    const remoteItem = makeItem({
      updatedAt: '2026-12-12T11:00:00.000Z',
      seasons: [
        {
          seasonNumber: 1,
          name: 'シーズン 1',
          episodes: [
            {
              id: 'item-1-s1-e1',
              seasonNumber: 1,
              episodeNumber: 1,
              name: '第1話',
              watched: true,
              watchedAt: '2026-12-02T00:00:00.000Z',
              updatedAt: '2026-12-02T00:00:00.000Z',
            },
            {
              id: 'item-1-s1-e2',
              seasonNumber: 1,
              episodeNumber: 2,
              name: '第2話',
              watched: false,
            },
            {
              id: 'item-1-s1-e3',
              seasonNumber: 1,
              episodeNumber: 3,
              name: '第3話',
              watched: true,
              watchedAt: '2026-12-12T11:00:00.000Z',
              updatedAt: '2026-12-12T11:00:00.000Z',
            },
          ],
        },
      ],
    });

    const local: SyncSnapshot = {
      schemaVersion: SYNC_SCHEMA_VERSION,
      exportedAt: '2026-12-12T10:00:00.000Z',
      deviceId: 'dev-chrome-pc1',
      items: [localItem],
      deletedItems: {},
    };
    const remote: SyncSnapshot = {
      schemaVersion: SYNC_SCHEMA_VERSION,
      exportedAt: '2026-12-12T11:00:00.000Z',
      deviceId: 'dev-edge-pc2',
      items: [remoteItem],
      deletedItems: {},
    };

    const result = mergeSnapshots(local, remote);
    expect(result.snapshot.items).toHaveLength(1);
    const eps = result.snapshot.items[0].seasons[0].episodes;
    expect(eps.map((e) => e.watched)).toEqual([true, true, true]);
    expect(result.snapshot.items[0].status).toBe('completed');
  });

  it('propagates tombstones and allows resurrection if re-added later', () => {
    const itemA = makeItem({ id: 'deleted-item', updatedAt: '2026-12-10T00:00:00.000Z' });
    const itemB = makeItem({ id: 'resurrected-item', updatedAt: '2026-12-13T00:00:00.000Z' });

    const local: SyncSnapshot = {
      schemaVersion: SYNC_SCHEMA_VERSION,
      exportedAt: '2026-12-13T00:00:00.000Z',
      deviceId: 'dev-a',
      items: [itemA, itemB],
      deletedItems: {},
    };
    const remote: SyncSnapshot = {
      schemaVersion: SYNC_SCHEMA_VERSION,
      exportedAt: '2026-12-12T00:00:00.000Z',
      deviceId: 'dev-b',
      items: [],
      deletedItems: {
        'deleted-item': '2026-12-11T00:00:00.000Z',
        'resurrected-item': '2026-12-11T00:00:00.000Z',
      },
    };

    const result = mergeSnapshots(local, remote);
    expect(result.deletedByTombstone).toBe(1);
    expect(result.snapshot.items.map((i) => i.id)).toEqual(['resurrected-item']);
    expect(result.snapshot.deletedItems['deleted-item']).toBe('2026-12-11T00:00:00.000Z');
    expect(result.snapshot.deletedItems['resurrected-item']).toBeUndefined();
  });

  it('runs SyncEngine pull -> merge -> push with a custom SyncAdapter', async () => {
    let storedRemote: SyncSnapshot | null = {
      schemaVersion: SYNC_SCHEMA_VERSION,
      exportedAt: '2026-12-12T00:00:00.000Z',
      deviceId: 'dev-remote',
      items: [makeItem({ id: 'remote-only', title: '別PCで追加した作品' })],
      deletedItems: {},
    };
    let pushedCount = 0;

    const memoryAdapter: SyncAdapter = {
      id: 'memory',
      label: 'In-Memory Test Adapter',
      async isConfigured(creds: SyncCredentials) {
        return Boolean(creds.syncKey.trim());
      },
      async pull() {
        return { snapshot: storedRemote, revision: 'rev-1' };
      },
      async push(_creds, snapshot) {
        storedRemote = snapshot;
        pushedCount += 1;
        return { revision: 'rev-2' };
      },
    };

    const engine = new SyncEngine(memoryAdapter);
    const local: SyncSnapshot = {
      schemaVersion: SYNC_SCHEMA_VERSION,
      exportedAt: '2026-12-13T00:00:00.000Z',
      deviceId: 'dev-local',
      items: [makeItem({ id: 'local-only', title: 'このPCの作品' })],
      deletedItems: {},
    };

    const res = await engine.sync(local, { syncKey: 'PVS-AAAA-BBBB-CCCC' });
    expect(res.ok).toBe(true);
    expect(res.addedFromRemote).toBe(1);
    expect(res.revision).toBe('rev-2');
    expect(pushedCount).toBe(1);
    expect(res.mergedSnapshot.items).toHaveLength(2);
    expect(res.spaceId).toMatch(/^space-/);
  });
});

