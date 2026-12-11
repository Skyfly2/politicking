// Finance: read precomputed data/finance/{id}.json first; on a miss, call the live FEC API
// with a hard budget of 6 requests (key sent via X-Api-Key header), then write the result back.
// 429 => stop and return whatever we have (never loop on retries).
import { getJson, putJson, getMember, getDataGovKey } from './lib.mjs';

const FEC = 'https://api.open.fec.gov/v1';

class RateLimited extends Error {}

function fecClient(apiKey) {
  let calls = 0;
  let limited = false;
  return async function fec(path, params = {}) {
    if (limited) throw new RateLimited('rate limited');
    if (calls >= 6) throw new Error('FEC call budget exhausted');
    calls++;
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => [k, String(v)]));
    const r = await fetch(`${FEC}${path}?${qs}`, { headers: { 'X-Api-Key': apiKey, accept: 'application/json' }, signal: AbortSignal.timeout(25_000) });
    if (r.status === 429) { limited = true; throw new RateLimited('FEC 429'); }
    if (!r.ok) throw new Error(`FEC ${path} HTTP ${r.status}`);
    return r.json();
  };
}

const n = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : Number(x) || 0);
const SIZE_BUCKETS = { 0: '$200 and under', 200: '$200.01-$499', 500: '$500-$999', 1000: '$1000-$1999', 2000: '$2000 and over' };
const JUNK_EMPLOYER = /^(N\/?A|NONE|NOT EMPLOYED|RETIRED|SELF[- ]?EMPLOYED|SELF|INFORMATION REQUESTED.*|REQUESTED|UNEMPLOYED|HOMEMAKER|NULL|-+|\s*)$/i;

function isSuperPacName(name = '', type) {
  if (type === 'O' || type === 'U' || type === 'V' || type === 'W') return true;
  return /\b(PAC|FUND|ACTION|VICTORY|SUPER)\b/i.test(name);
}

/** Live FEC computation. fecIds most-recent-first. Never throws; returns null if no candidate data. */
export async function computeFinanceLive(fecIds, apiKey) {
  if (!fecIds?.length) return null;
  const fec = fecClient(apiKey);
  const candidateId = fecIds[0];
  let tot;
  try {
    const t = await fec(`/candidate/${candidateId}/totals/`, { sort: '-cycle', per_page: 5, election_full: false });
    tot = (t.results || []).find((r) => n(r.receipts) > 0) || (t.results || [])[0];
  } catch (e) {
    console.warn('finance totals failed', candidateId, e.message);
    return null;
  }
  if (!tot) return null;
  const cycle = n(tot.cycle);

  const safe = (p) => p.catch((e) => { console.warn('finance part failed', e.message); return null; });
  const committeeP = safe(fec(`/candidate/${candidateId}/committees/`, { designation: 'P', cycle }));
  const [bySizeR, schedER, committees] = await Promise.all([
    safe(fec('/schedules/schedule_a/by_size/by_candidate/', { candidate_id: candidateId, cycle, per_page: 20 })),
    safe(fec('/schedules/schedule_e/by_candidate/', { candidate_id: candidateId, cycle, per_page: 100, sort: '-total' })),
    committeeP,
  ]);
  const committeeId = committees?.results?.[0]?.committee_id;
  const [byEmpR, pacR] = committeeId
    ? await Promise.all([
        safe(fec('/schedules/schedule_a/by_employer/', { committee_id: committeeId, cycle, sort: '-total', per_page: 20 })),
        safe(fec('/schedules/schedule_a/', { committee_id: committeeId, two_year_transaction_period: cycle, contributor_type: 'committee', sort: '-contribution_receipt_amount', per_page: 50 })),
      ])
    : [null, null];

  // bySize
  const sizeTotals = {};
  for (const r of bySizeR?.results || []) {
    const b = SIZE_BUCKETS[r.size];
    if (b) sizeTotals[b] = (sizeTotals[b] || 0) + n(r.total);
  }
  const sizeSum = Object.values(sizeTotals).reduce((a, b) => a + b, 0);
  const bySize = Object.values(SIZE_BUCKETS).filter((b) => b in sizeTotals)
    .map((bucket) => ({ bucket, total: Math.round(sizeTotals[bucket]), pct: sizeSum ? Math.round((sizeTotals[bucket] / sizeSum) * 1000) / 10 : 0 }));

  // outside spending
  const os = new Map();
  for (const r of schedER?.results || []) {
    const so = r.support_oppose_indicator === 'O' ? 'oppose' : 'support';
    const k = `${r.committee_id}|${so}`;
    const cur = os.get(k) || { committeeName: r.committee_name || r.committee_id, committeeId: r.committee_id, supportOppose: so, total: 0, isSuperPac: isSuperPacName(r.committee_name, r.committee_type) };
    cur.total += n(r.total);
    os.set(k, cur);
  }
  const outsideSpending = [...os.values()].sort((a, b) => b.total - a.total).slice(0, 15).map((o) => ({ ...o, total: Math.round(o.total) }));

  // top contributors
  const employers = (byEmpR?.results || []).filter((r) => r.employer && !JUNK_EMPLOYER.test(r.employer.trim()))
    .slice(0, 10).map((r) => ({ name: r.employer, total: Math.round(n(r.total)), type: 'employer' }));
  const pacs = new Map();
  for (const r of pacR?.results || []) {
    const name = (r.contributor_name || '').trim();
    if (!name || /ACTBLUE|WINRED|VICTORY|JOINT FUNDRAIS/i.test(name)) continue; // conduits / JFC transfers
    if (r.entity_type && !['PAC', 'COM', 'PTY', 'CCM'].includes(r.entity_type)) continue; // skip vendor refunds etc.
    pacs.set(name, (pacs.get(name) || 0) + n(r.contribution_receipt_amount));
  }
  const pacList = [...pacs].map(([name, total]) => ({ name, total: Math.round(total), type: 'pac' }));
  const topContributors = [...employers, ...pacList].sort((a, b) => b.total - a.total).slice(0, 15);

  return {
    cycle,
    candidateId,
    totals: {
      receipts: n(tot.receipts),
      disbursements: n(tot.disbursements),
      cashOnHand: tot.last_cash_on_hand_end_period == null ? null : n(tot.last_cash_on_hand_end_period),
      individualItemized: n(tot.individual_itemized_contributions),
      individualUnitemized: n(tot.individual_unitemized_contributions),
      pacContributions: n(tot.other_political_committee_contributions),
      partyContributions: n(tot.political_party_committee_contributions),
      candidateSelfFunding: n(tot.candidate_contribution),
    },
    bySize,
    outsideSpending,
    topContributors,
  };
}

const memo = new Map(); // id -> { at, finance }

/** Finance for a member: memory -> S3 precomputed -> live FEC (written back). Returns null if unavailable. */
export async function getFinance(id, { member } = {}) {
  const m = memo.get(id);
  if (m && Date.now() - m.at < 10 * 60_000) return m.finance;
  let finance = null;
  try { finance = await getJson(`data/finance/${id}.json`); } catch (e) { console.warn('finance s3 read failed', id, e.name); }
  if (!finance) {
    member = member || (await getMember(id));
    if (!member) return null;
    finance = await computeFinanceLive(member.fecIds, await getDataGovKey());
    if (finance) await putJson(`data/finance/${id}.json`, finance, 300).catch((e) => console.warn('finance write failed', e.name));
  }
  if (finance) memo.set(id, { at: Date.now(), finance });
  return finance;
}
