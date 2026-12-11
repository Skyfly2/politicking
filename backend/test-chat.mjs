// Local test for the page-aware chat (no paid model calls): `cd backend && npm i && node test-chat.mjs`
// Reads REAL data from S3 (bucket from infra/outputs.json). The model is stubbed: runChat() gets an
// injected llm; the Lambda handler path stubs global fetch for openrouter.ai (402 and success).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Writable } from 'node:stream';

const outputs = JSON.parse(readFileSync(new URL('../infra/outputs.json', import.meta.url), 'utf8'));
process.env.BUCKET ||= outputs.bucket;
process.env.AWS_REGION ||= 'us-east-1';

// Minimal awslambda global so index.mjs can be imported and its handler driven locally.
globalThis.awslambda = {
  streamifyResponse: (fn) => fn,
  HttpResponseStream: { from: (stream, meta) => { stream.meta = meta; return stream; } },
};

const { runChat, sanitizeReply, sanitizeFinal, safeInternalHref, UNAVAILABLE, getIndex } = await import('./src/chat.mjs');
const { getMembers, exists } = await import('./src/lib.mjs');
const { handler } = await import('./src/index.mjs');

let passed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log(`ok   ${name}`); }
  catch (e) { console.error(`FAIL ${name}\n`, e); process.exitCode = 1; }
};

const members = await getMembers();
const memberIds = new Set(members.keys());
const idx = await getIndex();
const indexById = new Map(idx.profiles.map((p) => [p.id, p]));
console.log(`data: ${members.size} members, ${idx.profiles.length} index profiles`);

function stubLlm(content, sink = {}) {
  return async (args) => { sink.args = args; return { content: typeof content === 'string' ? content : JSON.stringify(content), usage: { cost: 0, total_tokens: 1 } }; };
}
function collect() { const events = []; return { events, emit: (e) => events.push(e) }; }
function assertStepPairs(events) {
  const steps = events.filter((e) => e.type === 'step');
  const ids = [...new Set(steps.map((s) => s.id))];
  for (const id of ids) {
    const s = steps.filter((x) => x.id === id);
    assert.deepEqual(s.map((x) => x.status), ['active', 'done'], `step ${id} active->done`);
    assert.equal(s[0].label, s[1].label);
  }
  return ids;
}

// ------------------------------------------------------------------ sanitising
await test('safeInternalHref', () => {
  assert.equal(safeInternalHref('/member/P000197', memberIds), '/member/P000197');
  assert.equal(safeInternalHref('/member/p000197?tab=votes', memberIds), '/member/P000197?tab=votes');
  assert.equal(safeInternalHref('/member/P000197?tab=evil', memberIds), '/member/P000197');
  assert.equal(safeInternalHref('/member/Z999999', memberIds), null);
  assert.equal(safeInternalHref('//evil.com/x', memberIds), null);
  assert.equal(safeInternalHref('https://evil.com', memberIds), null);
  assert.equal(safeInternalHref('javascript:alert(1)', memberIds), null);
  assert.equal(safeInternalHref('/', memberIds), '/');
  assert.equal(safeInternalHref('/chat', memberIds), '/chat');
  assert.equal(safeInternalHref('/admin', memberIds), null);
});

await test('sanitizeReply unlinks bad links, keeps good + https', () => {
  const r = sanitizeReply('See [Nancy Pelosi](/member/P000197), [fake](/member/Z999999), [x](javascript:alert(1)), [src](https://fec.gov/x), [admin](/admin) and her say-do gap.', memberIds);
  assert.match(r, /\[Nancy Pelosi\]\(\/member\/P000197\)/);
  assert.match(r, /\[src\]\(https:\/\/fec\.gov\/x\)/);
  assert.ok(!r.includes('Z999999') && !r.includes('javascript') && !r.includes('(/admin)'), r);
  assert.ok(r.includes('fake') && r.includes('admin'));
  assert.ok(!/say-do/i.test(r));
});

await test('sanitizeFinal caps and filters', () => {
  const f = sanitizeFinal({
    reply: 'hi',
    matches: [{ id: 'P000197', score: 140, reason: 'r' }, { id: 'Z999999', score: 1, reason: 'x' }, { id: 'p000197', score: 1, reason: 'dup' }],
    links: [
      { label: 'a', href: '/member/P000197' }, { label: 'b', href: 'https://evil.com' }, { label: 'c', href: '/member/Z999999' },
      { label: 'd', href: '/chat' }, { label: 'e', href: '/' }, { label: 'f', href: '/member/P000197?tab=money' }, { label: 'g', href: '/?state=CA' },
    ],
    suggestions: ['1', '2', '3', '4'],
  }, { memberIds, indexById });
  assert.deepEqual(f.matches, [{ id: 'P000197', name: 'Nancy Pelosi', score: 100, reason: 'r' }]);
  assert.deepEqual(f.links.map((l) => l.href), ['/member/P000197', '/chat', '/', '/member/P000197?tab=money']);
  assert.equal(f.suggestions.length, 3);
});

