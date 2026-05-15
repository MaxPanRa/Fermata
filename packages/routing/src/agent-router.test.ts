/**
 * Unit tests for AgentRouter routing policy.
 * Run after build: node --test dist/agent-router.test.js
 *
 * Covers:
 *   - Root prompts prefer leaders (preferLeaders:true)
 *   - Root prompts do NOT fall back to workers while available leaders exist
 *   - After all available leaders exhausted, workers become eligible
 *   - Unavailable-but-enabled leader does NOT block worker fallback (the fixed bug)
 *   - disallowWorkers:true blocks workers always
 *   - No worker-to-worker fallback (disallowWorkers set after first worker failure)
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { AgentRouter } from './agent-router.js';
import { AgentRegistry } from '@fermata/agents';
import type { IAgent } from '@fermata/agents';
import type {
  AgentMetadata,
  AgentExecutionOptions,
  AgentTaskResult,
  AgentStreamChunk,
  Task,
} from '@fermata/shared';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeAgent(id: string, overrides: Partial<AgentMetadata> = {}, available = true): IAgent {
  const meta: AgentMetadata = {
    id,
    name: id,
    provider: 'test',
    tier: 'premium',
    capabilities: ['reasoning', 'architecture'],
    tokenCostPer1k: 0,
    complexityRange: [10, 100],
    contextWindow: 100_000,
    supportsStreaming: false,
    description: `mock agent ${id}`,
    ...overrides,
  };
  return {
    metadata: meta,
    isAvailable: () => available,
    executeTask(task: Task, _ctx: string, _opts?: AgentExecutionOptions): Promise<AgentTaskResult> {
      return Promise.resolve({
        agentId: id,
        taskId: task.id,
        output: 'mock',
        tokensUsed: 0,
        durationMs: 0,
        success: true,
      });
    },
    async *executeTaskStream(): AsyncGenerator<AgentStreamChunk> {
      /* no-op */
    },
    summarize: (content: string, max: number) => Promise.resolve(content.slice(0, max * 4)),
    estimateComplexity: () => Promise.resolve(50),
    estimateTokens: (content: string) => Math.ceil(content.length / 4),
  };
}

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'task-1',
    graphId: 'graph-1',
    title: 'test',
    description: 'hola!',
    category: 'analysis',
    priority: 'normal',
    status: 'pending',
    dependencies: [],
    estimatedComplexity: 50,
    requiredCapabilities: [],
    createdAt: Date.now(),
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Test suite
// ---------------------------------------------------------------------------

