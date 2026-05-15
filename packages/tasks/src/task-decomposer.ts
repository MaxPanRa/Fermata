import type {
  Task,
  TaskCategory,
  TaskDecompositionRequest,
  TaskGraphSerialized,
} from '@fermata/shared';
import { estimateTokens, generateTaskId } from '@fermata/shared';
import { Logger } from '@fermata/logging';
import type { PromptIntentAnalysis, PromptSubtaskPlan } from './prompt-intent-analyzer.js';

const log = Logger.create('task-decomposer');

export interface TaskDecomposerOptions {
  readonly analysis?: PromptIntentAnalysis;
  readonly analysisSource?: 'heuristic' | 'meta-prompt';
  readonly coordinator?: {
    readonly id: string;
    readonly name: string;
  };
}

export class TaskDecomposer {
  decompose(
    request: TaskDecompositionRequest,
    options: TaskDecomposerOptions = {},
  ): TaskGraphSerialized {
    log.info('decomposing request', { length: request.userRequest.length });

    const templates = options.analysis?.subtasks?.length
      ? options.analysis.subtasks
      : detectTemplates(request.userRequest);
    const tasks: Record<string, Task> = {};
    const graphId = `graph_${Date.now()}`;
    const now = Date.now();

    let rootTaskId: string | undefined;

    for (const template of templates) {
      const taskId = generateTaskId();
      if (!rootTaskId) rootTaskId = taskId;

      const dependencyId =
        template.dependsOnIndex !== undefined
          ? Object.keys(tasks)[template.dependsOnIndex]
          : undefined;
      const capabilities = getTemplateCapabilities(template);

      tasks[taskId] = {
        id: taskId,
        graphId,
        title: template.title,
        description: template.description,
        category: template.category,
        priority: template.priority ?? 'normal',
        status: 'pending',
        dependencies: dependencyId ? [dependencyId] : [],
        ...(dependencyId !== undefined && { parentId: dependencyId }),
        estimatedComplexity: template.complexity,
        ...(request.projectContext !== undefined && { context: request.projectContext }),
        ...(capabilities !== undefined && { requiredCapabilities: capabilities }),
        metadata: {
          analysisSource: options.analysisSource ?? 'heuristic',
          ...(options.coordinator !== undefined && {
            coordinatorAgentId: options.coordinator.id,
            coordinatorAgentName: options.coordinator.name,
          }),
          ...(options.analysis !== undefined && {
            promptIntent: compactPromptAnalysis(options.analysis),
          }),
        },
        createdAt: now,
      };
    }

    if (!rootTaskId || Object.keys(tasks).length === 0) {
      rootTaskId = generateTaskId();
      const capabilities =
        options.analysis?.requiredCapabilities ?? inferRequiredCapabilities(request.userRequest);
      const category = options.analysis?.category ?? inferTaskCategory(request.userRequest);
      const estimatedComplexity =
        options.analysis?.complexity ?? estimateGenericComplexity(request.userRequest);
      tasks[rootTaskId] = {
        id: rootTaskId,
        graphId,
        title: options.analysis?.title ?? request.userRequest.slice(0, 80),
        description: request.userRequest,
        category,
        priority: options.analysis?.priority ?? 'normal',
        status: 'pending',
        dependencies: [],
        estimatedComplexity,
        ...(capabilities !== undefined && { requiredCapabilities: capabilities }),
        ...(request.projectContext !== undefined && { context: request.projectContext }),
        metadata: {
          analysisSource: options.analysisSource ?? 'heuristic',
          ...(options.coordinator !== undefined && {
            coordinatorAgentId: options.coordinator.id,
            coordinatorAgentName: options.coordinator.name,
          }),
          ...(options.analysis !== undefined && {
            promptIntent: compactPromptAnalysis(options.analysis),
          }),
        },
        createdAt: now,
      };
    }

    const totalTokens = Object.values(tasks).reduce(
      (sum, task) =>
        sum + estimateTokens([task.description, task.context].filter(Boolean).join('\n')),
      0,
    );

    log.info('decomposition complete', { taskCount: Object.keys(tasks).length, totalTokens });

    return { id: graphId, rootTaskId, tasks, createdAt: now };
  }
}

function inferTaskCategory(request: string): TaskCategory {
  const lower = request.toLowerCase();
  if (/\b(design|diseno|css|bootstrap|tailwind|ui|ux|layout|style|estilo|visual)\b/i.test(lower))
    return 'design';
  if (/\b(plan|planning|planea|planifica|roadmap|estrategia)\b/i.test(lower)) return 'planning';
  if (/\b(test|tests|prueba|pruebas|spec|coverage)\b/i.test(lower)) return 'testing';
  if (/\b(document|docs|readme|comentario|documenta|documentacion)\b/i.test(lower))
    return 'documentation';
  if (/\b(review|revisa|audita|code review)\b/i.test(lower)) return 'review';
  if (/\b(refactor|refactoriza|limpia)\b/i.test(lower)) return 'refactoring';
  if (/\b(arquitectura|arquitecto|architecture|estructura)\b/i.test(lower)) return 'architecture';
  if (/\b(analiza|analyze|analysis|investiga)\b/i.test(lower)) return 'analysis';
  if (/\b(boilerplate|scaffold|plantilla)\b/i.test(lower)) return 'boilerplate';
  return 'implementation';
}

