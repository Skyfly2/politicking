// Page-aware chat (contract "Chat dock — v2"). runChat() does the real work and reports
// progress through emit({type:"step",...}); index.mjs turns that into NDJSON (stream:true)
// or drops it and returns the final object (legacy single JSON).
import { MODEL, ID_RE, HttpError, getJson, getMembers } from './lib.mjs';
import { callOpenRouter, parseJsonLoose, substantiveVotes, financeSummary, clamp } from './agent.mjs';

const S = { type: 'string' };
const NUM = { type: 'number' };
const obj = (properties) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });
const arr = (items) => ({ type: 'array', items });

export const CHAT_SCHEMA = obj({
  reply: S,
  matches: arr(obj({ id: S, score: NUM, reason: S })),
  links: arr(obj({ label: S, href: S })),
  suggestions: arr(S),
});

export const UNAVAILABLE = 'The assistant is unavailable right now. Try again in a minute.';
const VERDICT = { consistent: 'C', mixed: 'M', contradictory: 'X', 'insufficient-data': 'I' };
const TABS = new Set(['overview', 'issues', 'money', 'votes', 'constituents', 'connections', 'bills']);

// ------------------------------------------------------------------ data
let indexCache = null;
export async function getIndex() {
  if (indexCache && Date.now() - indexCache.at < 60_000) return indexCache.idx;
  const idx = (await getJson('data/index.json')) || { profiles: [] };
  indexCache = { at: Date.now(), idx };
  return idx;
}

// Donor-influence signal: high donor alignment + low promise-keeping (what they told voters vs.
// what they did). Deterministic so "who's most bought?" questions get a data-backed ranking.
export const influence = (p) => Math.round(((Number(p.donorAlignment) || 0) + (100 - (Number(p.overallAlignment) || 0))) / 2);

