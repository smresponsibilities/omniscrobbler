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

function normalizeLogConfig(config?: Partial<LogConfig>): LogConfig {
  const enabled = config?.enabled === true;
  return {
    enabled,
    level: config?.level ?? DEFAULT_LOG_CONFIG.level,
    logUrls: enabled && config?.logUrls === true,
  };
}

export async function getLogConfig(): Promise<LogConfig> {
  try {
    return normalizeLogConfig((await get('settings'))?.logger);
  } catch {
    // A failed preference read never authorizes logging or URL export.
    return { ...DEFAULT_LOG_CONFIG };
  }
}

function validEntries(entries: unknown): LogEntry[] {
  if (!Array.isArray(entries)) return [];
  return entries.filter(
    (row): row is LogEntry =>
      row &&
      typeof row.timestamp === 'number' &&
      Number.isFinite(row.timestamp) &&
      typeof row.level === 'string' &&
      Object.hasOwn(LOG_LEVEL_SEVERITY, row.level) &&
      typeof row.tag === 'string' &&
      typeof row.message === 'string',
  );
}

async function storedEntries(): Promise<LogEntry[]> {
  return validEntries((await browser.storage.session.get(SESSION_LOG_KEY))[SESSION_LOG_KEY]);
}

async function redactStoredPaths(): Promise<void> {
  const stored = (await browser.storage.session.get(SESSION_LOG_KEY))[SESSION_LOG_KEY];
  if (stored !== undefined)
    await browser.storage.session.set({
      [SESSION_LOG_KEY]: validEntries(stored).map((row) => sanitizeEntry(row, false)),
    });
}

export async function saveLogConfig(config: Partial<LogConfig>): Promise<void> {
  await withStorageLock(SESSION_LOG_KEY, async () => {
    const previous = await getLogConfig();
    const next = normalizeLogConfig({ ...previous, ...config });
    // A failed earlier scrub cannot reveal old paths when URL access is granted again.
    if (!previous.logUrls && next.logUrls) await redactStoredPaths();
    await update('settings', (settings) => ({ ...settings, logger: next }));
    // Persist the opt-out even if a storage error prevents physical redaction. An
    // export checks that policy, and a later opt-in cannot bypass the scrub above.
    if (!next.logUrls) await redactStoredPaths();
  });
}

async function sanitizedEntries(config: LogConfig): Promise<LogEntry[]> {
  try {
    return (await storedEntries()).map((entry) => sanitizeEntry(entry, config.logUrls));
  } catch {
    return [];
  }
}

export async function getLogs(): Promise<LogEntry[]> {
  return withStorageLock(SESSION_LOG_KEY, async () => sanitizedEntries(await getLogConfig()));
}

export async function clearLogs(): Promise<void> {
  await withStorageLock(SESSION_LOG_KEY, () => browser.storage.session.remove(SESSION_LOG_KEY));
}

function safeUrl(raw: string | undefined): string | undefined {
  if (typeof raw !== 'string' || !raw) return undefined;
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
  try {
    await withStorageLock(SESSION_LOG_KEY, async () => {
      const config = await getLogConfig();
      if (!config.enabled) return;
      const minSeverity = LOG_LEVEL_SEVERITY[config.level] ?? 20;
      if (LOG_LEVEL_SEVERITY[params.level] < minSeverity) return;
      const entry = sanitizeEntry(
        {
          timestamp: Date.now(),
          ...params,
        },
        config.logUrls,
      );
      const logs = await sanitizedEntries(config);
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
  return withStorageLock(SESSION_LOG_KEY, async () => {
    const config = await getLogConfig();
    const entries = await sanitizedEntries(config);
    return JSON.stringify({ exportedAt: new Date().toISOString(), config, entries }, null, 2);
  });
}
