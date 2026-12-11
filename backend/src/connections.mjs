// Known connections (contract v3): one OpenRouter call with web search -> data/connections/{id}.json.
import { MODEL, ID_RE, HttpError, getJson, putJson, exists, getMember, getMembers } from './lib.mjs';
import { callOpenRouter, parseJsonLoose } from './agent.mjs';

const S = { type: 'string' };
const NS = { type: ['string', 'null'] };
const obj = (properties) => ({ type: 'object', additionalProperties: false, required: Object.keys(properties), properties });
const arr = (items) => ({ type: 'array', items });

export const CONNECTION_TYPES = ['family', 'business', 'former-employer', 'lobbyist', 'former-staff', 'donor', 'organization', 'stock-holding', 'endorsement', 'other'];

export const CONNECTIONS_SCHEMA = obj({
  summary: S,
  connections: arr(obj({
    name: S,
    type: { type: 'string', enum: CONNECTION_TYPES },
    relation: S,
    detail: S,
    memberId: NS,
    url: NS,
    date: NS,
  })),
});

const SYSTEM = `You are a careful, strictly non-partisan accountability researcher.
Task: for ONE member of the U.S. Congress, list their DOCUMENTED known connections, using web search plus the data provided.

Look for:
- family members in politics, lobbying or government contracting;
- business interests, companies they founded or own, and former employers;
- former staff who became lobbyists (and who they lobby for);
- notable stock holdings or trades (periodic transaction reports) in industries their committees oversee;
- leadership PAC and joint fundraising committee ties, and major donors where documented;
- major endorsements and organizations (unions, advocacy groups, caucuses they lead).

For each connection: name (person/company/org), type, relation (short, e.g. "Spouse", "Co-founder (until 2019)", "Former chief of staff, now lobbyist at X"), and detail = 1-2 sentences on WHY IT MATTERS: concrete overlap with their committees, votes, sponsored bills or donors (from the data provided). If the connection is another current member of Congress, put their bioguide id in memberId if you know it, else null. url = a real page you found that documents it (news, official disclosure, OpenSecrets, Wikipedia), else null. date = YYYY or YYYY-MM-DD when relevant, else null.

Quality bar:
- Prefer people, companies and organizations documented by a source over restating the FEC list. Use the web results plus well-established, widely reported public facts (e.g. a spouse's disclosed stock trades, the name of the member's leadership PAC); if you have no specific page for a fact, set url null rather than guessing one.
- FEC money: at most 3 entries in total that come from the contribution / outside-spending lists (type "donor", or "organization" if it is a union or advocacy group), and only large or notable givers/spenders whose interests overlap the member's committees, votes or bills. Never list routine PAC checks (a $5,000-or-less PAC contribution is routine).
- Do NOT list other members of Congress just for voting together or sharing party leadership (the app already shows voting allies and committees). Include another member only for a documented personal, family, business, staff or fundraising tie (e.g. a joint fundraising committee).
- If committees are "not available in data", do not claim the member has no committees. The summary must describe only the connections you list.

Rules: documented facts only - no rumours, speculation or insinuation; a connection is not evidence of wrongdoing, so describe it neutrally. Apply identical standards regardless of party. Never invent people, companies, trades or URLs. Return 0-15 connections, most significant first, one entry per person/organization (merge details); return fewer rather than padding with weak ones. summary: 1-3 neutral sentences on the overall picture. Output ONLY the JSON object.`;

const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .replace(/\b(rep|sen|senator|representative|jr|sr|ii|iii|iv|hon|dr)\b\.?/g, ' ').replace(/"[^"]*"/g, ' ')
  .replace(/[^a-z\s-]/g, ' ').replace(/\s+/g, ' ').trim();

/** Match a person's name to a current member (exact full name, else unique first+last / last+first-initial). */
export function resolveMemberId(name, members, selfId) {
  const n = norm(name);
  if (!n) return null;
  const toks = n.split(' ');
  const first = toks[0], last = toks.at(-1);
  const cands = [];
  for (const m of members.values()) {
    if (m.id === selfId) continue;
    const full = norm(m.name);
    if (full === n) return m.id;
    const ml = norm(m.last).split(' ').at(-1), mf = norm(m.first);
    if (ml === last && (mf === first || full.split(' ')[0] === first)) cands.push(m.id);
    else if (ml === last && toks.length >= 2 && first.length === 1 && mf.startsWith(first)) cands.push(m.id);
  }
  return cands.length === 1 ? cands[0] : null;
}

const money = (n) => (n == null ? '?' : `$${Math.round(Number(n)).toLocaleString('en-US')}`);

