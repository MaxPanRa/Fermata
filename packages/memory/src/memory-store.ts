import type {
  MemoryEntry,
  MemoryCategory,
  MemoryLayer,
  MemoryQuery,
  MemoryStats,
} from '@fermata/shared';
import { generateId, estimateTokens } from '@fermata/shared';
import { Logger } from '@fermata/logging';

const HOT_TOKEN_LIMIT = 10_000;

const log = Logger.create('memory-store');

export class MemoryStore {
  private readonly _entries = new Map<string, MemoryEntry>();

  set(
    key: string,
    content: string,
    category: MemoryCategory,
    layer: MemoryLayer = 'hot',
    tags?: string[],
  ): MemoryEntry {
    const existing = this._findByKey(key);
    const now = Date.now();

    if (existing) {
      existing.content = content;
      existing.tokenCount = estimateTokens(content);
      existing.layer = layer;
      if (tags !== undefined) existing.tags = tags;
      existing.updatedAt = now;
      log.debug('memory entry updated', { key, layer, tokens: existing.tokenCount });
      return existing;
    }

    const entry: MemoryEntry = {
      id: generateId('mem'),
      key,
      category,
      layer,
      content,
      tokenCount: estimateTokens(content),
      ...(tags !== undefined && { tags }),
      createdAt: now,
      updatedAt: now,
      accessCount: 0,
    };

    this._entries.set(entry.id, entry);
    this._enforceLayerLimits(layer);

    log.debug('memory entry created', { key, layer, tokens: entry.tokenCount });
    return entry;
  }

  get(key: string): MemoryEntry | null {
    const entry = this._findByKey(key);
    if (entry) {
      entry.accessCount++;
      entry.lastAccessedAt = Date.now();
    }
    return entry ?? null;
  }

  query(query: MemoryQuery = {}): MemoryEntry[] {
    let entries = [...this._entries.values()];

    if (query.categories?.length) {
      entries = entries.filter((e) => query.categories!.includes(e.category));
    }
    if (query.layers?.length) {
      entries = entries.filter((e) => query.layers!.includes(e.layer));
    }
    if (query.tags?.length) {
      entries = entries.filter((e) => query.tags!.some((t) => e.tags?.includes(t)));
    }

    const sortBy = query.sortBy ?? 'recency';
    entries.sort((a, b) => {
      if (sortBy === 'recency') return b.updatedAt - a.updatedAt;
      if (sortBy === 'access-count') return b.accessCount - a.accessCount;
      return 0;
    });

    if (query.maxTokens) {
      const result: MemoryEntry[] = [];
      let total = 0;
      for (const entry of entries) {
        if (total + entry.tokenCount > query.maxTokens) break;
        result.push(entry);
        total += entry.tokenCount;
      }
      return result;
    }

    return query.limit ? entries.slice(0, query.limit) : entries;
  }

  delete(key: string): boolean {
    const entry = this._findByKey(key);
    if (!entry) return false;
    this._entries.delete(entry.id);
    return true;
  }

  getStats(): MemoryStats {
    const stats: MemoryStats = {
      totalEntries: 0,
      totalTokens: 0,
      byLayer: {
        hot: { entries: 0, tokens: 0 },
        warm: { entries: 0, tokens: 0 },
        cold: { entries: 0, tokens: 0 },
      },
      byCategory: {},
    };

    for (const entry of this._entries.values()) {
      stats.totalEntries++;
      stats.totalTokens += entry.tokenCount;
      stats.byLayer[entry.layer].entries++;
      stats.byLayer[entry.layer].tokens += entry.tokenCount;
      stats.byCategory[entry.category] = (stats.byCategory[entry.category] ?? 0) + 1;
    }

    return stats;
  }

  /** Move entries from hot to warm when hot layer exceeds its token limit. */
  private _enforceLayerLimits(layer: MemoryLayer): void {
    if (layer !== 'hot') return;

    const hotEntries = [...this._entries.values()]
      .filter((e) => e.layer === 'hot' && !e.pinned)
      .sort((a, b) => a.updatedAt - b.updatedAt); // oldest first

    let hotTokens = hotEntries.reduce((sum, e) => sum + e.tokenCount, 0);

    while (hotTokens > HOT_TOKEN_LIMIT && hotEntries.length > 0) {
      const oldest = hotEntries.shift()!;
      oldest.layer = 'warm';
      hotTokens -= oldest.tokenCount;
      log.debug('entry demoted to warm', { key: oldest.key, tokens: oldest.tokenCount });
    }
  }

  private _findByKey(key: string): MemoryEntry | undefined {
    for (const entry of this._entries.values()) {
      if (entry.key === key) return entry;
    }
    return undefined;
  }
}
