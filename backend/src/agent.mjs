// OpenRouter calls: profile analysis (with web plugin) and chat matching (no web).
import { MODEL, getOpenRouterKey, HttpError } from './lib.mjs';
import { billUrl } from './bills.mjs';

const URL_ = 'https://openrouter.ai/api/v1/chat/completions';

const S = { type: 'string' };
const NS = { type: ['string', 'null'] };
const NUM = { type: 'number' };
const obj = (properties) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });
const arr = (items) => ({ type: 'array', items });

// Contract Analysis schema minus sponsoredBills (injected from Congress.gov data, not model output).
export const ANALYSIS_SCHEMA = obj({
  summary: S,
  overallAlignment: NUM,
  donorAlignment: NUM,
  issues: arr(obj({
    issue: S,
    publicStance: S,
    publicEvidence: arr(obj({ quote: S, source: S, url: NS, date: NS })),
    legislativeRecord: S,
    recordEvidence: arr(obj({ bill: S, action: S, date: NS, url: NS })),
    donorInfluence: S,
    alignmentScore: NUM,
    verdict: { type: 'string', enum: ['consistent', 'mixed', 'contradictory', 'insufficient-data'] },
  })),
  topDonorInterests: arr(obj({ donor: S, industry: S, amount: { type: ['number', 'null'] }, position: S, alignedVotes: S })),
  redFlags: arr(S),
  tags: arr(S),
});

const CHAT_SCHEMA = obj({
  reply: S,
  matches: arr(obj({ id: S, score: NUM, reason: S })),
});

export function parseJsonLoose(text) {
  if (typeof text !== 'string') throw new Error('empty model content');
  let t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  try { return JSON.parse(t); } catch {}
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1));
  throw new Error('model returned non-JSON');
}

