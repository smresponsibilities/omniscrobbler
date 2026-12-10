import { validateEndpointUrl } from '../net';
import type {
  EncryptedSyncImplementation,
  Envelope,
  LogicalState,
  Operation,
  S3Credentials,
} from './sync-contract';

const ITERATIONS = 600_000;
const MAX_BYTES = 8 * 1024 * 1024;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

function base64(bytes: Uint8Array): string {
  let result = '';
  for (let i = 0; i < bytes.length; i += 8192)
    result += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(result);
}

function decode(value: string, max: number): Uint8Array<ArrayBuffer> {
  if (
    typeof value !== 'string' ||
    value.length > Math.ceil(max / 3) * 4 ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)
  )
    throw new Error('Invalid authenticated envelope');
  const bytes = Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
  if (bytes.length > max || base64(bytes) !== value)
    throw new Error('Invalid authenticated envelope');
  return bytes;
}

function validate(envelope: Envelope) {
  if (
    !envelope ||
    envelope.version !== 1 ||
    !Number.isSafeInteger(envelope.keyVersion) ||
    envelope.keyVersion < 1 ||
    !Number.isInteger(envelope.iterations) ||
    envelope.iterations < ITERATIONS ||
    envelope.iterations > 2_000_000
  )
    throw new Error('Invalid authenticated envelope');
  const salt = decode(envelope.salt, 16);
  const nonce = decode(envelope.nonce, 12);
  const ciphertext = decode(envelope.ciphertext, MAX_BYTES + 16);
  if (salt.length !== 16 || nonce.length !== 12 || ciphertext.length < 16)
    throw new Error('Invalid authenticated envelope');
  return { salt, nonce, ciphertext };
}

function aad(envelope: Omit<Envelope, 'ciphertext'>) {
  return encoder.encode(
    JSON.stringify([
      'omniscrobbler:e2ee',
      envelope.version,
      envelope.keyVersion,
      envelope.iterations,
      envelope.salt,
      envelope.nonce,
    ]),
  );
}

async function derive(passphrase: string, salt: Uint8Array<ArrayBuffer>, iterations: number) {
  if (typeof passphrase !== 'string' || !passphrase.length || passphrase.length > 4096)
    throw new Error('Invalid passphrase');
  const bytes = encoder.encode(passphrase);
  try {
    const material = await crypto.subtle.importKey('raw', bytes, 'PBKDF2', false, ['deriveKey']);
    return await crypto.subtle.deriveKey(
      { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
      material,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    );
  } finally {
    bytes.fill(0);
  }
}

export async function encrypt(
  passphrase: string,
  value: unknown,
  keyVersion: number,
): Promise<Envelope> {
  if (!Number.isSafeInteger(keyVersion) || keyVersion < 1) throw new Error('Invalid key version');
  const json = JSON.stringify(value);
  if (json === undefined) throw new Error('Invalid sync value');
  const plaintext = encoder.encode(json);
  if (plaintext.length > MAX_BYTES) throw new Error('Sync payload too large');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const header = {
    version: 1 as const,
    keyVersion,
    iterations: ITERATIONS,
    salt: base64(salt),
    nonce: base64(nonce),
  };
  try {
    const key = await derive(passphrase, salt, ITERATIONS);
    const ciphertext = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: nonce, additionalData: aad(header), tagLength: 128 },
      key,
      plaintext,
    );
    return { ...header, ciphertext: base64(new Uint8Array(ciphertext)) };
  } finally {
    plaintext.fill(0);
  }
}

export async function decrypt(passphrase: string, envelope: Envelope): Promise<unknown> {
  try {
    const { salt, nonce, ciphertext } = validate(envelope);
    const key = await derive(passphrase, salt, envelope.iterations);
    const bytes = new Uint8Array(
      await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: nonce, additionalData: aad(envelope), tagLength: 128 },
        key,
        ciphertext,
      ),
    );
    try {
      return JSON.parse(decoder.decode(bytes));
    } finally {
      bytes.fill(0);
    }
  } catch {
    throw new Error('Sync authentication failed');
  }
}

export async function rotate(
  oldPassphrase: string,
  newPassphrase: string,
  envelope: Envelope,
): Promise<Envelope> {
  const value = await decrypt(oldPassphrase, envelope);
  if (envelope.keyVersion >= Number.MAX_SAFE_INTEGER) throw new Error('Key generation exhausted');
  return encrypt(newPassphrase, value, envelope.keyVersion + 1);
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
function identifier(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 4096 &&
    [...value].every((char) => {
      const code = char.codePointAt(0) ?? 0;
      return (
        code >= 32 &&
        !(code >= 55296 && code <= 57343) &&
        !(code >= 64976 && code <= 65007) &&
        code % 65536 < 65534
      );
    })
  );
}

export function canonical(value: unknown, depth = 0): unknown {
  if (depth > 32) throw new Error('Sync value too deep');
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (Array.isArray(value)) return value.map((item) => canonical(item, depth + 1));
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype)
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => compare(a, b))
        .map(([key, item]) => [key, canonical(item, depth + 1)]),
    );
  throw new Error('Invalid sync JSON');
}