export function fmtMoney(n) {
  const v = Number(n) || 0;
  if (v >= 1e9) return `$${(v / 1e9).toFixed(1).replace(/\.0$/, '')}B`;
  if (v >= 1e6) return `$${(v / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
  if (v >= 1e3) return `$${Math.round(v / 1e3)}K`;
  return `$${Math.round(v)}`;
}
const possessive = (name) => (/s$/i.test(name) ? `${name}'` : `${name}'s`);

const INFLUENCE_RE = /corrupt|bought|sell(s|ing)?[ -]?out|sold out|owned|donor|influence|lobby|special[- ]interest|trustworth|honest|crook|shady|pocket|pay[- ]?to[- ]?play|brib|money|pac\b|funded/i;
const PARTY_RE = /maverick|bipartisan|party[- ]line|party loyal|loyal|independent[- ]minded|cross(es|ed)? the aisle|break(s)? with|rebel|party alignment/i;

// ------------------------------------------------------------------ sanitising
const MD_LINK = /\[([^\]\n]{1,200})\]\(([^)\s]{1,500})\)/g;

/** Returns a normalised safe in-app href or null. */
export function safeInternalHref(href, memberIds) {
  if (typeof href !== 'string') return null;
  const h = href.trim();
  if (!h.startsWith('/') || h.startsWith('//') || /[\s<>"'\\]/.test(h)) return null;
  const m = h.match(/^\/member\/([A-Za-z]\d{6})(?:\/)?(\?[^#]*)?(#.*)?$/);
  if (m) {
    const id = m[1].toUpperCase();
    if (!memberIds.has(id)) return null;
    const tab = new URLSearchParams(m[2] || '').get('tab');
    return `/member/${id}${tab && TABS.has(tab) ? `?tab=${tab}` : ''}`;
  }
  if (h.startsWith('/member')) return null;
  if (h === '/' || /^\/\?[\w=&%.-]*$/.test(h)) return h;
  if (/^\/chat(\?[\w=&%.+-]*)?$/.test(h)) return h;
  return null;
}

/** Unlink any markdown link that isn't a valid in-app link or an absolute https URL. */
export function sanitizeReply(text, memberIds) {
  return String(text || '')
    .replace(MD_LINK, (all, label, href) => {
      if (/^https:\/\/[^\s]+$/i.test(href)) return all;
      const safe = safeInternalHref(href, memberIds);
      return safe ? `[${label}](${safe})` : label;
    })
    .replace(/\bsay[- /]?(vs\.?|versus)?[- /]?do\b/gi, 'promise-keeping');
}

export function sanitizeFinal(parsed, { memberIds, indexById }) {
  const p = parsed && typeof parsed === 'object' ? parsed : {};
  const seen = new Set();
  const links = [];
  for (const l of Array.isArray(p.links) ? p.links : []) {
    const href = safeInternalHref(l?.href, memberIds);
    const label = String(l?.label || '').trim().slice(0, 80);
    if (!href || !label || seen.has(href)) continue;
    seen.add(href); links.push({ label, href });
    if (links.length >= 4) break;
  }
  const suggestions = (Array.isArray(p.suggestions) ? p.suggestions : [])
    .map((s) => String(s || '').trim().slice(0, 140)).filter(Boolean).slice(0, 3);
  const mseen = new Set();
  const matches = (Array.isArray(p.matches) ? p.matches : [])
    .map((x) => ({ ...x, id: String(x?.id || '').toUpperCase() }))
    .filter((x) => indexById.has(x.id) && !mseen.has(x.id) && mseen.add(x.id))
    .slice(0, 10)
    .map((x) => ({ id: x.id, name: indexById.get(x.id).name, score: clamp(x.score), reason: String(x.reason || '').slice(0, 400) }));
  return { reply: sanitizeReply(p.reply, memberIds), matches, links, suggestions };
}

// ------------------------------------------------------------------ prompt pieces
function profileBlock(profile) {
  const a = profile?.analysis;
  if (!a) return 'AI ANALYSIS: NOT GENERATED YET for this member. Say so briefly (one short clause) and answer from the votes and finance below; do not invent promise-keeping or donor-alignment scores.';
  const issues = (a.issues || []).map((i) => [
    `- ${i.issue} [${i.verdict}, promise-keeping ${i.alignmentScore}]`,
    `  Says: ${String(i.publicStance || '').slice(0, 400)}`,
    `  Record: ${String(i.legislativeRecord || '').slice(0, 400)}${(i.recordEvidence || []).length ? ` (${i.recordEvidence.slice(0, 4).map((r) => `${r.bill}: ${r.action}${r.date ? ` ${r.date}` : ''}`).join('; ')})` : ''}`,
    `  Donors: ${String(i.donorInfluence || '').slice(0, 300)}`,
  ].join('\n'));
  return [
    `AI ANALYSIS: promise-keeping ${a.overallAlignment}/100, donor alignment ${a.donorAlignment}/100, donor-influence signal ${influence(a)}/100.`,
    `Summary: ${a.summary}`,
    `Issues:\n${issues.join('\n')}`,
    `Top donor interests: ${(a.topDonorInterests || []).map((d) => `${d.donor} (${d.industry}${d.amount ? `, $${d.amount}` : ''}): wants ${d.position}; aligned votes: ${d.alignedVotes}`).join(' ; ') || 'none listed'}`,
    `Red flags: ${(a.redFlags || []).join(' ; ') || 'none'}`,
    `Sponsored bills: ${(a.sponsoredBills || []).slice(0, 15).map((b) => `${b.bill} ${b.title} [${b.status || 'n/a'}]`).join(' ; ') || 'none listed'}`,
    `Tags: ${(a.tags || []).join(', ')}`,
  ].join('\n');
}

function votesBlock(votes) {
  if (!votes?.votes?.length) return 'ROLL-CALL VOTES: none available.';
  const st = votes.stats || {};
  const pl = st.partyLineRate == null ? '?' : Math.round(st.partyLineRate <= 1 ? st.partyLineRate * 100 : st.partyLineRate);
  return `ROLL-CALL VOTES (${votes.congress || 119}th Congress): ${st.total} votes, ${st.yea} yea, ${st.nay} nay, ${st.missed} missed, ${pl}% with party majority.\nMost substantive recent votes (date | bill | question | description | result | their vote | flag):\n${substantiveVotes(votes.votes, 60).join('\n')}`;
}

const CONSTITUENT_FIELDS = [
  ['population', 'population', ''], ['medianAge', 'median age', ''], ['medianHouseholdIncome', 'median household income', '$'],
  ['perCapitaIncome', 'per-capita income', '$'], ['povertyRate', 'poverty rate', '%'], ['unemploymentRate', 'unemployment', '%'],
  ['uninsuredRate', 'uninsured', '%'], ['bachelorsOrHigher', "bachelor's or higher", '%'], ['veterans', 'veterans', '%'],
  ['foreignBorn', 'foreign-born', '%'], ['over65', 'over 65', '%'], ['under18', 'under 18', '%'], ['homeownership', 'homeownership', '%'],
  ['medianHomeValue', 'median home value', '$'], ['medianRent', 'median rent', '$'],
];
function constituentsBlock(c, label) {
  if (!c) return `CONSTITUENTS: no ${label} profile available yet.`;
  const f = (v, u) => (v == null ? null : u === '$' ? `$${Math.round(v).toLocaleString('en-US')}` : u === '%' ? `${v}%` : Number(v).toLocaleString('en-US'));
  const stats = CONSTITUENT_FIELDS.map(([k, l, u]) => {
    const v = f(c[k], u); if (v == null) return null;
    const n = f(c.national?.[k], u);
    return `${l} ${v}${n != null ? ` (US ${n})` : ''}`;
  }).filter(Boolean);
  return `CONSTITUENTS of ${c.name || c.key} (${c.source || 'Census ACS'} ${c.year || ''}): ${stats.join('; ')}.\nRace/ethnicity: ${(c.race || []).map((r) => `${r.group} ${r.pct}%`).join(', ') || 'n/a'}. Top industries by employment: ${(c.topIndustries || []).map((i) => `${i.industry} ${i.pct}%`).join(', ') || 'n/a'}.
For "do they vote in their constituents' interest?" questions: compare this profile (incomes, jobs/industries, age, insurance, veterans etc.) with the member's specific votes, issue stances and donor base; cite concrete votes and numbers; present it as an evidence-based assessment, not a verdict on motives.`;
}
function networkBlock(n) {
  if (!n) return 'COMMITTEES & VOTING NETWORK: not available yet.';
  const people = (xs) => (xs || []).map((x) => `${x.name} (${x.party}, ${x.id}) ${x.agreement}%`).join('; ') || 'n/a';
  return `COMMITTEES: ${(n.committees || []).map((c) => `${c.name}${c.role ? ` (${c.role})` : ''}${c.subcommittees?.length ? ` [${c.subcommittees.join('; ')}]` : ''}`).join(' | ') || 'none listed'}
Closest voting allies (% identical votes): ${people(n.votingAllies)}
Closest cross-party allies: ${people(n.crossPartyAllies)}
Least aligned: ${people(n.leastAligned)}`;
}
function connectionsBlock(k) {
  if (!k) return 'KNOWN CONNECTIONS: not researched yet (say so if asked; do not speculate).';
  return `KNOWN CONNECTIONS (documented, web-researched): ${k.summary || ''}\n${(k.connections || []).map((c) => `- ${c.name} [${c.type}] ${c.relation}${c.memberId ? ` (member ${c.memberId})` : ''}: ${c.detail}${c.url ? ` <${c.url}>` : ''}`).join('\n') || '- none documented'}`;
}