// ------------------------------------------------------------------ runChat against real S3
await test('member context (P000197, money tab): steps + grounded prompt', async () => {
  const sink = {}; const { events, emit } = collect();
  const final = await runChat({
    messages: [{ role: 'user', content: 'Who funds her campaign?' }],
    context: { route: '/member/P000197?tab=money', page: 'member', memberId: 'P000197', tab: 'money' },
  }, emit, { llm: stubLlm({ reply: '[Nancy Pelosi](/member/P000197) is mostly small-dollar funded. [bogus](/member/X000000)', matches: [], links: [{ label: 'Her money', href: '/member/P000197?tab=money' }, { label: 'bad', href: 'http://x.com' }], suggestions: ['How does she vote on trade?'] }, sink) });
  const ids = assertStepPairs(events);
  assert.deepEqual(ids, ['profile', 'votes', 'finance', 'index', 'write']);
  const labels = events.filter((e) => e.status === 'active').map((e) => e.label);
  console.log('     labels:', labels.join(' / '));
  assert.equal(labels[0], "Reading Nancy Pelosi's profile");
  assert.match(labels[1], /^Checking \d+ roll-call votes$/);
  assert.match(labels[2], /^Reviewing \$[\d.]+[KM] in campaign finance$/);
  assert.match(labels[3], /^Scanning \d+ member profiles$/);
  assert.equal(labels[4], 'Writing answer');
  const sys = sink.args.messages[0].content;
  assert.match(sys, /FOCUS MEMBER .*Nancy Pelosi/);
  assert.match(sys, /AI ANALYSIS: promise-keeping \d+/);
  assert.match(sys, /ROLL-CALL VOTES/);
  assert.match(sys, /CAMPAIGN FINANCE/);
  assert.match(sys, /MONEY tab/);
  assert.match(sys, /OTHER MEMBERS/);
  assert.equal(sink.args.web, false);
  assert.equal(sink.args.maxTokens, 1500);
  console.log(`     prompt ~${Math.round(sys.length / 4)} tokens`);
  assert.equal(final.reply, '[Nancy Pelosi](/member/P000197) is mostly small-dollar funded. bogus');
  assert.deepEqual(final.links, [{ label: 'Her money', href: '/member/P000197?tab=money' }]);
});

await test('member context: influence question adds ranking step', async () => {
  const sink = {}; const { events, emit } = collect();
  await runChat({ messages: [{ role: 'user', content: 'Is she corrupt?' }], context: { page: 'member', memberId: 'P000197' } }, emit, { llm: stubLlm({ reply: 'x', matches: [], links: [], suggestions: [] }, sink) });
  assert.deepEqual(assertStepPairs(events), ['profile', 'votes', 'finance', 'index', 'rank', 'write']);
  assert.match(sink.args.messages[0].content, /Nancy Pelosi is #\d+ of \d+/);
});

await test('member without generated profile', async () => {
  let id = null;
  for (const m of members.values()) {
    if (!(await exists(`data/profiles/${m.id}.json`)) && (await exists(`data/votes/${m.id}.json`))) { id = m.id; break; }
  }
  if (!id) { console.log('     (skipped: every member has a profile)'); return; }
  const sink = {}; const { events, emit } = collect();
  await runChat({ messages: [{ role: 'user', content: 'How does this member vote?' }], context: { page: 'member', memberId: id } }, emit, { llm: stubLlm({ reply: 'x', matches: [], links: [], suggestions: [] }, sink) });
  assert.match(sink.args.messages[0].content, /NOT GENERATED YET/);
  assert.match(events[2].label, /^Checking \d+ roll-call votes$/);
  console.log(`     ${id}:`, events.filter((e) => e.status === 'active').map((e) => e.label).join(' / '));
});

await test('global "most corrupt" ranks by donor influence', async () => {
  const sink = {}; const { events, emit } = collect();
  const top = [...idx.profiles].sort((a, b) => ((b.donorAlignment + 100 - b.overallAlignment) - (a.donorAlignment + 100 - a.overallAlignment)))[0];
  const final = await runChat({ messages: [{ role: 'user', content: 'Who is the most corrupt member of Congress?' }], context: { page: 'home', route: '/' } }, emit,
    { llm: stubLlm({ reply: `A pattern, not proof. [${top.name}](/member/${top.id})`, matches: [{ id: top.id, score: 90, reason: 'r' }, { id: 'NOPE', score: 1, reason: '' }], links: [], suggestions: [] }, sink) });
  assert.deepEqual(assertStepPairs(events), ['index', 'rank', 'write']);
  assert.equal(events.find((e) => e.id === 'rank').label, 'Ranking by donor influence');
  const sys = sink.args.messages[0].content;
  assert.match(sys, /sorted donor-influence signal descending/);
  const firstRow = sys.split('\n').find((l) => /^[A-Z]\d{6}\|/.test(l));
  assert.ok(firstRow.startsWith(top.id + '|') || firstRow.split('|')[7] === String(Math.round((top.donorAlignment + 100 - top.overallAlignment) / 2)), firstRow);
  assert.match(sys, /NEVER refuse/);
  assert.equal(final.matches.length, 1);
  console.log(`     prompt ~${Math.round(sys.length / 4)} tokens`);
});

// ------------------------------------------------------------------ Lambda handler (NDJSON + legacy)
class Sink extends Writable {
  constructor() { super(); this.chunks = []; }
  _write(c, _e, cb) { this.chunks.push(Buffer.from(c)); cb(); }
  text() { return Buffer.concat(this.chunks).toString('utf8'); }
}
const realFetch = globalThis.fetch;
function stubFetch(status, body) {
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('openrouter.ai')) return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    return realFetch(url, opts);
  };
}
const ev = (body) => ({ requestContext: { http: { method: 'POST' } }, rawPath: '/api/chat', headers: {}, body: JSON.stringify(body) });