function inferRequiredCapabilities(request: string): Task['requiredCapabilities'] | undefined {
  switch (inferTaskCategory(request)) {
    case 'design':
      return ['design', 'ux'];
    case 'planning':
      return ['planning', 'reasoning'];
    case 'architecture':
      return ['architecture', 'planning'];
    case 'testing':
      return ['testing'];
    case 'documentation':
      return ['documentation'];
    case 'review':
      return ['code-review'];
    case 'refactoring':
      return ['refactoring'];
    default:
      return undefined;
  }
}

function estimateGenericComplexity(request: string): number {
  const text = request.trim();
  const lower = text.toLowerCase();
  const category = inferTaskCategory(text);

  if (text.length <= 20 && !/[?]/.test(text)) return 10;
  if (category === 'design') return text.length <= 120 ? 35 : 45;
  if (category === 'planning') return text.length <= 120 ? 35 : 55;
  if (
    category === 'documentation' &&
    /\b(memory|memoria|project_summary|architecture|coding_rules|current_tasks|known_issues|decisions|systems|features|agents|logs)\b/i.test(
      text,
    )
  )
    return 55;
  if (
    text.length <= 80 &&
    !/(implement|build|crear|agrega|refactor|arquitect|diseno|debug|fix)/i.test(text)
  )
    return 20;
  if (/(hola|hello|hi|buenas)/.test(lower) && text.length < 60) return 10;
  if (/(refactor|arquitect|migrate|security|auth|database|real-time|concurrent)/i.test(text))
    return 70;
  if (/(implement|build|crear|agrega|fix|debug|test|component|api)/i.test(text)) return 40;
  return 30;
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

  if (lower.includes('angular') && (lower.includes('table') || lower.includes('component'))) {
    return [
      {
        title: 'Design component architecture',
        description: `Plan the Angular component structure for: ${request}`,
        category: 'architecture',
        complexity: 70,
        capabilities: ['architecture', 'planning', 'design'],
        priority: 'high',
      },
      {
        title: 'Generate TypeScript interfaces and types',
        description: 'Create all TypeScript interfaces, types, and enums for the component',
        category: 'boilerplate',
        complexity: 20,
        capabilities: ['boilerplate', 'parsing'],
        dependsOnIndex: 0,
      },
      {
        title: 'Generate component boilerplate',
        description: 'Scaffold the Angular component files (.ts, .html, .scss, .spec.ts)',
        category: 'boilerplate',
        complexity: 30,
        capabilities: ['boilerplate', 'transformation'],
        dependsOnIndex: 0,
      },
      {
        title: 'Implement component logic',
        description: 'Implement sorting, filtering, pagination, and data binding logic',
        category: 'implementation',
        complexity: 60,
        capabilities: ['refactoring', 'optimization'],
        dependsOnIndex: 2,
      },
      {
        title: 'Write unit tests',
        description: 'Generate Angular component unit tests with TestBed',
        category: 'testing',
        complexity: 40,
        capabilities: ['testing', 'boilerplate'],
        dependsOnIndex: 3,
      },
    ];
  }

  if (lower.includes('react') && lower.includes('component')) {
    return [
      {
        title: 'Plan component structure',
        description: `Design React component tree for: ${request}`,
        category: 'architecture',
        complexity: 60,
        capabilities: ['architecture', 'planning'],
        priority: 'high',
      },
      {
        title: 'Generate component scaffold',
        description: 'Create component files with TypeScript props and basic structure',
        category: 'boilerplate',
        complexity: 20,
        capabilities: ['boilerplate'],
        dependsOnIndex: 0,
      },
      {
        title: 'Implement component behavior',
        description: 'Add state management, effects, and event handlers',
        category: 'implementation',
        complexity: 50,
        capabilities: ['refactoring', 'optimization'],
        dependsOnIndex: 1,
      },
    ];
  }

  if (/\b(api|endpoint|route|routes|ruta|rutas|endpoints)\b/i.test(lower)) {
    return [
      {
        title: 'Design API contract',
        description: `Define request/response schemas for: ${request}`,
        category: 'architecture',
        complexity: 60,
        capabilities: ['architecture', 'design'],
        priority: 'high',
      },
      {
        title: 'Generate route boilerplate',
        description: 'Scaffold route handlers, middleware setup, and validation',
        category: 'boilerplate',
        complexity: 20,
        capabilities: ['boilerplate', 'transformation'],
        dependsOnIndex: 0,
      },
      {
        title: 'Implement business logic',
        description: 'Implement the core logic, error handling, and data access',
        category: 'implementation',
        complexity: 60,
        capabilities: ['refactoring', 'optimization'],
        dependsOnIndex: 1,
      },
      {
        title: 'Generate API tests',
        description: 'Write integration tests for the new endpoints',
        category: 'testing',
        complexity: 40,
        capabilities: ['testing', 'boilerplate'],
        dependsOnIndex: 2,
      },
    ];
  }

  return [];
}

function getTemplateCapabilities(
  template: TaskTemplate | PromptSubtaskPlan,
): Task['requiredCapabilities'] | undefined {
  return 'capabilities' in template ? template.capabilities : template.requiredCapabilities;
}

function compactPromptAnalysis(analysis: PromptIntentAnalysis): Record<string, unknown> {
  return {
    intent: analysis.intent,
    preferredRole: analysis.preferredRole,
    shouldDelegate: analysis.shouldDelegate,
    allowSelfRoute: analysis.allowSelfRoute,
    needsUserDecision: analysis.needsUserDecision,
    confidence: analysis.confidence,
    ...(analysis.notes !== undefined && { notes: analysis.notes }),
  };
}