export function merge(operations: readonly Operation[]): LogicalState {
  if (!Array.isArray(operations) || operations.length > 50_000)
    throw new Error('Sync operation limit exceeded');
  const ids = new Map<string, { operation: Operation; encoding: string }>();
  let size = 0;
  for (const operation of operations) {
    if (
      !operation ||
      !identifier(operation.id) ||
      !identifier(operation.key) ||
      !['occurrence', 'pin', 'triage'].includes(operation.entity) ||
      !operation.clock ||
      !identifier(operation.clock.device) ||
      !Number.isSafeInteger(operation.clock.wall) ||
      operation.clock.wall < 0 ||
      !Number.isSafeInteger(operation.clock.logical) ||
      operation.clock.logical < 0 ||
      (operation.deleted !== undefined && typeof operation.deleted !== 'boolean')
    )
      throw new Error('Invalid sync operation');
    const normalized: Operation = {
      id: operation.id,
      entity: operation.entity,
      key: operation.key,
      clock: {
        wall: operation.clock.wall,
        logical: operation.clock.logical,
        device: operation.clock.device,
      },
      value: canonical(operation.value),
      ...(operation.deleted === undefined ? {} : { deleted: operation.deleted }),
    };
    const encoding = JSON.stringify(normalized);
    size += encoder.encode(encoding).length;
    if (size > MAX_BYTES) throw new Error('Sync operation payload limit exceeded');
    const prior = ids.get(operation.id);
    if (prior && prior.encoding !== encoding) throw new Error('Conflicting operation ID');
    ids.set(operation.id, { operation: normalized, encoding });
  }
  // Preserve the append-only set, including tombstones. No delivery/replay jobs
  // are generated by sync; an explicit, separate ledger projection must do that.
  const ordered = [...ids.values()]
    .map((row) => row.operation)
    .sort(
      (a, b) =>
        a.clock.wall - b.clock.wall ||
        a.clock.logical - b.clock.logical ||
        compare(a.clock.device, b.clock.device) ||
        compare(a.id, b.id),
    );
  return { operations: ordered, replayIds: [] };
}

