import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_SETTINGS,
  STORAGE_KEY,
  deleteAllItems,
  loadStorage,
  saveStorage,
} from '../storage';
import { SYNC_SCHEMA_VERSION } from '../sync/types';
import type { StorageSchema, TrackedItem } from '../../types';

function makeItem(id: string, title: string): TrackedItem {
  return {
    id,
    source: 'prime',
    mediaType: 'tv',
    title,
    status: 'watching',
    seasons: [],
    addedAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  };
}

describe('storage.deleteAllItems', () => {
  let backingStore: Record<string, unknown>;

  beforeEach(() => {
    backingStore = {};
    vi.stubGlobal('chrome', {
      storage: {
        local: {
          get: vi.fn(async (key: string) => ({ [key]: backingStore[key] })),
          set: vi.fn(async (entries: Record<string, unknown>) => {
            Object.assign(backingStore, entries);
          }),
        },
      },
    });
  });

  it('removes all registered items, records tombstones, and preserves settings and watch history', async () => {
    const initial: StorageSchema = {
      schemaVersion: SYNC_SCHEMA_VERSION,
      deviceId: 'dev-test-123',
      items: [makeItem('item-1', '番組A'), makeItem('item-2', '番組B')],
      deletedItems: { 'old-item': '2026-11-01T00:00:00.000Z' },
      watchHistory: [
        {
          url: 'https://www.amazon.co.jp/gp/video/detail/B0TEST',
          title: '履歴作品',
          watchedSeconds: 180,
          lastWatchedAt: '2026-12-10T00:00:00.000Z',
        },
      ],
      settings: {
        ...DEFAULT_SETTINGS,
        syncKey: 'PVS-AAAA-BBBB-CCCC',
      },
      syncMeta: { spaceId: 'space-xyz' },
    };

    await saveStorage(initial);

    const deletedCount = await deleteAllItems();
    expect(deletedCount).toBe(2);

    const after = await loadStorage();
    expect(after.items).toEqual([]);
    expect(after.deletedItems['old-item']).toBe('2026-11-01T00:00:00.000Z');
    expect(after.deletedItems['item-1']).toBeTruthy();
    expect(after.deletedItems['item-2']).toBeTruthy();
    expect(after.deviceId).toBe('dev-test-123');
    expect(after.settings.syncKey).toBe('PVS-AAAA-BBBB-CCCC');
    expect(after.syncMeta?.spaceId).toBe('space-xyz');
    expect(after.watchHistory).toHaveLength(1);
    expect(backingStore[STORAGE_KEY]).toBeDefined();
  });

  it('returns 0 without modifying existing tombstones when no items are registered', async () => {
    const initial: StorageSchema = {
      schemaVersion: SYNC_SCHEMA_VERSION,
      deviceId: 'dev-empty',
      items: [],
      deletedItems: { 'item-prev': '2026-11-01T00:00:00.000Z' },
      watchHistory: [],
      settings: DEFAULT_SETTINGS,
    };

    await saveStorage(initial);

    const deletedCount = await deleteAllItems();
    expect(deletedCount).toBe(0);

    const after = await loadStorage();
    expect(after.items).toEqual([]);
    expect(after.deletedItems).toEqual({ 'item-prev': '2026-11-01T00:00:00.000Z' });
  });
});
