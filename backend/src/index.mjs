// politicking-api: Lambda Function URL (RESPONSE_STREAM) router + direct-invoke tasks.
// Long requests (generate/chat): if not finished within ~40s we commit HTTP 200 and stream
// whitespace keep-alives every 15s (CloudFront origin read timeout is 60s), then the JSON body.
// => For long runs, errors arrive as HTTP 200 with { status:"error" }; clients must check body.status.
import { gzipSync } from 'node:zlib';
import { MODEL, ID_RE, HttpError, getJson, putJson, exists, listKeys, mapLimit, getMember } from './lib.mjs';
import { getFinance } from './finance.mjs';
import { getSponsoredBills } from './bills.mjs';
import { analyzeMember } from './agent.mjs';
import { runChat, userSafeError } from './chat.mjs';
import { generateConnections } from './connections.mjs';

// ------------------------------------------------------------------ core ops
// Party alignment 0-100 = share of yea/nay votes cast with the member's party majority (Voteview).
export function partyAlignmentOf(votes) {
  const r = votes?.stats?.partyLineRate;
  return r == null ? null : Math.round(r <= 1 ? r * 100 : r);
}

export function indexEntry(p, votes) {
  const m = p.member || {};
  return {
    id: p.id, name: m.name, party: m.party, chamber: m.chamber, state: m.state, districtKey: m.districtKey ?? null,
    overallAlignment: p.analysis?.overallAlignment ?? null, donorAlignment: p.analysis?.donorAlignment ?? null,
    partyAlignment: p.partyAlignment ?? partyAlignmentOf(votes),
    summary: p.analysis?.summary || '', tags: p.analysis?.tags || [],
    issues: (p.analysis?.issues || []).map((i) => ({ issue: i.issue, publicStance: i.publicStance, verdict: i.verdict })),
  };
}

async function mergeIndex(profile) {
  try {
    const idx = (await getJson('data/index.json')) || { profiles: [] };
    const list = (idx.profiles || []).filter((x) => x.id !== profile.id);
    list.push(indexEntry(profile));
    list.sort((a, b) => String(a.name).localeCompare(String(b.name)));
    await putJson('data/index.json', { generatedAt: new Date().toISOString(), profiles: list }, 60);
  } catch (e) { console.warn('index merge failed', e.name, e.message); }
}

export async function generate(id, force = false) {
  if (!ID_RE.test(id || '')) throw new HttpError(400, 'invalid id');
  const key = `data/profiles/${id}.json`;
  if (!force && (await exists(key))) return { status: 'complete', profile: await getJson(key) };
  const member = await getMember(id);
  if (!member) throw new HttpError(404, `member ${id} not found`);
  const [finance, bills, votes] = await Promise.all([
    getFinance(id, { member }).catch((e) => { console.warn('finance failed', e.message); return null; }),
    getSponsoredBills(id),
    getJson(`data/votes/${id}.json`).catch(() => null),
  ]);
  const { analysis, sources } = await analyzeMember({ member, finance, votes, bills });
  const profile = { id, generatedAt: new Date().toISOString(), model: MODEL, status: 'complete', member, partyAlignment: partyAlignmentOf(votes), finance, analysis, sources };
  await putJson(key, profile, 60);
  await mergeIndex(profile);
  return { status: 'complete', profile };
}

export async function reindex() {
  const keys = (await listKeys('data/profiles/')).filter((k) => k.endsWith('.json'));
  const profiles = (await mapLimit(keys, 50, async (k) => {
    const p = await getJson(k).catch(() => null);
    if (!p?.id) return null;
    const votes = p.partyAlignment == null ? await getJson(`data/votes/${p.id}.json`).catch(() => null) : null;
    return indexEntry(p, votes);
  })).filter(Boolean);
  const list = profiles.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  await putJson('data/index.json', { generatedAt: new Date().toISOString(), profiles: list }, 60);
  return { ok: true, count: list.length };
}

// ------------------------------------------------------------------ routing
async function route(method, path, body) {
  if (method === 'GET' && path === '/health') return { ok: true };
  if (method === 'POST' && path === '/generate') return generate(body?.id, !!body?.force);
  let m;
  if (method === 'GET' && (m = path.match(/^\/finance\/([A-Za-z0-9]+)$/))) {
    const id = m[1].toUpperCase();
    if (!ID_RE.test(id)) throw new HttpError(400, 'invalid id');
    const member = await getMember(id);
    if (!member) throw new HttpError(404, `member ${id} not found`);
    const f = await getFinance(id, { member });
    if (!f) throw new HttpError(404, 'no finance data');
    return f;
  }
  if (method === 'POST' && path === '/chat') {
    if (!Array.isArray(body?.messages)) throw new HttpError(400, 'messages required');
    // Legacy single-JSON chat: same pipeline, steps dropped, errors made user-safe.
    try { return await runChat(body); }
    catch (e) {
      if (!(e instanceof HttpError && e.status === 400)) console.error('chat failed', e.status || '', e.message);
      throw new HttpError(e instanceof HttpError && e.status === 400 ? 400 : 503, userSafeError(e));
    }
  }
  if (method === 'POST' && path === '/connections') return generateConnections(String(body?.id || '').toUpperCase(), !!body?.force);
  if (method === 'POST' && path === '/reindex') return reindex();
  throw new HttpError(404, 'not found');
}