// S3 SigV4, header authentication with a signed payload. Restrict object paths
// to unambiguous URI characters rather than silently normalizing object keys.
function hex(bytes: ArrayBuffer) {
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function sha256(value: string) {
  return hex(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
}

async function hmac(key: ArrayBuffer | Uint8Array<ArrayBuffer>, value: string) {
  const material = await crypto.subtle.importKey(
    'raw',
    key,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return crypto.subtle.sign('HMAC', material, encoder.encode(value));
}

async function signS3(
  endpoint: string,
  init: RequestInit,
  headers: Headers,
  credentials: S3Credentials,
  now: Date,
) {
  const url = new URL(endpoint);
  const method = init.method ?? 'GET';
  if (
    !/^[A-Za-z0-9/_~.-]+$/.test(url.pathname) ||
    url.pathname.endsWith('/') ||
    !['GET', 'PUT'].includes(method) ||
    (init.body !== undefined && typeof init.body !== 'string') ||
    !/^[A-Za-z0-9]{1,128}$/.test(credentials.accessKeyId) ||
    !/^[!-~]{1,512}$/.test(credentials.secretAccessKey) ||
    !/^[a-z0-9-]{1,64}$/.test(credentials.region) ||
    (credentials.sessionToken !== undefined && !/^[!-~]{1,4096}$/.test(credentials.sessionToken))
  )
    throw new Error('Invalid S3 signing inputs');
  const date = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const day = date.slice(0, 8);
  const hash = await sha256(typeof init.body === 'string' ? init.body : '');
  headers.set('x-amz-date', date);
  headers.set('x-amz-content-sha256', hash);
  if (credentials.sessionToken) headers.set('x-amz-security-token', credentials.sessionToken);
  const names = ['host', ...Array.from(headers.keys())].sort(compare);
  const canonicalHeaders = names
    .map((name) => name + ':' + (name === 'host' ? url.host : (headers.get(name) ?? '')) + '\n')
    .join('');
  const signed = names.join(';');
  const canonicalRequest = [method, url.pathname, '', canonicalHeaders, signed, hash].join('\n');
  const scope = day + '/' + credentials.region + '/s3/aws4_request';
  const toSign = ['AWS4-HMAC-SHA256', date, scope, await sha256(canonicalRequest)].join('\n');
  const seed = encoder.encode('AWS4' + credentials.secretAccessKey);
  try {
    const dateKey = await hmac(seed, day);
    const regionKey = await hmac(dateKey, credentials.region);
    const serviceKey = await hmac(regionKey, 's3');
    const signingKey = await hmac(serviceKey, 'aws4_request');
    const signature = hex(await hmac(signingKey, toSign));
    headers.set(
      'Authorization',
      'AWS4-HMAC-SHA256 Credential=' +
        credentials.accessKeyId +
        '/' +
        scope +
        ', SignedHeaders=' +
        signed +
        ', Signature=' +
        signature,
    );
  } finally {
    seed.fill(0);
  }
}

export class SyncObjectMissing extends Error {}

export const createTransport: EncryptedSyncImplementation['createTransport'] = (input) => {
  let etag: string | undefined;
  let privateGistVerified = false;
  let readWithoutEtag = false;
  async function authorize() {
    const gate = await input.gate();
    if (gate.trustedUi !== true || gate.hostPermission !== true || gate.approvedEndpoint !== true)
      throw new Error('Sync authorization required');
    const endpoint = validateEndpointUrl(input.endpoint);
    if (endpoint.protocol !== 'https:' || endpoint.search) throw new Error('Invalid sync endpoint');
    if (
      input.kind === 'gist' &&
      (endpoint.hostname !== 'api.github.com' || !/^\/gists\/[a-f0-9]+$/i.test(endpoint.pathname))
    )
      throw new Error('Invalid Gist endpoint');
    if (!['gist', 'webdav', 's3'].includes(input.kind)) throw new Error('Unknown sync transport');
    const authorization = input.authorization;
    if (input.kind === 's3' && (!input.s3Credentials || authorization !== undefined))
      throw new Error('S3 signing credentials required');
    if (
      (input.kind === 'gist' && !authorization?.startsWith('Bearer ')) ||
      (authorization !== undefined &&
        (!/^(?:Bearer|Basic) [!-~]+$/.test(authorization) || authorization.length > 4096))
    )
      throw new Error('Invalid sync authorization');
    return endpoint.href;
  }
  async function request(endpoint: string, init: RequestInit) {
    const headers = new Headers(init.headers);
    if (input.authorization !== undefined) headers.set('Authorization', input.authorization);
    if (input.kind === 's3') {
      if (!input.s3Credentials) throw new Error('S3 signing credentials required');
      await signS3(endpoint, init, headers, input.s3Credentials, input.now?.() ?? new Date());
      if ((await authorize()) !== endpoint) throw new Error('Sync authorization changed');
    }
    return input.fetch(endpoint, {
      ...init,
      headers,
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
    });
  }
  async function readEnvelope(response: Response): Promise<Envelope> {
    if (!response.ok) throw new Error('Encrypted sync read failed');
    if (Number(response.headers.get('content-length')) > MAX_BYTES * 2)
      throw new Error('Encrypted response too large');
    const reader = response.body?.getReader();
    if (!reader) throw new Error('Encrypted response missing');
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        length += part.value.length;
        if (length > MAX_BYTES * 2) throw new Error('Encrypted response too large');
        chunks.push(part.value);
      }
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    const parsed = JSON.parse(decoder.decode(bytes));
    const file = parsed?.files?.['omniscrobbler-sync.json'];
    if (input.kind === 'gist' && (parsed?.public !== false || file?.truncated !== false))
      throw new Error('Private complete Gist required');
    const envelope = input.kind === 'gist' ? JSON.parse(file?.content ?? 'null') : parsed;
    validate(envelope);
    const candidate = response.headers.get('etag');
    // If-Match must identify exactly one strong entity tag, never the wildcard.
    etag = candidate && /^"[\\x21\\x23-\\x7e]*"$/.test(candidate) ? candidate : undefined;
    readWithoutEtag = !etag;
    privateGistVerified = input.kind === 'gist';
    return envelope;
  }
  return {
    async pull() {
      privateGistVerified = false;
      etag = undefined;
      readWithoutEtag = true;
      const endpoint = await authorize();
      const response = await request(endpoint, { method: 'GET' });
      if (response.status === 404 && input.kind !== 'gist') {
        readWithoutEtag = false;
        throw new SyncObjectMissing('Encrypted sync object does not exist');
      }
      return readEnvelope(response);
    },
    async push(envelope) {
      validate(envelope);
      const endpoint = await authorize();
      if (readWithoutEtag) throw new Error('Conditional write requires a valid ETag');
      if (input.kind === 'gist' && (!privateGistVerified || !etag))
        throw new Error('Read private Gist before writing');
      const clean = {
        version: envelope.version,
        keyVersion: envelope.keyVersion,
        iterations: envelope.iterations,
        salt: envelope.salt,
        nonce: envelope.nonce,
        ciphertext: envelope.ciphertext,
      };
      const serialized = JSON.stringify(clean);
      const body =
        input.kind === 'gist'
          ? JSON.stringify({ files: { 'omniscrobbler-sync.json': { content: serialized } } })
          : serialized;
      const headers = new Headers({ 'Content-Type': 'application/json' });
      headers.set(etag ? 'If-Match' : 'If-None-Match', etag ?? '*');
      // Consume the read authorization before dispatch. A timeout, rejected
      // response or successful write all require a fresh pull before another write.
      readWithoutEtag = true;
      privateGistVerified = false;
      const response = await request(endpoint, {
        method: input.kind === 'gist' ? 'PATCH' : 'PUT',
        headers,
        body,
      });
      if (!response.ok) throw new Error('Encrypted sync write failed');
    },
  };
};
