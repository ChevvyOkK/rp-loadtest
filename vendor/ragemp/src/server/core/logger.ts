export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LEVEL_WEIGHT: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

let minWeight = LEVEL_WEIGHT.info;

export function setLogLevel(level: LogLevel): void {
  minWeight = LEVEL_WEIGHT[level];
}

export function isLogLevel(value: string): value is LogLevel {
  // hasOwnProperty, not `in`: "toString" in LEVEL_WEIGHT is true via the prototype.
  return Object.prototype.hasOwnProperty.call(LEVEL_WEIGHT, value);
}

export function createLogger(scope: string) {
  const write = (level: LogLevel, message: string, meta?: unknown): void => {
    if (LEVEL_WEIGHT[level] < minWeight) return;

    const line = `${new Date().toISOString()} ${level.toUpperCase().padEnd(5)} [${scope}] ${message}`;
    const out = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log;
    if (meta === undefined) out(line);
    else out(line, meta);
  };

  return {
    debug: (message: string, meta?: unknown) => write('debug', message, meta),
    info: (message: string, meta?: unknown) => write('info', message, meta),
    warn: (message: string, meta?: unknown) => write('warn', message, meta),
    error: (message: string, meta?: unknown) => write('error', message, meta),
  };
}

export type Logger = ReturnType<typeof createLogger>;