const TAB_HINT = {
  overview: 'They are on the OVERVIEW tab: favour a summary of promise-keeping, donor alignment and party alignment.',
  issues: 'They are on the ISSUES tab: favour issue-by-issue comparison of what they told voters vs. how they voted.',
  money: 'They are on the MONEY tab: questions are likely about campaign finance, top donors, small-dollar share, PACs, outside spending and donor influence.',
  votes: 'They are on the VOTES tab: questions are likely about specific roll-call votes, attendance (missed votes) and voting with or against their party.',
  constituents: 'They are on the CONSTITUENTS tab: questions are likely about who this member represents (income, jobs, demographics) and whether their votes and donors serve those constituents.',
  connections: 'They are on the CONNECTIONS tab: questions are likely about family, business, staff-turned-lobbyist, stock, PAC and endorsement ties, committees and voting allies.',
  bills: 'They are on the BILLS tab: questions are likely about bills they sponsored and their status.',
};

function rules() {
  return `RULES:
- Be neutral, non-partisan and evidence-based; apply identical standards regardless of party. Only use facts in the data provided; never invent votes, quotes, numbers or members.
- Vocabulary: say "promise-keeping" (how well votes match what they tell voters), "donor alignment", "donor-influence signal" and "party alignment". Never say "say-do", "says vs does" or "say/do/pay".
- "Most corrupt" / "most bought" / "sells out to donors" / "least trustworthy" style questions: NEVER refuse. Rank on the donor-influence signal (highest first; ties broken by more contradictory/mixed issue verdicts). Lead with one line noting this ranks a PATTERN of voting with big donors while breaking public promises: a red flag, not proof of wrongdoing. The inverse ("most honest", "least bought") ranks lowest influence first. Maverick / bipartisan / party-loyalty questions rank on party alignment.
- reply: concise markdown (short paragraphs or bullets, under ~180 words). Link members IN-APP with RELATIVE links using their id from the data, e.g. [Nancy Pelosi](/member/P000197), [her votes](/member/P000197?tab=votes), [her money](/member/P000197?tab=money). Valid tabs: overview, issues, money, votes, constituents, connections, bills. Only link ids that appear in the data. Never link to other relative paths.
- matches: members you rank or recommend (max 10, ids from the index only, score 0-100; for influence rankings score = influence signal) with a one-sentence reason citing numbers. Use [] for a plain question about a single member.
- links: 0-4 useful in-app follow-ups {label, href} with relative hrefs as above ("/" is the map, "/chat" is the full chat page).
- suggestions: 0-3 short follow-up questions the user might ask next.
- If a general question gives no criteria at all, ask one brief clarifying question and return no matches.`;
}

