import { browser } from 'wxt/browser';
import { get, set } from './storage';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogConfig {
  enabled: boolean;
  level: LogLevel;
  logUrls: boolean;
}

export interface LogEntry {
  timestamp: number;
  level: LogLevel;
  tag: string;
  message: string;
  details?: Record<string, unknown>;
  url?: string;
}

export const MAX_LOG_ENTRIES = 100;
const SESSION_LOG_KEY = 'logger:entries';

const LOG_LEVEL_SEVERITY: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

export const DEFAULT_LOG_CONFIG: LogConfig = {
  enabled: false,
  level: 'info',
  logUrls: false,
};

export async function getLogConfig(): Promise<LogConfig> {
  try {
    const settings = await get('settings');
    const cfg = (settings as { logger?: Partial<LogConfig> } | undefined)?.logger;
    return {
      enabled: cfg?.enabled ?? DEFAULT_LOG_CONFIG.enabled,
      level: cfg?.level ?? DEFAULT_LOG_CONFIG.level,
      logUrls: cfg?.logUrls ?? DEFAULT_LOG_CONFIG.logUrls,
    };
  } catch {
    return { ...DEFAULT_LOG_CONFIG };
  }
}

export async function saveLogConfig(config: Partial<LogConfig>): Promise<void> {
  const current = await getLogConfig();
  const next: LogConfig = {
    enabled: config.enabled ?? current.enabled,
    level: config.level ?? current.level,
    logUrls: config.logUrls ?? current.logUrls,
  };
  const settings = ((await get('settings')) ?? {}) as Record<string, unknown>;
  await set('settings', {
    ...settings,
    logger: next,
  });
}

export async function getLogs(): Promise<LogEntry[]> {
  try {
    const res = await browser.storage.session.get(SESSION_LOG_KEY);
    const entries = res[SESSION_LOG_KEY];
    return Array.isArray(entries) ? (entries as LogEntry[]) : [];
  } catch {
    return [];
  }
}

export async function clearLogs(): Promise<void> {
  try {
    await browser.storage.session.remove(SESSION_LOG_KEY);
  } catch {
    // Session storage not available or thrown
  }
}

/**
 * Log a decision or connector diagnostic into the in-memory ring buffer (session storage).
 * Off by default; zero page URLs recorded unless logUrls is explicitly true.
 */
export async function logDecision(params: {
  level: LogLevel;
  tag: string;
  message: string;
  details?: Record<string, unknown>;
  url?: string;
}): Promise<void> {
  const config = await getLogConfig();
  if (!config.enabled) return;

  const minSeverity = LOG_LEVEL_SEVERITY[config.level] ?? 20;
  const currentSeverity = LOG_LEVEL_SEVERITY[params.level] ?? 20;
  if (currentSeverity < minSeverity) return;

  const entry: LogEntry = {
    timestamp: Date.now(),
    level: params.level,
    tag: params.tag,
    message: params.message,
    ...(params.details ? { details: params.details } : {}),
    ...(config.logUrls && params.url ? { url: params.url } : {}),
  };

  const logs = await getLogs();
  logs.push(entry);

  // Ring buffer: keep last MAX_LOG_ENTRIES
  const trimmed = logs.length > MAX_LOG_ENTRIES ? logs.slice(logs.length - MAX_LOG_ENTRIES) : logs;

  try {
    await browser.storage.session.set({ [SESSION_LOG_KEY]: trimmed });
  } catch {
    // Session storage failure (e.g. quota or unsupported context)
  }
}

/**
 * Export logs and system config formatted as JSON for attaching to a bug report.
 */
export async function exportLogs(): Promise<string> {
  const config = await getLogConfig();
  const entries = await getLogs();
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      config,
      entries,
    },
    null,
    2,
  );
}
