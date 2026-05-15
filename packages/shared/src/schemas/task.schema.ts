import { z } from 'zod';
import { agentCapabilitySchema } from './agent.schema.js';

export const taskStatusSchema = z.enum([
  'pending',
  'queued',
  'running',
  'completed',
  'failed',
  'cancelled',
  'blocked',
]);

export const taskPrioritySchema = z.enum(['critical', 'high', 'normal', 'low']);

export const taskCategorySchema = z.enum([
  'architecture',
  'implementation',
  'refactoring',
  'testing',
  'documentation',
  'analysis',
  'boilerplate',
  'review',
  'design',
  'planning',
]);

export const taskSchema = z.object({
  id: z.string().min(1),
  parentId: z.string().optional(),
  graphId: z.string().min(1),
  title: z.string().min(1),
  description: z.string(),
  category: taskCategorySchema,
  priority: taskPrioritySchema,
  status: taskStatusSchema,
  dependencies: z.array(z.string()),
  filePaths: z.array(z.string()).optional(),
  requiredCapabilities: z.array(agentCapabilitySchema).optional(),
  estimatedComplexity: z.number().min(1).max(100),
  estimatedTokens: z.number().nonnegative().optional(),
  assignedAgentId: z.string().optional(),
  context: z.string().optional(),
  result: z.string().optional(),
  error: z.string().optional(),
  createdAt: z.number(),
  startedAt: z.number().optional(),
  completedAt: z.number().optional(),
  metadata: z.record(z.unknown()).optional(),
});

export const taskGraphSerializedSchema = z.object({
  id: z.string().min(1),
  rootTaskId: z.string().min(1),
  tasks: z.record(taskSchema),
  createdAt: z.number(),
  metadata: z.record(z.unknown()).optional(),
});

export type TaskSchema = z.infer<typeof taskSchema>;
export type TaskGraphSerializedSchema = z.infer<typeof taskGraphSerializedSchema>;
