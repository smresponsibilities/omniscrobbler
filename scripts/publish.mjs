#!/usr/bin/env node
/**
 * Automated extension submission CLI for Chrome Web Store Developer API and Mozilla AMO.
 * Usage:
 *   node scripts/publish.mjs chrome
 *   node scripts/publish.mjs firefox
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  formatAmoToken,
  getChromeWebStoreAuthUrl,
  getChromeWebStorePublishUrl,
  getChromeWebStoreUploadUrl,
  getAmoUploadUrl,
  getAmoVersionCreateUrl,
  validatePublishEnv,
} from '../src/core/publish.ts';

const target = process.argv[2];

if (target !== 'chrome' && target !== 'firefox') {
  console.error('Usage: node scripts/publish.mjs <chrome|firefox>');
  process.exit(1);
}

const validation = validatePublishEnv(process.env, target);
if (!validation.valid) {
  console.warn(
    `[publish] Skipped: Missing environment variables for ${target}: ${validation.missing.join(', ')}`,
  );
  process.exit(0);
}

const outputDir = join(process.cwd(), '.output');
const files = readdirSync(outputDir);
const zipFile = files.find((f) => f.endsWith(`-${target}.zip`));

if (!zipFile) {
  console.error(`[publish] No zip file found for ${target} in ${outputDir}`);
  process.exit(1);
}

const zipPath = join(outputDir, zipFile);
const zipBuffer = readFileSync(zipPath);

console.log(`[publish] Found build artifact: ${zipFile} (${zipBuffer.byteLength} bytes)`);

if (target === 'chrome') {
  await publishChrome(zipBuffer);
} else {
  await publishFirefox(zipBuffer);
}

async function publishChrome(buffer) {
  console.log('[publish] Requesting Google OAuth2 access token...');
  const tokenRes = await fetch(getChromeWebStoreAuthUrl(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: process.env.CHROME_CLIENT_ID,
      client_secret: process.env.CHROME_CLIENT_SECRET,
      refresh_token: process.env.CHROME_REFRESH_TOKEN,
      grant_type: 'refresh_token',
    }),
  });

  if (!tokenRes.ok) {
    throw new Error(`Google OAuth failed: ${tokenRes.status} ${await tokenRes.text()}`);
  }

  const { access_token } = await tokenRes.json();
  const extId = process.env.CHROME_EXTENSION_ID;

  console.log('[publish] Uploading package to Chrome Web Store...');
  const uploadRes = await fetch(getChromeWebStoreUploadUrl(extId), {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${access_token}`,
      'x-goog-api-version': '2',
    },
    body: buffer,
  });

  if (!uploadRes.ok) {
    throw new Error(`Chrome upload failed: ${uploadRes.status} ${await uploadRes.text()}`);
  }

  console.log('[publish] Publishing new version on Chrome Web Store...');
  const publishRes = await fetch(getChromeWebStorePublishUrl(extId), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${access_token}`,
      'x-goog-api-version': '2',
    },
  });

  if (!publishRes.ok) {
    throw new Error(`Chrome publish failed: ${publishRes.status} ${await publishRes.text()}`);
  }

  console.log('[publish] Successfully submitted to Chrome Web Store!');
}

async function publishFirefox(buffer) {
  console.log('[publish] Generating AMO JWT authorization...');
  const issuer = process.env.AMO_JWT_ISSUER;
  const secret = process.env.AMO_JWT_SECRET;
  const addonId = process.env.AMO_EXTENSION_ID;

  // Sign JWT using native Node crypto HMAC SHA256
  const crypto = await import('node:crypto');
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(
    JSON.stringify({
      iss: issuer,
      jti: crypto.randomUUID(),
      iat: now,
      exp: now + 300,
    }),
  ).toString('base64url');

  const signature = crypto
    .createHmac('sha256', secret)
    .update(`${header}.${payload}`)
    .digest('base64url');

  const token = `${header}.${payload}.${signature}`;

  console.log('[publish] Uploading source package to Mozilla AMO...');
  const form = new FormData();
  form.append('upload', new Blob([buffer]), 'extension.zip');
  form.append('channel', 'listed');

  const uploadRes = await fetch(getAmoUploadUrl(), {
    method: 'POST',
    headers: {
      Authorization: formatAmoToken(token),
    },
    body: form,
  });

  if (!uploadRes.ok) {
    throw new Error(`AMO upload failed: ${uploadRes.status} ${await uploadRes.text()}`);
  }

  const uploadData = await uploadRes.json();
  console.log(`[publish] Upload accepted (uuid: ${uploadData.uuid}). Creating version...`);

  const versionRes = await fetch(getAmoVersionCreateUrl(addonId), {
    method: 'POST',
    headers: {
      Authorization: formatAmoToken(token),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ upload: uploadData.uuid }),
  });

  if (!versionRes.ok) {
    throw new Error(`AMO version creation failed: ${versionRes.status} ${await versionRes.text()}`);
  }

  console.log('[publish] Successfully submitted to Mozilla AMO!');
}
