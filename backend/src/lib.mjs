// Shared helpers: S3 JSON io, secrets (Secrets Manager, cached in memory), members cache, misc.
import { S3Client, GetObjectCommand, PutObjectCommand, HeadObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { SecretsManagerClient, GetSecretValueCommand } from '@aws-sdk/client-secrets-manager';

export const BUCKET = process.env.BUCKET;
export const MODEL = process.env.MODEL || 'deepseek/deepseek-v4.1-flash';

const s3 = new S3Client({});
const sm = new SecretsManagerClient({});

// ------------------------------------------------------------------ S3
export async function getJson(key) {
  try {
    const r = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }));
    return JSON.parse(await r.Body.transformToString());
  } catch (e) {
    if (e.name === 'NoSuchKey' || e.$metadata?.httpStatusCode === 404) return null;
    throw e;
  }
}

export async function putJson(key, obj, maxAge = 60) {
  await s3.send(new PutObjectCommand({
    Bucket: BUCKET, Key: key, Body: JSON.stringify(obj),
    ContentType: 'application/json', CacheControl: `max-age=${maxAge}`,
  }));
}

export async function exists(key) {
  try { await s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key: key })); return true; }
  catch (e) { if (e.name === 'NotFound' || e.$metadata?.httpStatusCode === 404) return false; throw e; }
}

export async function listKeys(prefix) {
  const keys = [];
  let ContinuationToken;
  do {
    const r = await s3.send(new ListObjectsV2Command({ Bucket: BUCKET, Prefix: prefix, ContinuationToken }));
    for (const o of r.Contents || []) keys.push(o.Key);
    ContinuationToken = r.IsTruncated ? r.NextContinuationToken : undefined;
  } while (ContinuationToken);
  return keys;
}

// ------------------------------------------------------------------ Secrets (never logged / returned)
const SECRET_NAMES = { openrouter: 'politicking/openrouter_api_key', datagov: 'politicking/datagov_api_key' };
const secretCache = {}; // name -> { value, at }
const MISSING_RETRY_MS = 60_000;

async function fetchSecret(name) {
  try {
    const r = await sm.send(new GetSecretValueCommand({ SecretId: name }));
    return (r.SecretString || '').trim() || null;
  } catch (e) {
    if (e.name !== 'ResourceNotFoundException') console.warn('secret fetch failed', name, e.name);
    return null;
  }
}

export async function getSecret(kind) {
  const name = SECRET_NAMES[kind];
  const c = secretCache[name];
  if (c && (c.value || Date.now() - c.at < MISSING_RETRY_MS)) return (await c.p);
  const p = fetchSecret(name);
  secretCache[name] = { p, at: Date.now(), value: null };
  const v = await p;
  secretCache[name].value = v;
  return v;
}
export const getOpenRouterKey = () => getSecret('openrouter');
export const getDataGovKey = async () => (await getSecret('datagov')) || 'DEMO_KEY';

// Warm at cold start (best effort).
if (BUCKET) { getSecret('openrouter').catch(() => {}); getSecret('datagov').catch(() => {}); }

// ------------------------------------------------------------------ Members
let membersCache = null; // { at, map }
export async function getMembers() {
  if (membersCache && Date.now() - membersCache.at < 10 * 60_000) return membersCache.map;
  const f = await getJson('data/members.json');
  const map = new Map((f?.members || []).map((m) => [m.id, m]));
  if (map.size) membersCache = { at: Date.now(), map };
  return map;
}
export async function getMember(id) { return (await getMembers()).get(id) || null; }

// ------------------------------------------------------------------ misc
export const ID_RE = /^[A-Z]\d{6}$/;

export class HttpError extends Error {
  constructor(status, msg) { super(msg); this.status = status; }
}

export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); }
  });
  await Promise.all(workers);
  return out;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** fetch JSON with retry/backoff on 429/5xx. */
export async function fetchJson(url, opts = {}, { retries = 3, timeoutMs = 30_000, label = '' } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(timeoutMs) });
      if (r.status === 429 || r.status >= 500) {
        lastErr = new Error(`${label} HTTP ${r.status}`);
        const ra = Number(r.headers.get('retry-after'));
        await sleep(ra > 0 && ra < 30 ? ra * 1000 : 800 * 2 ** attempt + Math.random() * 400);
        continue;
      }
      if (!r.ok) throw Object.assign(new Error(`${label} HTTP ${r.status}`), { fatal: true });
      return await r.json();
    } catch (e) {
      lastErr = e;
      if (e.fatal) throw e;
      await sleep(500 * 2 ** attempt);
    }
  }
  throw lastErr;
}
