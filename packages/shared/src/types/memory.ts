export type MemoryLayer = 'hot' | 'warm' | 'cold';

export type MemoryCategory =
  | 'project'
  | 'architecture'
  | 'decision'
  | 'task-result'
  | 'code-summary'
  | 'user-preference'
  | 'agent-note';

export interface MemoryEntry {
  readonly id: string;
  readonly category: MemoryCategory;
  readonly layer: MemoryLayer;
  key: string;
  content: string;
  /** Estimated token count of content */
  tokenCount: number;
  /** Tags for filtering */
  tags?: string[];
  readonly createdAt: number;
  updatedAt: number;
  /** Number of times this entry was accessed */
  accessCount: number;
  lastAccessedAt?: number;
  /** If true, this entry will not be compressed or evicted */
  pinned?: boolean;
}

export interface MemoryQuery {
  categories?: MemoryCategory[];
  layers?: MemoryLayer[];
  tags?: string[];
  maxTokens?: number;
  limit?: number;
  sortBy?: 'recency' | 'access-count' | 'relevance';
}

export interface MemoryStats {
  totalEntries: number;
  totalTokens: number;
  byLayer: Record<MemoryLayer, { entries: number; tokens: number }>;
  byCategory: Record<string, number>;
}
