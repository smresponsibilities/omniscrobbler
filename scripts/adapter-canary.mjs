import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { parseHTML } from 'linkedom';
import { extractDocument } from '../src/core/extractors/cascade-engine.ts';
import { readBookState } from '../src/connectors/book-template.ts';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const targets = [
  {
    id: 'openlibrary-catalog-negative',
    url: 'https://openlibrary.org/books/OL27242141M/Pride_and_Prejudice',
    title: /pride and prejudice/i,
    catalogOnly: true,
  },
  {
    id: 'commons-open-film',
    url: 'https://commons.wikimedia.org/wiki/File:Big_Buck_Bunny_alt.webm',
    title: /big buck bunny/i,
  },
  {
    id: 'commons-open-clip',
    url: 'https://commons.wikimedia.org/wiki/File:Big_buck_bunny_720p_5mb.webm',
    title: /big buck bunny/i,
  },
];

async function probe(browser, target) {
  const context = await browser.newContext({
    userAgent:
      'OmniScrobblerAdapterCanary/1.0 (+https://github.com/smresponsibilities/omniscrobbler)',
  });
  try {
    await context.route('**/*', (route) => {
      const request = route.request();
      const url = new URL(request.url());
      return url.origin === new URL(target.url).origin &&
        !['media', 'image', 'font'].includes(request.resourceType()) &&
        request.method() === 'GET'
        ? route.continue()
        : route.abort();
    });
    const page = await context.newPage();
    const response = await page.goto(target.url, { waitUntil: 'domcontentloaded', timeout: 15000 });
    if (
      !response ||
      response.status() !== 200 ||
      new URL(page.url()).origin !== new URL(target.url).origin
    )
      return 'unavailable';
    const html = await page.content();
    if (/captcha|access denied|verify you are human|rate limit exceeded/i.test(await page.title()))
      return 'unavailable';
    const { document } = parseHTML(html);
    if (target.catalogOnly) {
      if (!target.title.test(document.title)) return 'unavailable';
      return readBookState(document, target.url, Date.now(), 1) === null
        ? 'ok'
        : 'selector-drift';
    }
    if (!html.includes('mw-content-text')) return 'unavailable';
    const video = document.querySelector('video, .mw-tmh-player, .mw-tmh-play');
    const title =
      document.querySelector('meta[property="og:title"]')?.getAttribute('content') ??
      document.title;
    if (!video || !target.title.test(title)) return 'selector-drift';
    const result = extractDocument(
      document,
      { url: target.url, documentTitle: title, selectorVersion: 1, selectors: [] },
      () => {},
      { title, kind: 'movie', tierUsed: 2 },
    );
    return result && target.title.test(result.title) ? 'ok' : 'selector-drift';
  } catch {
    return 'unavailable';
  } finally {
    await context.close();
  }
}

async function report(id) {
  const repo = process.env.CANARY_REPOSITORY;
  const token = process.env.GH_TOKEN;
  if (!repo || !/^[\w.-]+\/[\w.-]+$/.test(repo) || !token)
    throw new Error('Missing issue reporting credentials');
  const marker = '[adapter-canary] ' + id + ': selector-drift';
  const endpoint = 'https://api.github.com/repos/' + repo + '/issues';
  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: 'Bearer ' + token,
    'X-GitHub-Api-Version': '2022-11-28',
  };
  for (let page = 1; page <= 20; page++) {
    const response = await fetch(endpoint + '?state=open&per_page=100&page=' + page, {
      headers,
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error('Issue deduplication unavailable');
    const rows = await response.json();
    if (rows.some((row) => !row.pull_request && row.title === marker)) return;
    if (rows.length < 100) {
      const created = await fetch(endpoint, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: marker,
          body: 'Two independent public-page probes confirmed the same selector drift. Review the fixed canary target and offline fixture. No user browsing data was collected.',
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (!created.ok) throw new Error('Issue creation failed');
      return;
    }
  }
  throw new Error('Issue deduplication scan bound reached; no issue created');
}

const results = [];
const browser = await chromium.launch({ headless: true });
try {
  for (const target of targets) {
    const first = await probe(browser, target);
    const second = first === 'selector-drift' ? await probe(browser, target) : first;
    console.log(target.id, first, second);
    results.push({ id: target.id, first, second });
    if (first === 'selector-drift' && second === 'selector-drift') {
      process.exitCode = 1;
      if (process.env.CANARY_REPORT_ISSUES === 'true') await report(target.id);
    }
    if (first !== 'ok' || second !== 'ok') process.exitCode = 1;
  }
} finally {
  await browser.close();
  writeFileSync('adapter-canary-results.json', JSON.stringify({ schema: 1, results }, null, 2));
}
