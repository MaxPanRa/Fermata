export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogEntry {
  readonly level: LogLevel;
  readonly message: string;
  readonly timestamp: number;
  readonly namespace: string;
  readonly context?: Record<string, unknown>;
  readonly error?: Error;
}

export type LogHandler = (entry: LogEntry) => void;

const LEVEL_ORDER: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
};

const LEVEL_COLORS: Record<LogLevel, string> = {
  debug: '\x1b[36m', // cyan
  info: '\x1b[32m', // green
  warn: '\x1b[33m', // yellow
  error: '\x1b[31m', // red
};

const RESET = '\x1b[0m';
const DIM = '\x1b[2m';

function defaultHandler(entry: LogEntry): void {
  const color = LEVEL_COLORS[entry.level];
  const ts = new Date(entry.timestamp).toISOString();
  const prefix = `${DIM}${ts}${RESET} ${color}[${entry.level.toUpperCase()}]${RESET} ${DIM}(${entry.namespace})${RESET}`;
  const context = entry.context ? ` ${JSON.stringify(entry.context)}` : '';

  process.stderr.write(`${prefix} ${entry.message}${context}\n`);

  if (entry.error) {
    process.stderr.write(`  ${entry.error.stack ?? entry.error.message}\n`);
  }
}

export class Logger {
  private static _minLevel: LogLevel = 'info';
  private static _handlers: LogHandler[] = [defaultHandler];

  private constructor(private readonly _namespace: string) {}

  static create(namespace: string): Logger {
    return new Logger(namespace);
  }

  static setMinLevel(level: LogLevel): void {
    Logger._minLevel = level;
  }

  static addHandler(handler: LogHandler): void {
    Logger._handlers.push(handler);
  }

  static clearHandlers(): void {
    Logger._handlers = [];
  }

  private _log(
    level: LogLevel,
    message: string,
    context?: Record<string, unknown>,
    error?: Error,
  ): void {
    if (LEVEL_ORDER[level] < LEVEL_ORDER[Logger._minLevel]) return;

    const entry: LogEntry = {
      level,
      message,
      timestamp: Date.now(),
      namespace: this._namespace,
      ...(context !== undefined && { context }),
      ...(error !== undefined && { error }),
    };

    for (const handler of Logger._handlers) {
      handler(entry);
    }
  }

  debug(message: string, context?: Record<string, unknown>): void {
    this._log('debug', message, context);
  }

  info(message: string, context?: Record<string, unknown>): void {
    this._log('info', message, context);
  }

  warn(message: string, context?: Record<string, unknown>, error?: Error): void {
    this._log('warn', message, context, error);
  }

  error(message: string, error?: Error, context?: Record<string, unknown>): void {
    this._log('error', message, context, error);
  }

  child(subNamespace: string): Logger {
    return new Logger(`${this._namespace}:${subNamespace}`);
  }
}