function context({ member: m, profile, network, finance }) {
  const where = m.chamber === 'senate' ? `Senator from ${m.state}` : `Representative for ${m.districtKey || m.state}`;
  const a = profile?.analysis;
  const lines = [
    `MEMBER: ${m.name} (${m.party}), ${where}. Bioguide ${m.id}. Term ${m.termStart} to ${m.termEnd}. Twitter/X: ${m.twitter ? '@' + m.twitter : 'unknown'}. Website: ${m.url || 'unknown'}.`,
    `\nCOMMITTEES: ${network?.committees?.length ? network.committees.map((c) => `${c.name}${c.role ? ` (${c.role})` : ''}${c.subcommittees?.length ? ` [subcommittees: ${c.subcommittees.join('; ')}]` : ''}`).join(' | ') : network ? 'none in current committee-membership data (common for party leaders); do not comment on it' : 'not available in data (do not infer that there are none)'}`,
  ];
  if (finance) {
    lines.push(`\nTOP CONTRIBUTORS (FEC, cycle ${finance.cycle}): ${(finance.topContributors || []).map((c) => `${c.name} (${c.type}) ${money(c.total)}`).join('; ') || 'none'}`);
    lines.push(`OUTSIDE SPENDING: ${(finance.outsideSpending || []).slice(0, 10).map((o) => `${o.committeeName} ${o.supportOppose} ${money(o.total)}`).join('; ') || 'none'}`);
  } else lines.push('\nFEC FINANCE: not available.');
  if (a) {
    lines.push(`\nPROFILE SUMMARY: ${a.summary}`);
    lines.push(`ISSUES: ${(a.issues || []).map((i) => `${i.issue} [${i.verdict}]: ${String(i.publicStance || '').slice(0, 160)}`).join(' | ')}`);
    lines.push(`TOP DONOR INTERESTS: ${(a.topDonorInterests || []).map((d) => `${d.donor} (${d.industry}): ${d.position}`).join('; ') || 'none'}`);
    lines.push(`SPONSORED BILLS: ${(a.sponsoredBills || []).slice(0, 10).map((b) => `${b.bill} ${b.title}`).join('; ') || 'none'}`);
  }
  if (network?.votingAllies?.length) lines.push(`\nCLOSEST VOTING ALLIES: ${network.votingAllies.map((x) => `${x.name} (${x.party}, ${x.id}) ${x.agreement}%`).join('; ')}`);
  return lines.join('\n');
}

export async function generateConnections(id, force = false, { llm = callOpenRouter, save = putJson } = {}) {
  if (!ID_RE.test(id || '')) throw new HttpError(400, 'invalid id');
  const key = `data/connections/${id}.json`;
  if (!force && (await exists(key))) return { status: 'complete', connections: await getJson(key) };
  const member = await getMember(id);
  if (!member) throw new HttpError(404, `member ${id} not found`);
  const [profile, network, members] = await Promise.all([
    getJson(`data/profiles/${id}.json`).catch(() => null),
    getJson(`data/network/${id}.json`).catch(() => null),
    getMembers(),
  ]);
  const finance = profile?.finance || (await getJson(`data/finance/${id}.json`).catch(() => null));
  // The web plugin searches on the last user message, so end with a short, targeted research request.
  const st = member.chamber === 'senate' ? `Senator, ${member.state}` : `Rep., ${member.districtKey || member.state}`;
  const messages = [
    { role: 'system', content: SYSTEM },
    { role: 'user', content: context({ member, profile, network, finance }) },
    { role: 'user', content: `Research ${member.name} (${member.party}, ${st}): spouse and family in politics or lobbying, business interests and former employers, stock trades, former staff now lobbyists, leadership PAC, major endorsements and organizations. Return the JSON.` },
  ];

  let cost = 0, tokens = 0, res, parsed;
  const logCost = (ok) => console.log(JSON.stringify({ event: 'connections_cost', id, model: MODEL, cost, tokens, ok }));
  const add = (r) => { cost += Number(r.usage?.cost) || 0; tokens += Number(r.usage?.total_tokens) || 0; };
  try {
    res = await llm({ messages, schema: CONNECTIONS_SCHEMA, name: 'connections', web: true, maxTokens: 3000, timeoutMs: 300_000 });
    add(res);
    try { parsed = parseJsonLoose(res.content); }
    catch (e) {
      console.warn('connections parse failed, retrying once without web', e.message);
      const prev = res.annotations || [];
      res = await llm({ messages, schema: CONNECTIONS_SCHEMA, name: 'connections', web: false, maxTokens: 3000, timeoutMs: 300_000 });
      add(res);
      res.annotations = [...prev, ...(res.annotations || [])];
      parsed = parseJsonLoose(res.content);
    }
  } catch (e) { logCost(false); throw e; }
  logCost(true);

  const httpUrl = (u) => (typeof u === 'string' && /^https?:\/\/\S+$/.test(u.trim()) ? u.trim() : null);
  const connections = (Array.isArray(parsed?.connections) ? parsed.connections : []).slice(0, 15).map((c) => {
    // Trust the name match; accept the model's id only if that member's last name is in the name.
    const given = String(c?.memberId || '').toUpperCase();
    const gm = given !== id ? members.get(given) : null;
    const memberId = resolveMemberId(c?.name, members, id)
      || (gm && norm(c?.name).includes(norm(gm.last).split(' ').at(-1)) ? given : null);
    return {
      name: String(c?.name || '').slice(0, 200),
      type: CONNECTION_TYPES.includes(c?.type) ? c.type : 'other',
      relation: String(c?.relation || '').slice(0, 200),
      detail: String(c?.detail || '').slice(0, 800),
      memberId: memberId || null,
      url: httpUrl(c?.url),
      date: c?.date ? String(c.date).slice(0, 20) : null,
    };
  }).filter((c, i, all) => c.name && all.findIndex((x) => norm(x.name) === norm(c.name)) === i);

  const seen = new Map();
  const src = (url, title) => {
    const u = httpUrl(url);
    if (!u || seen.has(u)) return;
    let t = title; if (!t) { try { t = new URL(u).hostname; } catch { t = u; } }
    seen.set(u, { title: String(t).slice(0, 200), url: u });
  };
  for (const an of res.annotations || []) if (an.type === 'url_citation') src(an.url_citation?.url, an.url_citation?.title);
  for (const c of connections) src(c.url, c.name);

  const file = { id, generatedAt: new Date().toISOString(), model: MODEL, status: 'complete', summary: String(parsed?.summary || ''), connections, sources: [...seen.values()].slice(0, 40) };
  await save(key, file, 60);
  return { status: 'complete', connections: file };
}
