import { consentFetch } from '../data-consent';
import { get, set, update, withStorageLock } from '../storage';
import { browser } from 'wxt/browser';
import { endpointBase, fetchJsonWithTimeout } from '../net';
import type { ResolvedMedia } from '../../types';

/**
 * Optional tie-breaker for genuinely ambiguous titles (ARCHITECTURE.md section 7, CS-043).
 *
 * Three rules hold this to what the architecture allows:
 * 1. **Off by default.** With no configuration, `rankCandidate` returns without a network call.
 *    Nothing in the shipping path depends on a model.
 * 2. **It only ranks.** The model is shown the cleaned query and the candidate list, and its
 *    answer is an index into that list. It can never invent an id or a title.
 * 3. **It never auto-resolves.** The pick is stamped at `LLM_CONFIDENCE_CAP`, below the resolver's
 *    0.85 bar, so it lands in the confirmation queue and the user accepts it once.
 *
 * The request carries the cleaned title and candidate titles only; never the page URL, never the
 * browsing history, and never anything else read off the page.
 */
export interface LlmConfig {
  enabled: boolean;
  /** OpenAI-compatible base URL, e.g. `https://openrouter.ai/api/v1`. */
  baseUrl: string;
  apiKey: string;
  model: string;
  allowLocalNetwork?: boolean;
}

/** Below `CONFIDENCE_BAR` in `./index`, on purpose: the user still confirms the pick once. */
export const LLM_CONFIDENCE_CAP = 0.84;

const REQUEST_TIMEOUT_MS = 8000;

function normalizeConfig(raw: unknown): LlmConfig | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const value = raw as Record<string, unknown>;
  const baseUrl = typeof value.baseUrl === 'string' ? value.baseUrl.trim() : '';
  const model = typeof value.model === 'string' ? value.model.trim() : '';
  return {
    enabled: value.enabled === true,
    baseUrl,
    model,
    apiKey: typeof value.apiKey === 'string' ? value.apiKey : '',
    ...(value.allowLocalNetwork === true ? { allowLocalNetwork: true } : {}),
  };
}

/**
 * The user's own endpoint settings, under `settings.llm`. Undefined until the user turns the
 * feature on in the options page, which is what keeps the default path offline.
 */
export async function loadLlmSettings(): Promise<LlmConfig | undefined> {
  let result: LlmConfig | undefined;
  await withStorageLock('llm-config', async () => {
    const settings = await get('settings');
    const config = normalizeConfig(settings?.llm);
    if (!config) return;
    let credential = await get('credentials:llm');
    const legacy = settings?.llm as Record<string, unknown>;
    if (Object.hasOwn(legacy, 'apiKey')) {
      // Persist before removing the old copy. A restarted migration preserves a newer
      // dedicated credential rather than overwriting it with stale settings.
      if (!credential && config.apiKey) {
        credential = { apiKey: config.apiKey, baseUrl: config.baseUrl };
        await set('credentials:llm', credential);
      }
      await update('settings', (current) => {
        const stored = current?.llm as Record<string, unknown> | undefined;
        if (!stored || !Object.hasOwn(stored, 'apiKey')) return current ?? {};
        const { apiKey: _legacy, ...preferences } = stored;
        return { ...current, llm: preferences };
      });
    }
    // A crash during a save must not send a new endpoint's key to the old endpoint.
    const key =
      credential?.baseUrl === undefined || credential.baseUrl === config.baseUrl
        ? (credential?.apiKey ?? '')
        : '';
    result = { ...config, apiKey: key };
  });
  return result;
}

export async function llmConfig(): Promise<LlmConfig | undefined> {
  const config = await loadLlmSettings();
  return config?.enabled && config.baseUrl && config.model ? config : undefined;
}

const SYSTEM_PROMPT =
  'You match a page title to one entry in a list of media titles. ' +
  'Reply with JSON only, of the form {"index": n}, where n is the zero-based index of the best ' +
  'match, or -1 when none of them is the title. Never invent a title.';

/** The user message: the query and the numbered candidates, and nothing else. */
function userMessage(query: string, candidates: readonly ResolvedMedia[]): string {
  const list = candidates
    .map(
      (candidate, index) =>
        `${index}. ${candidate.title}${candidate.year ? ` (${candidate.year})` : ''}`,
    )
    .join('\n');
  return `Title: ${query}\nCandidates:\n${list}`;
}

/** Accept only the requested JSON object, never a number embedded in prose. */
function indexFrom(content: string): number | undefined {
  try {
    const parsed: unknown = JSON.parse(content);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined;
    const value = parsed as Record<string, unknown>;
    if (Object.keys(value).length !== 1 || typeof value.index !== 'number') return undefined;
    return Number.isInteger(value.index) ? value.index : undefined;
  } catch {
    return undefined;
  }
}

export interface RankDeps {
  /** Configuration override for tests; production reads storage. */
  config?: LlmConfig;
  fetch?: typeof fetch;
}

/**
 * Ask the model which candidate fits the query. Returns undefined; never throws; whenever the
 * feature is off, the request fails, or the answer is not a valid index, so the caller falls back
 * to the confirmation queue exactly as it would without the feature.
 */
export async function rankCandidate(
  query: string,
  candidates: readonly ResolvedMedia[],
  deps: RankDeps = {},
): Promise<ResolvedMedia | undefined> {
  if (candidates.length === 0) return undefined;
  try {
    const config = deps.config ?? (await llmConfig());
    if (!config?.enabled) return undefined;
    const base = endpointBase(config.baseUrl, config);
    const doFetch = consentFetch('llm', deps.fetch);
    const { response, body: payload } = await fetchJsonWithTimeout(
      doFetch,
      `${base}/chat/completions`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
        },
        body: JSON.stringify({
          model: config.model,
          temperature: 0,
          messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: userMessage(query, candidates) },
          ],
        }),
      },
      REQUEST_TIMEOUT_MS,
    );
    if (!response.ok) return undefined;

    const body = payload as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = body.choices?.[0]?.message?.content ?? '';
    const index = indexFrom(content);
    if (index === undefined || index < 0 || index >= candidates.length) return undefined;

    const picked = candidates[index];
    if (!picked) return undefined;
    return { ...picked, confidence: LLM_CONFIDENCE_CAP, source: 'llm' };
  } catch {
    // Offline, timed out, or a malformed body: the ordinary confirmation path handles it.
    return undefined;
  }
}

/** Persist AI preferences without overwriting sibling settings. */
export async function saveLlmSettings(llm: LlmConfig): Promise<void> {
  const { apiKey, ...preferences } = llm;
  const baseUrl = endpointBase(preferences.baseUrl, preferences);
  await withStorageLock('llm-config', async () => {
    // An empty marker prevents a stale legacy key from being revived after interruption.
    await set('credentials:llm', { apiKey, baseUrl });
    await update('settings', (current) => ({
      ...current,
      llm: { ...preferences, baseUrl },
    }));
    if (!apiKey) await browser.storage.local.remove('credentials:llm');
  });
}
