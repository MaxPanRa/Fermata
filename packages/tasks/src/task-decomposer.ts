import type {
  Task,
  TaskCategory,
  TaskDecompositionRequest,
  TaskGraphSerialized,
} from '@fermata/shared';
import { generateTaskId, estimateTokens } from '@fermata/shared';
import { Logger } from '@fermata/logging';

const log = Logger.create('task-decomposer');

/**
 * Decomposes a high-level user request into a task graph.
 *
 * MVP: rule-based decomposition using keyword detection and templates.
 * TODO: Replace with LLM-based decomposition for complex requests.
 */
export class TaskDecomposer {
  decompose(request: TaskDecompositionRequest): TaskGraphSerialized {
    log.info('decomposing request', { length: request.userRequest.length });

    const templates = detectTemplates(request.userRequest);
    const tasks: Record<string, Task> = {};
    const graphId = `graph_${Date.now()}`;
    const now = Date.now();

    let rootTaskId: string | undefined;

    for (const template of templates) {
      const taskId = generateTaskId();
      if (!rootTaskId) rootTaskId = taskId;

      tasks[taskId] = {
        id: taskId,
        graphId,
        title: template.title,
        description: template.description,
        category: template.category,
        priority: template.priority ?? 'normal',
        status: 'pending',
        dependencies:
          template.dependsOnIndex !== undefined
            ? [Object.keys(tasks)[template.dependsOnIndex] ?? ''].filter(Boolean)
            : [],
        estimatedComplexity: template.complexity,
        ...(template.capabilities !== undefined && { requiredCapabilities: template.capabilities }),
        createdAt: now,
      };
    }

    if (!rootTaskId || Object.keys(tasks).length === 0) {
      // Fallback: single task for the whole request
      rootTaskId = generateTaskId();
      tasks[rootTaskId] = {
        id: rootTaskId,
        graphId,
        title: request.userRequest.slice(0, 80),
        description: request.userRequest,
        category: 'implementation',
        priority: 'normal',
        status: 'pending',
        dependencies: [],
        estimatedComplexity: 5,
        createdAt: now,
      };
    }

    const totalTokens = Object.values(tasks).reduce(
      (sum, t) => sum + estimateTokens(t.description),
      0,
    );

    log.info('decomposition complete', { taskCount: Object.keys(tasks).length, totalTokens });

    return { id: graphId, rootTaskId, tasks, createdAt: now };
  }
}

interface TaskTemplate {
  title: string;
  description: string;
  category: TaskCategory;
  complexity: number;
  capabilities: Task['requiredCapabilities'];
  priority?: Task['priority'];
  dependsOnIndex?: number;
}

function detectTemplates(request: string): TaskTemplate[] {
  const lower = request.toLowerCase();

  // Angular component pattern
  if (lower.includes('angular') && (lower.includes('table') || lower.includes('component'))) {
    return [
      {
        title: 'Design component architecture',
        description: `Plan the Angular component structure for: ${request}`,
        category: 'architecture',
        complexity: 7,
        capabilities: ['architecture', 'planning', 'design'],
        priority: 'high',
      },
      {
        title: 'Generate TypeScript interfaces and types',
        description: 'Create all TypeScript interfaces, types, and enums for the component',
        category: 'boilerplate',
        complexity: 2,
        capabilities: ['boilerplate', 'parsing'],
        dependsOnIndex: 0,
      },
      {
        title: 'Generate component boilerplate',
        description: 'Scaffold the Angular component files (.ts, .html, .scss, .spec.ts)',
        category: 'boilerplate',
        complexity: 3,
        capabilities: ['boilerplate', 'transformation'],
        dependsOnIndex: 0,
      },
      {
        title: 'Implement component logic',
        description: 'Implement sorting, filtering, pagination, and data binding logic',
        category: 'implementation',
        complexity: 6,
        capabilities: ['refactoring', 'optimization'],
        dependsOnIndex: 2,
      },
      {
        title: 'Write unit tests',
        description: 'Generate Angular component unit tests with TestBed',
        category: 'testing',
        complexity: 4,
        capabilities: ['testing', 'boilerplate'],
        dependsOnIndex: 3,
      },
    ];
  }

  // React component pattern
  if (lower.includes('react') && lower.includes('component')) {
    return [
      {
        title: 'Plan component structure',
        description: `Design React component tree for: ${request}`,
        category: 'architecture',
        complexity: 6,
        capabilities: ['architecture', 'planning'],
        priority: 'high',
      },
      {
        title: 'Generate component scaffold',
        description: 'Create component files with TypeScript props and basic structure',
        category: 'boilerplate',
        complexity: 2,
        capabilities: ['boilerplate'],
        dependsOnIndex: 0,
      },
      {
        title: 'Implement component behavior',
        description: 'Add state management, effects, and event handlers',
        category: 'implementation',
        complexity: 5,
        capabilities: ['refactoring', 'optimization'],
        dependsOnIndex: 1,
      },
    ];
  }

  // API / endpoint pattern
  if (lower.includes('api') || lower.includes('endpoint') || lower.includes('route')) {
    return [
      {
        title: 'Design API contract',
        description: `Define request/response schemas for: ${request}`,
        category: 'architecture',
        complexity: 6,
        capabilities: ['architecture', 'design'],
        priority: 'high',
      },
      {
        title: 'Generate route boilerplate',
        description: 'Scaffold route handlers, middleware setup, and validation',
        category: 'boilerplate',
        complexity: 2,
        capabilities: ['boilerplate', 'transformation'],
        dependsOnIndex: 0,
      },
      {
        title: 'Implement business logic',
        description: 'Implement the core logic, error handling, and data access',
        category: 'implementation',
        complexity: 6,
        capabilities: ['refactoring', 'optimization'],
        dependsOnIndex: 1,
      },
      {
        title: 'Generate API tests',
        description: 'Write integration tests for the new endpoints',
        category: 'testing',
        complexity: 4,
        capabilities: ['testing', 'boilerplate'],
        dependsOnIndex: 2,
      },
    ];
  }

  // Generic fallback — return empty to trigger single-task path
  return [];
}