void describe('AgentRouter - root prompt prefers leaders', () => {
  void test('routes root prompt to leader when leader is available', () => {
    const reg = new AgentRegistry();
    reg.register(makeAgent('leader-a'));
    reg.register(makeAgent('worker-a', { complexityRange: [10, 60] }));
    reg.setRole('leader-a', 'leader');
    reg.setRole('worker-a', 'worker');

    const router = new AgentRouter(reg);
    const decision = router.route(makeTask(), new Set(), { preferLeaders: true });
    assert.equal(decision.agent.metadata.id, 'leader-a');
  });

  void test('routes simple delegated work to worker when preferWorkers is set', () => {
    const reg = new AgentRegistry();
    reg.register(makeAgent('leader-a'));
    reg.register(makeAgent('worker-a', { complexityRange: [10, 60] }));
    reg.setRole('leader-a', 'leader');
    reg.setRole('worker-a', 'worker');

    const router = new AgentRouter(reg);
    const decision = router.route(makeTask({ estimatedComplexity: 30 }), new Set(), {
      preferWorkers: true,
    });
    assert.equal(decision.agent.metadata.id, 'worker-a');
  });

  void test('prefers worker category matches before untyped workers', () => {
    const reg = new AgentRegistry();
    reg.register(makeAgent('minimax-worker', { complexityRange: [25, 70] }));
    reg.register(
      makeAgent('kimi-worker', {
        complexityRange: [65, 95],
        capabilities: ['reasoning', 'architecture', 'documentation', 'summarization'],
      }),
    );
    reg.setRole('minimax-worker', 'worker');
    reg.setRole('kimi-worker', 'worker');
    reg.setCategories('kimi-worker', ['documentation', 'analysis', 'planning']);

    const router = new AgentRouter(reg);
    const decision = router.route(
      makeTask({
        category: 'documentation',
        estimatedComplexity: 55,
        requiredCapabilities: ['documentation'],
      }),
      new Set(),
      { preferWorkers: true },
    );
    assert.equal(decision.agent.metadata.id, 'kimi-worker');
  });

  void test('routes to worker only after ALL available leaders are excluded', () => {
    const reg = new AgentRegistry();
    reg.register(makeAgent('leader-a'));
    reg.register(makeAgent('worker-a', { complexityRange: [10, 60] }));
    reg.setRole('leader-a', 'leader');
    reg.setRole('worker-a', 'worker');

    const router = new AgentRouter(reg);
    const excluded = new Set(['leader-a']);
    const decision = router.route(makeTask(), excluded, { preferLeaders: true });
    assert.equal(decision.agent.metadata.id, 'worker-a');
  });

  void test('stays on leaders when one leader failed but another is available', () => {
    const reg = new AgentRegistry();
    reg.register(makeAgent('leader-a'));
    reg.register(makeAgent('leader-b'));
    reg.register(makeAgent('worker-a', { complexityRange: [10, 60] }));
    reg.setRole('leader-a', 'leader');
    reg.setRole('leader-b', 'leader');
    reg.setRole('worker-a', 'worker');

    const router = new AgentRouter(reg);
    const decision = router.route(makeTask(), new Set(['leader-a']), { preferLeaders: true });
    assert.equal(decision.agent.metadata.id, 'leader-b');
  });

  void test('[regression] unavailable-but-enabled leader does NOT block worker fallback', () => {
    // This was the bug: _shouldRestrictToLeaders checked `enabled` not `available`.
    // An enabled leader that's not reachable (binary not on PATH) would block workers
    // even after all reachable leaders were exhausted.
    const reg = new AgentRegistry();
    const unavailableLeader = makeAgent(
      'leader-a',
      { complexityRange: [10, 100] },
      false /* not available */,
    );
    const worker = makeAgent('worker-a', { complexityRange: [10, 60] });
    reg.register(unavailableLeader);
    reg.register(worker);
    reg.setRole('leader-a', 'leader');
    reg.setRole('worker-a', 'worker');

    const router = new AgentRouter(reg);
    // preferLeaders:true but the only leader is unavailable, so the worker must be used.
    const decision = router.route(makeTask(), new Set(), { preferLeaders: true });
    assert.equal(
      decision.agent.metadata.id,
      'worker-a',
      'unavailable leader should not block worker routing',
    );
  });

  void test('disallowWorkers:true throws when no leaders remain', () => {
    const reg = new AgentRegistry();
    reg.register(makeAgent('leader-a'));
    reg.register(makeAgent('worker-a', { complexityRange: [10, 60] }));
    reg.setRole('leader-a', 'leader');
    reg.setRole('worker-a', 'worker');

    const router = new AgentRouter(reg);
    assert.throws(
      () => router.route(makeTask(), new Set(['leader-a']), { disallowWorkers: true }),
      (err: unknown) => err instanceof Error && /no agent available/i.test(err.message),
    );
  });

  void test('no worker-to-worker fallback: disallowWorkers after first worker attempt', () => {
    const reg = new AgentRegistry();
    reg.register(makeAgent('worker-a', { complexityRange: [10, 60] }));
    reg.register(makeAgent('worker-b', { complexityRange: [10, 55] }));
    reg.setRole('worker-a', 'worker');
    reg.setRole('worker-b', 'worker');

    const router = new AgentRouter(reg);
    const first = router.route(makeTask(), new Set(), { preferLeaders: false });
    const excluded = new Set([first.agent.metadata.id]);
    // After first worker fails, orchestrator sets disallowWorkers:true
    assert.throws(
      () => router.route(makeTask(), excluded, { disallowWorkers: true }),
      (err: unknown) => err instanceof Error && /no agent available/i.test(err.message),
    );
  });
});