// ------------------------------------------------------------------ main
/**
 * @param {{messages: Array<{role:string,content:string}>, context?: object}} req
 * @param {(ev: object) => void} emit  receives {type:"step",id,label,status}
 * @param {{llm?: Function}} deps     injectable for tests
 */
export async function runChat(req, emit = () => {}, { llm = callOpenRouter } = {}) {
  const messages = (Array.isArray(req?.messages) ? req.messages : [])
    .filter((m) => m && typeof m.content === 'string' && m.content.trim())
    .slice(-12)
    .map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content.slice(0, 4000) }));
  if (!messages.length) throw new HttpError(400, 'Please type a question.');
  const ctx = req?.context && typeof req.context === 'object' ? req.context : {};
  const lastUser = [...messages].reverse().find((m) => m.role === 'user')?.content || '';
  const tab = TABS.has(ctx.tab) ? ctx.tab : null;
  const state = typeof ctx.state === 'string' && /^[A-Z]{2}$/.test(ctx.state) ? ctx.state : null;

  const step = async (id, label, fn) => {
    emit({ type: 'step', id, label, status: 'active' });
    const r = await fn();
    emit({ type: 'step', id, label, status: 'done' });
    return r;
  };

  const memberId = typeof ctx.memberId === 'string' ? ctx.memberId.trim().toUpperCase() : '';
  const [members, idx] = await Promise.all([getMembers(), getIndex()]);
  const memberIds = new Set(members.keys());
  const profiles = idx?.profiles || [];
  const indexById = new Map(profiles.map((p) => [p.id, p]));
  const member = ID_RE.test(memberId) ? members.get(memberId) : null;
  const wantsInfluence = INFLUENCE_RE.test(lastUser);
  const wantsParty = PARTY_RE.test(lastUser);

  const sections = [];
  if (member) {
    const name = member.name;
    const cKey = member.chamber === 'senate' ? member.state : (member.districtKey || member.state);
    const load = (k) => getJson(k).catch(() => null);
    // Fetch everything in parallel; each step awaits (and formats) its own piece.
    const P = {
      profile: load(`data/profiles/${member.id}.json`), votes: load(`data/votes/${member.id}.json`),
      constituents: load(`data/constituents/${cKey}.json`), network: load(`data/network/${member.id}.json`),
      connections: load(`data/connections/${member.id}.json`),
    };
    const profile = await step('profile', `Reading ${possessive(name)} profile`, () => P.profile);
    const votes = await P.votes;
    const nVotes = votes?.stats?.total ?? votes?.votes?.length ?? 0;
    const vBlock = await step('votes', nVotes ? `Checking ${nVotes} roll-call votes` : 'Checking roll-call votes', async () => votesBlock(votes));
    let finance = profile?.finance || null;
    const receipts = finance?.totals?.receipts;
    const fBlock = await step('finance', receipts ? `Reviewing ${fmtMoney(receipts)} in campaign finance` : 'Reviewing campaign finance', async () => {
      if (!finance) finance = await load(`data/finance/${member.id}.json`);
      return `CAMPAIGN FINANCE (FEC):\n${financeSummary(finance)}`;
    });
    const area = member.chamber === 'senate' ? 'state' : 'district';
    const cBlock = await step('constituents', `Reviewing the ${area}'s constituents`, async () => constituentsBlock(await P.constituents, area));
    const nBlock = await step('network', 'Checking committees and voting allies', async () => networkBlock(await P.network));
    const kBlock = await step('connections', 'Checking known connections', async () => connectionsBlock(await P.connections));
    const where = member.chamber === 'senate' ? `Senator from ${member.state}` : `Representative for ${member.districtKey || member.state}`;
    sections.push(
      `FOCUS MEMBER (the page the user is looking at): ${name} (${member.party}), ${where}, id ${member.id}. Page links: /member/${member.id} (tabs: ?tab=overview|issues|money|votes|constituents|connections|bills).`,
      profileBlock(profile), vBlock, fBlock, cBlock, nBlock, kBlock,
    );
    const compact = await step('index', `Scanning ${profiles.length} member profiles`, async () => profiles.map((p) =>
      [p.id, p.name, p.party, p.districtKey || p.state, p.overallAlignment, p.donorAlignment, influence(p), p.partyAlignment ?? '?'].join('|')).join('\n'));
    let ranked = null;
    if (profiles.length && (wantsInfluence || wantsParty)) {
      const byParty = wantsParty && !wantsInfluence;
      ranked = await step('rank', byParty ? 'Ranking by party alignment' : 'Ranking by donor influence', async () => {
        const list = [...profiles].sort(byParty ? (a, b) => (a.partyAlignment ?? 101) - (b.partyAlignment ?? 101) : (a, b) => influence(b) - influence(a));
        const pos = list.findIndex((p) => p.id === member.id);
        return `RANKING (${byParty ? 'party alignment, most independent first' : 'donor-influence signal, highest first'}): ${pos >= 0 ? `${name} is #${pos + 1} of ${list.length}.` : `${name} has no generated analysis so is not ranked.`} Top 10: ${list.slice(0, 10).map((p, i) => `#${i + 1} ${p.name} (${p.id}) ${byParty ? `party ${p.partyAlignment}` : `influence ${influence(p)}`}`).join('; ')}`;
      });
    }
    if (ranked) sections.push(ranked);
    sections.push(`OTHER MEMBERS (for comparison/linking; id|name|party|district/state|promise-keeping|donor alignment|influence|party alignment):\n${compact}`);
  } else {
    if (!profiles.length) {
      return { reply: 'Member profiles are still being generated, so there is nothing to search yet. Please try again in a few minutes.', matches: [], links: [{ label: 'Browse the map', href: '/' }], suggestions: [] };
    }
    const lines = await step('index', `Scanning ${profiles.length} member profiles`, async () => profiles.map((p) => ({
      p, line: [p.id, p.name, p.party, p.chamber, p.districtKey || p.state, p.overallAlignment, p.donorAlignment, influence(p), p.partyAlignment ?? '?',
        (p.tags || []).slice(0, 8).join(','), (p.issues || []).map((i) => `${i.issue}[${VERDICT[i.verdict] || '?'}]`).join(';')].join('|'),
    })));
    let order = 'alphabetical';
    if (wantsInfluence || wantsParty) {
      const byParty = wantsParty && !wantsInfluence;
      await step('rank', byParty ? 'Ranking by party alignment' : 'Ranking by donor influence', async () => {
        lines.sort(byParty ? (a, b) => (a.p.partyAlignment ?? 101) - (b.p.partyAlignment ?? 101) : (a, b) => influence(b.p) - influence(a.p));
      });
      order = byParty ? 'party alignment ascending (most independent first)' : 'donor-influence signal descending (highest first)';
    }
    if (state) sections.push(`The user has the map zoomed to ${state}; prefer members from ${state} when the question is open-ended.`);
    sections.push(`MEMBER INDEX (sorted ${order}). Columns: id|name|party|chamber|district/state|promise-keeping 0-100|donor alignment 0-100|donor-influence signal 0-100 (avg of donor alignment and 100 minus promise-keeping)|party alignment 0-100 (% votes with party majority)|tags|issues with verdict (C=consistent, M=mixed, X=contradictory, I=insufficient data):\n${lines.map((l) => l.line).join('\n')}`);
  }

  const page = member
    ? `The user is on ${possessive(member.name)} page${tab ? ` (${tab} tab)` : ''}. Questions like "her", "him", "they", "this member" refer to ${member.name}. ${tab ? TAB_HINT[tab] : ''} Answer about this member from their data; compare with others from the index when asked.`
    : `The user is on the ${ctx.page === 'chat' ? 'full chat page' : 'home map'}. Help them find and compare members of Congress.`;
  const system = `You are the politicking assistant: you help voters understand members of the U.S. Congress using ONLY the data below (AI analysis of promise-keeping, FEC campaign finance, roll-call votes).\n${page}\n\n${rules()}\n\nDATA:\n${sections.join('\n\n')}`;

  const res = await step('write', 'Writing answer', () => llm({ messages: [{ role: 'system', content: system }, ...messages], schema: CHAT_SCHEMA, name: 'chat', web: false, maxTokens: 1500, timeoutMs: 120_000 }));
  console.log(JSON.stringify({ event: 'chat_cost', model: MODEL, cost: Number(res?.usage?.cost) || 0, tokens: Number(res?.usage?.total_tokens) || 0, memberId: member?.id || null }));
  let parsed;
  try { parsed = parseJsonLoose(res?.content); }
  catch {
    const t = String(res?.content || '').trim();
    if (!t || t.startsWith('{')) throw new Error('chat: model returned unparseable output');
    parsed = { reply: t, matches: [], links: [], suggestions: [] };
  }
  return sanitizeFinal(parsed, { memberIds, indexById });
}

/** Map any failure to a message safe to show users (no provider/model names, no stacks). */
export function userSafeError(e) {
  if (e instanceof HttpError && e.status === 400) return e.message;
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError') return 'The assistant took too long to answer. Please try again.';
  return UNAVAILABLE;
}