await test('handler stream:true + 402 → NDJSON steps then user-safe error', async () => {
  stubFetch(402, { error: { message: 'Insufficient credits on OpenRouter for deepseek', code: 402 } });
  const out = new Sink();
  await handler(ev({ stream: true, messages: [{ role: 'user', content: 'Summarize her record' }], context: { page: 'member', memberId: 'P000197', tab: 'overview' } }), out);
  assert.equal(out.meta.headers['content-type'], 'application/x-ndjson; charset=utf-8');
  const lines = out.text().trim().split('\n').map((l) => JSON.parse(l));
  // The failing step ("write") stays active; error is terminal.
  assertStepPairs(lines.filter((e) => e.id !== 'write'));
  assert.deepEqual(lines.at(-2), { type: 'step', id: 'write', label: 'Writing answer', status: 'active' });
  assert.deepEqual(lines.at(-1), { type: 'error', error: UNAVAILABLE });
  assert.ok(!/openrouter|deepseek/i.test(out.text()));
  console.log('     ' + out.text().trim().split('\n').join('\n     '));
});

await test('handler stream:true + success → final event', async () => {
  stubFetch(200, { choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ reply: 'ok [her votes](/member/P000197?tab=votes)', matches: [], links: [{ label: 'Votes', href: '/member/P000197?tab=votes' }], suggestions: ['a', 'b'] }) } }], usage: { cost: 0.001, total_tokens: 10 } });
  const out = new Sink();
  await handler(ev({ stream: true, messages: [{ role: 'user', content: 'votes?' }], context: { page: 'member', memberId: 'P000197' } }), out);
  const lines = out.text().trim().split('\n').map((l) => JSON.parse(l));
  const last = lines.at(-1);
  assert.equal(last.type, 'final');
  assert.equal(last.reply, 'ok [her votes](/member/P000197?tab=votes)');
  assert.deepEqual(last.links, [{ label: 'Votes', href: '/member/P000197?tab=votes' }]);
  assert.deepEqual(last.suggestions, ['a', 'b']);
});

await test('handler legacy (no stream) → single JSON with links + suggestions', async () => {
  const out = new Sink();
  await handler(ev({ messages: [{ role: 'user', content: 'votes?' }], context: { page: 'member', memberId: 'P000197' } }), out);
  assert.equal(out.meta.headers['content-type'], 'application/json');
  const j = JSON.parse(out.text());
  assert.equal(j.reply, 'ok [her votes](/member/P000197?tab=votes)');
  assert.ok(Array.isArray(j.matches) && Array.isArray(j.links) && Array.isArray(j.suggestions));
});

await test('handler legacy + 402 → 503 user-safe error', async () => {
  stubFetch(402, { error: { message: 'Insufficient credits' } });
  const out = new Sink();
  await handler(ev({ messages: [{ role: 'user', content: 'hi' }] }), out);
  assert.equal(out.meta.statusCode, 503);
  assert.deepEqual(JSON.parse(out.text()), { status: 'error', error: UNAVAILABLE });
});

await test('handler stream:true with no messages → error event', async () => {
  const out = new Sink();
  await handler(ev({ stream: true, messages: [] }), out);
  assert.deepEqual(JSON.parse(out.text().trim()), { type: 'error', error: 'Please type a question.' });
});

await test('handler stream:true emits ping while the model is slow (>10s)', async () => {
  globalThis.fetch = async (url, opts) => {
    if (!String(url).includes('openrouter.ai')) return realFetch(url, opts);
    await new Promise((r) => setTimeout(r, 12_500));
    return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: '{"reply":"ok","matches":[],"links":[],"suggestions":[]}' } }], usage: {} }), { status: 200 });
  };
  const out = new Sink();
  await handler(ev({ stream: true, messages: [{ role: 'user', content: 'hi' }], context: { page: 'home' } }), out);
  const lines = out.text().trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(lines.some((l) => l.type === 'ping'), 'ping emitted');
  assert.equal(lines.at(-1).type, 'final');
});

globalThis.fetch = realFetch;
console.log(`\n${passed} passed${process.exitCode ? ', some FAILED' : ''}`);
