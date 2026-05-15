import { z } from 'zod';

export const agentTierSchema = z.enum(['premium', 'standard', 'local']);

export const agentCapabilitySchema = z.enum([
  'architecture',
  'reasoning',
  'design',
  'ux',
  'planning',
  'validation',
  'code-review',
  'boilerplate',
  'indexing',
  'summarization',
  'transformation',
  'search',
  'parsing',
  'refactoring',
  'optimization',
  'testing',
  'documentation',
]);

export const agentMetadataSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  provider: z.string().min(1),
  tier: agentTierSchema,
  capabilities: z.array(agentCapabilitySchema).min(1),
  tokenCostPer1k: z.number().nonnegative(),
  complexityRange: z.tuple([z.number().min(1).max(100), z.number().min(1).max(100)]),
  contextWindow: z.number().positive(),
  supportsStreaming: z.boolean(),
  description: z.string().optional(),
});

export const agentTaskResultSchema = z.object({
  agentId: z.string(),
  taskId: z.string(),
  output: z.string(),
  tokensUsed: z.number().nonnegative(),
  durationMs: z.number().nonnegative(),
  success: z.boolean(),
  error: z.string().optional(),
  metadata: z.record(z.unknown()).optional(),
});

export type AgentTierSchema = z.infer<typeof agentTierSchema>;
export type AgentCapabilitySchema = z.infer<typeof agentCapabilitySchema>;
export type AgentMetadataSchema = z.infer<typeof agentMetadataSchema>;
export type AgentTaskResultSchema = z.infer<typeof agentTaskResultSchema>;