const LONG = new Set(['/generate', '/chat', '/connections']);
const errBody = (e) => ({ status: 'error', error: e instanceof HttpError || e.status ? e.message : `internal error: ${e.message}` });

function parseBody(event) {
  if (!event.body) return {};
  const raw = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
  try { return JSON.parse(raw); } catch { throw new HttpError(400, 'invalid JSON body'); }
}

function writeFull(stream, status, obj, acceptGzip) {
  let buf = Buffer.from(JSON.stringify(obj));
  const headers = { 'content-type': 'application/json', 'cache-control': 'no-store' };
  if (acceptGzip && buf.length > 1024) { buf = gzipSync(buf); headers['content-encoding'] = 'gzip'; }
  const s = awslambda.HttpResponseStream.from(stream, { statusCode: status, headers });
  s.write(buf);
  s.end();
}

async function handle(event, stream) {
  // Direct invoke (swarm): { task:"generate", id, force }
  if (event?.task === 'generate') {
    let out;
    try { const r = await generate(event.id, !!event.force); out = { status: 'complete', id: event.id }; void r; }
    catch (e) { console.error('task generate failed', event.id, e.message); out = { status: 'error', id: event.id, error: e.message }; }
    stream.write(JSON.stringify(out)); stream.end();
    return;
  }
  // Direct invoke (swarm): { task:"connections", id, force }
  if (event?.task === 'connections') {
    event.id = String(event.id || '').toUpperCase();
    let out;
    try { await generateConnections(event.id, !!event.force); out = { status: 'complete', id: event.id }; }
    catch (e) { console.error('task connections failed', event.id, e.message); out = { status: 'error', id: event.id, error: e.message }; }
    stream.write(JSON.stringify(out)); stream.end();
    return;
  }
  if (event?.task === 'reindex') { stream.write(JSON.stringify(await reindex())); stream.end(); return; }

  const method = event.requestContext?.http?.method || 'GET';
  const path = (event.rawPath || '/').replace(/^\/api(?=\/|$)/, '').replace(/\/+$/, '') || '/';
  const acceptGzip = /\bgzip\b/.test(event.headers?.['accept-encoding'] || '');

  let body;
  try { body = method === 'POST' ? parseBody(event) : {}; }
  catch (e) { return writeFull(stream, e.status || 400, errBody(e), acceptGzip); }

  if (method === 'POST' && path === '/chat' && body?.stream === true) return streamChat(body, stream);

  const work = route(method, path, body).then((r) => ({ ok: true, r }), (e) => ({ ok: false, e }));

  if (!LONG.has(path)) {
    const res = await work;
    if (res.ok) return writeFull(stream, 200, res.r, acceptGzip);
    if (!(res.e instanceof HttpError)) console.error(path, res.e);
    return writeFull(stream, res.e.status || 500, errBody(res.e), acceptGzip);
  }

  let timer;
  const early = await Promise.race([work, new Promise((r) => { timer = setTimeout(() => r(null), 40_000); })]);
  clearTimeout(timer);
  if (early) {
    if (early.ok) return writeFull(stream, 200, early.r, acceptGzip);
    if (!(early.e instanceof HttpError)) console.error(path, early.e);
    return writeFull(stream, early.e.status || 500, errBody(early.e), acceptGzip);
  }
  // Still running: commit 200 and keep the connection alive.
  const s = awslambda.HttpResponseStream.from(stream, { statusCode: 200, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
  s.write(' ');
  const ka = setInterval(() => s.write(' '), 15_000);
  const res = await work;
  clearInterval(ka);
  if (!res.ok && !(res.e instanceof HttpError)) console.error(path, res.e);
  s.write(JSON.stringify(res.ok ? res.r : errBody(res.e)));
  s.end();
}

// NDJSON chat stream: step* -> (final | error). Something is written at least every 10s
// (ping) so CloudFront's 60s origin read timeout never fires.
async function streamChat(body, stream) {
  const s = awslambda.HttpResponseStream.from(stream, {
    statusCode: 200,
    headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' },
  });
  let last = Date.now(), closed = false;
  const send = (ev) => { if (closed) return; s.write(JSON.stringify(ev) + '\n'); last = Date.now(); };
  const ka = setInterval(() => { if (Date.now() - last >= 10_000) send({ type: 'ping' }); }, 2_000);
  try {
    const final = await runChat(body, send);
    send({ type: 'final', ...final });
  } catch (e) {
    if (!(e instanceof HttpError && e.status === 400)) console.error('chat stream failed', e.status || '', e.message);
    send({ type: 'error', error: userSafeError(e) });
  } finally {
    clearInterval(ka);
    closed = true;
    s.end();
  }
}

export const handler = awslambda.streamifyResponse(async (event, responseStream) => {
  try { await handle(event, responseStream); }
  catch (e) {
    console.error('unhandled', e);
    try { responseStream.write(JSON.stringify({ status: 'error', error: 'internal error' })); responseStream.end(); } catch {}
  }
});