/** One OpenRouter request. Falls back to json_object if the provider rejects json_schema. */
async function callOpenRouter({ messages, schema, name, web, maxTokens = 6000, timeoutMs = 600_000 }) {
  const key = await getOpenRouterKey();
  if (!key) throw new HttpError(503, 'OPENROUTER key not configured');
  const base = {
    model: MODEL, messages, max_tokens: maxTokens, temperature: 0.2, usage: { include: true },
    // Reasoning would consume the max_tokens budget (empty content); route only to providers honoring response_format.
    reasoning: { enabled: false }, provider: { require_parameters: true },
    ...(web ? { plugins: [{ id: 'web', max_results: 5 }] } : {}),
  };
  const send = async (body) => {
    const r = await fetch(URL_, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'X-Title': 'politicking' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await r.text();
    let j; try { j = JSON.parse(text); } catch { j = null; }
    return { status: r.status, j, text };
  };
  let res = await send({ ...base, response_format: { type: 'json_schema', json_schema: { name, strict: true, schema } } });
  const errMsg = res.j?.error?.message || '';
  if ((res.status === 400 || res.status === 404 || res.status === 422) && /response_format|json_schema|structured|schema/i.test(errMsg + res.text.slice(0, 500))) {
    console.warn('json_schema rejected, falling back to json_object');
    const msgs = [...messages];
    msgs[0] = { ...msgs[0], content: `${msgs[0].content}\n\nRespond with ONLY a JSON object matching this JSON Schema:\n${JSON.stringify(schema)}` };
    res = await send({ ...base, messages: msgs, response_format: { type: 'json_object' } });
  }
  if (res.status === 401 || res.status === 403) throw new HttpError(503, 'OpenRouter key rejected');
  if (res.status === 402) throw new HttpError(503, 'OpenRouter credits exhausted');
  if (res.status >= 400 || !res.j || res.j.error) throw new Error(`OpenRouter error ${res.status}: ${(res.j?.error?.message || res.text).slice(0, 300)}`);
  const choice = res.j.choices?.[0];
  if (choice?.finish_reason && choice.finish_reason !== 'stop') console.warn(JSON.stringify({ event: 'llm_finish', finish: choice.finish_reason, provider: res.j.provider, usage: res.j.usage }));
  return { content: choice?.message?.content, annotations: choice?.message?.annotations || [], usage: res.j.usage || {} };
}

const SYSTEM = `You are a rigorous, strictly non-partisan political accountability analyst.
Task: for ONE member of the U.S. Congress, compare what they SAY publicly with what they DO legislatively, and assess how their record tracks their major donors' interests.

Method:
1. Use web search to find the member's own public statements: X/Twitter posts, campaign ads and campaign website issue pages, press releases, floor statements, op-eds and interviews. Also look up OpenSecrets-style top contributing industries/organizations for context.
2. Pick 4-8 issues where they have taken public positions (e.g. Healthcare, Immigration, Taxes, Energy & Climate, Guns, Defense, Trade, Abortion, Tech, Spending).
3. For each issue: summarize the public stance with quoted evidence (short exact quotes, source name, url, date); summarize the legislative record citing SPECIFIC votes from the provided roll-call record (bill, how they voted, date) and sponsored bills; describe which donors/industries have stakes and which way; score alignmentScore 0-100 (100 = actions fully match words) and give a verdict.
4. overallAlignment = 0-100 promise-keeping: consistency between public statements and votes across issues (in prose call it "promise-keeping", never "say-vs-do"). donorAlignment = 0-100 how closely votes track major donors' interests (50 if unclear).
5. topDonorInterests: major donors/industries from the provided FEC data (and web context), their policy position, and which of the member's votes align with it.
6. redFlags: concrete, evidence-backed contradictions or conflicts of interest only (may be empty). tags: 4-10 short lowercase hyphenated issue-position tags (e.g. "pro-gun", "climate-action", "border-security", "small-donor-funded").

Rules: be neutral and evidence-based; apply identical standards regardless of party. Never invent quotes, votes or URLs - only cite votes present in the provided record; recordEvidence.url must be null (we fill it). publicEvidence.url must be a real page you found via search, else null. When evidence is thin, use verdict "insufficient-data" and say so rather than guessing. Use plain numbers for scores. Output ONLY the JSON object.`;

function substantiveVotes(votes = [], limit = 120) {
  const score = (v) => {
    let s = 0;
    const q = `${v.question || ''} ${v.description || ''}`;
    if (v.bill) s += 2;
    if (/passage|amendment|cloture|conference report|veto|concur|nomination|joint resolution/i.test(q)) s += 2;
    if (/quorum|adjourn|journal|table|previous question|providing for consideration|recommit|motion to proceed|waive/i.test(q)) s -= 2;
    if (v.position === 'Not Voting') s -= 1;
    return s;
  };
  return votes.map((v, i) => ({ v, i, s: score(v) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, limit)
    .sort((a, b) => a.i - b.i)
    .map(({ v }) => [v.date, v.bill || '-', v.question || '-', (v.description || '').slice(0, 140), v.result || '-', v.position, v.withParty === false ? 'AGAINST-PARTY' : ''].join(' | '));
}

function financeSummary(f) {
  if (!f) return 'No FEC finance data available.';
  const t = f.totals || {};
  return [
    `Cycle ${f.cycle}, FEC candidate ${f.candidateId}. Receipts $${t.receipts}, individual itemized $${t.individualItemized}, small-dollar unitemized $${t.individualUnitemized}, PAC $${t.pacContributions}, party $${t.partyContributions}, self $${t.candidateSelfFunding}.`,
    `By size: ${(f.bySize || []).map((b) => `${b.bucket} ${b.pct}%`).join('; ')}`,
    `Top contributors: ${(f.topContributors || []).map((c) => `${c.name} (${c.type}) $${c.total}`).join('; ')}`,
    `Outside spending: ${(f.outsideSpending || []).slice(0, 10).map((o) => `${o.committeeName} ${o.supportOppose} $${o.total}`).join('; ')}`,
  ].join('\n');
}

const clamp = (x, d = 50) => { const v = Number(x); return Number.isFinite(v) ? Math.max(0, Math.min(100, Math.round(v))) : d; };

export async function analyzeMember({ member, finance, votes, bills }) {
  const m = member;
  const where = m.chamber === 'senate' ? `Senator from ${m.state}` : `Representative for ${m.districtKey || m.state}`;
  const ctx = [
    `MEMBER: ${m.name} (${m.party}), ${where}. Bioguide ${m.id}. Term ${m.termStart} to ${m.termEnd}. Twitter/X: ${m.twitter ? '@' + m.twitter : 'unknown'}. Website: ${m.url || 'unknown'}.`,
    `\nFEC FINANCE:\n${financeSummary(finance)}`,
    `\nSPONSORED BILLS (Congress.gov):\n${bills.slice(0, 25).map((b) => `${b.bill}: ${b.title} [${b.status || 'n/a'}]`).join('\n') || 'none found'}`,
    `\n119TH CONGRESS ROLL-CALL RECORD (${votes?.stats ? `total ${votes.stats.total}, missed ${votes.stats.missed}, party-line rate ${votes.stats.partyLineRate}` : 'no stats'}). Format: date | bill | question | description | result | member's vote | flag\n${substantiveVotes(votes?.votes).join('\n') || 'no votes available'}`,
  ].join('\n');
  const messages = [{ role: 'system', content: SYSTEM }, { role: 'user', content: ctx }];

  let res, parsed, cost = 0, tokens = 0;
  const logCost = (ok) => console.log(JSON.stringify({ event: 'generate_cost', id: m.id, model: MODEL, cost, tokens, ok }));
  res = await callOpenRouter({ messages, schema: ANALYSIS_SCHEMA, name: 'analysis', web: true });
  cost += Number(res.usage.cost) || 0; tokens += Number(res.usage.total_tokens) || 0;
  try { parsed = parseJsonLoose(res.content); }
  catch (e) {
    console.warn('analysis parse failed, retrying once', e.message);
    const prevAnn = res.annotations;
    try {
      res = await callOpenRouter({ messages, schema: ANALYSIS_SCHEMA, name: 'analysis', web: false });
      cost += Number(res.usage.cost) || 0; tokens += Number(res.usage.total_tokens) || 0;
      res.annotations = [...prevAnn, ...res.annotations];
      parsed = parseJsonLoose(res.content);
    } catch (e2) { logCost(false); throw e2; }
  }
  logCost(true);

  const a = parsed;
  const analysis = {
    summary: String(a.summary || ''),
    overallAlignment: clamp(a.overallAlignment),
    donorAlignment: clamp(a.donorAlignment),
    issues: (a.issues || []).slice(0, 8).map((i) => ({
      issue: String(i.issue || ''), publicStance: String(i.publicStance || ''),
      publicEvidence: (i.publicEvidence || []).map((p) => ({ quote: String(p.quote || ''), source: String(p.source || ''), url: p.url || null, date: p.date || null })),
      legislativeRecord: String(i.legislativeRecord || ''),
      recordEvidence: (i.recordEvidence || []).map((r) => ({ bill: String(r.bill || ''), action: String(r.action || ''), date: r.date || null, url: billUrl(r.bill) })), // never trust model-made record URLs
      donorInfluence: String(i.donorInfluence || ''),
      alignmentScore: clamp(i.alignmentScore),
      verdict: ['consistent', 'mixed', 'contradictory', 'insufficient-data'].includes(i.verdict) ? i.verdict : 'insufficient-data',
    })),
    topDonorInterests: (a.topDonorInterests || []).slice(0, 10).map((d) => ({ donor: String(d.donor || ''), industry: String(d.industry || ''), amount: d.amount == null ? null : Number(d.amount) || null, position: String(d.position || ''), alignedVotes: String(d.alignedVotes || '') })),
    sponsoredBills: bills.slice(0, 25).map(({ bill, title, status, url }) => ({ bill, title, status, url })),
    redFlags: (a.redFlags || []).map(String).slice(0, 10),
    tags: (a.tags || []).map((t) => String(t).toLowerCase()).slice(0, 12),
  };

  // sources: url_citation annotations + evidence urls, dedup'd
  const seen = new Map();
  const add = (url, title) => {
    if (!url || typeof url !== 'string' || !/^https?:\/\//.test(url) || seen.has(url)) return;
    let t = title; if (!t) { try { t = new URL(url).hostname; } catch { t = url; } }
    seen.set(url, { title: String(t).slice(0, 200), url });
  };
  for (const an of res.annotations) if (an.type === 'url_citation') add(an.url_citation?.url, an.url_citation?.title);
  for (const i of analysis.issues) for (const p of i.publicEvidence) add(p.url, p.source);
  return { analysis, sources: [...seen.values()].slice(0, 50) };
}

export async function chatMatch(messages, index) {
  const profiles = index?.profiles || [];
  if (!profiles.length) {
    return { reply: 'Profiles are still being generated, so there is nothing to match against yet. Please try again in a few minutes.', matches: [] };
  }
  // Validate key before building the big prompt.
  if (!(await getOpenRouterKey())) throw new HttpError(503, 'OPENROUTER key not configured');
  // Donor-influence signal: high donor alignment + low promise-keeping (what they
  // told voters vs. what they did). Computed deterministically so "who's most bought?"
  // style questions get a data-backed ranking instead of a refusal.
  const influence = (p) => Math.round(((Number(p.donorAlignment) || 0) + (100 - (Number(p.overallAlignment) || 0))) / 2);
  const lines = profiles.map((p) => [
    p.id, p.name, p.party, p.chamber, p.districtKey || p.state, `promise-keeping ${p.overallAlignment}`, `donor ${p.donorAlignment}`, `influence ${influence(p)}`, `party-line ${p.partyAlignment ?? '?'}`,
    (p.tags || []).join(','), (p.issues || []).map((i) => `${i.issue}: ${(i.publicStance || '').slice(0, 90)} [${i.verdict}]`).join(' ; '),
  ].join(' | '));
  const system = `You help a voter find members of Congress whose records match their priorities. You ONLY know the member profiles listed below (one per line: id | name | party | chamber | district/state | promise-keeping 0-100 (how well votes match what they tell voters) | donor-alignment 0-100 (how closely votes track major donors' interests) | influence 0-100 (donor-influence signal = average of donor-alignment and 100 minus promise-keeping) | party-line 0-100 (party alignment: % of votes cast with their party's majority; low = independent/maverick, high = reliable party vote) | tags | issues). Be neutral and non-partisan. In replies say "promise-keeping" and "donor alignment" (never "say-do", "says vs does" or "say/do/pay"); rank by how well each member's ACTUAL record (verdicts, consistency) fits the user's stated priorities, not by party labels alone.

Questions like "most corrupt", "most bought", "who sells out to donors", "least trustworthy": NEVER refuse. Answer them from the data by ranking on the influence signal (highest first; break ties by more "contradictory"/"mixed" issue verdicts). Lead with a one-line note that this ranks the pattern of voting with big donors while breaking public promises — a red flag, not proof of illegal conduct — then give the ranking. For each match, cite the concrete numbers and a contradictory issue in the reason. The inverse ("most honest", "least bought") ranks lowest influence first. Questions about mavericks, bipartisanship or party loyalty rank on party-line.

If the user hasn't stated any priorities or criteria yet, ask a brief clarifying question and return no matches. Return at most 10 matches, only using ids from the list, score 0-100 (for influence rankings, score = influence), with a one-sentence reason. reply is short markdown.\n\nPROFILES:\n${lines.join('\n')}`;
  const msgs = [{ role: 'system', content: system }, ...messages.slice(-12).map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content || '').slice(0, 4000) }))];
  const res = await callOpenRouter({ messages: msgs, schema: CHAT_SCHEMA, name: 'chat', web: false, maxTokens: 2000, timeoutMs: 120_000 });
  console.log(JSON.stringify({ event: 'chat_cost', model: MODEL, cost: Number(res.usage.cost) || 0, tokens: Number(res.usage.total_tokens) || 0 }));
  const parsed = parseJsonLoose(res.content);
  const byId = new Map(profiles.map((p) => [p.id, p]));
  const matches = (parsed.matches || []).filter((x) => byId.has(x.id)).slice(0, 10)
    .map((x) => ({ id: x.id, name: byId.get(x.id).name, score: clamp(x.score), reason: String(x.reason || '') }));
  return { reply: String(parsed.reply || ''), matches };
}
