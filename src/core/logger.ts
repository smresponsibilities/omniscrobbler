import { browser } from 'wxt/browser';
import { get, update, withStorageLock } from './storage';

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
  await update('settings', (settings) => ({
    ...settings,
    logger: {
      enabled: config.enabled ?? settings?.logger?.enabled ?? DEFAULT_LOG_CONFIG.enabled,
      level: config.level ?? settings?.logger?.level ?? DEFAULT_LOG_CONFIG.level,
      logUrls: config.logUrls ?? settings?.logger?.logUrls ?? DEFAULT_LOG_CONFIG.logUrls,
    },
  }));
}

export async function getLogs(): Promise<LogEntry[]> {
  try {
    const res = await browser.storage.session.get(SESSION_LOG_KEY);
    const entries = res[SESSION_LOG_KEY];
    const config = await getLogConfig();
    return Array.isArray(entries)
      ? (entries as LogEntry[]).map((entry) => sanitizeEntry(entry, config.logUrls))
      : [];
  } catch {
    return [];
  }
}

export async function clearLogs(): Promise<void> {
  try {
    await withStorageLock(SESSION_LOG_KEY, () => browser.storage.session.remove(SESSION_LOG_KEY));
  } catch {
    // Session storage not available or thrown
  }
}

function safeUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    return ['https:', 'http:'].includes(url.protocol) ? url.origin + url.pathname : undefined;
  } catch {
    return undefined;
  }
}

function sanitizeEntry(entry: LogEntry, includeUrl: boolean): LogEntry {
  const url = includeUrl ? safeUrl(entry.url) : undefined;
  const details = entry.details;
  const safeDetails: Record<string, unknown> = {};
  // Diagnostic metadata is allowlisted; arbitrary objects may contain tokens or URLs.
  for (const key of ['connectorId', 'backendId', 'status', 'count']) {
    const value = details?.[key];
    if (typeof value === 'number' && Number.isFinite(value)) safeDetails[key] = value;
    else if (typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value))
      safeDetails[key] = value;
  }
  return {
    timestamp: entry.timestamp,
    level: entry.level,
    tag: entry.tag,
    message: entry.message.replace(/https?:\/\/[^\s]+/gi, (value) =>
      includeUrl ? (safeUrl(value) ?? '[URL]') : '[URL]',
    ),
    ...(Object.keys(safeDetails).length ? { details: safeDetails } : {}),
    ...(url ? { url } : {}),
  };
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

  const entry = sanitizeEntry(
    {
      timestamp: Date.now(),
      level: params.level,
      tag: params.tag,
      message: params.message,
      ...(params.details ? { details: params.details } : {}),
      ...(config.logUrls && params.url ? { url: params.url } : {}),
    },
    config.logUrls,
  );

  try {
    await withStorageLock(SESSION_LOG_KEY, async () => {
      const logs = await getLogs();
      logs.push(entry);
      await browser.storage.session.set({ [SESSION_LOG_KEY]: logs.slice(-MAX_LOG_ENTRIES) });
    });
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
