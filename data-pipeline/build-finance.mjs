// Builds out/data/finance/{bioguide}.json (contract `Finance`) from FEC BULK files,
// plus a small, hard-capped number of batched multi-candidate API calls for bySize.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { cached, CACHE, OUT, parseCsv, writeJson } from './lib/common.mjs';

const BULK = 'https://www.fec.gov/files/bulk-downloads';
const API = 'https://api.open.fec.gov/v1';
// Default 0: rebuild from cached API results only. Set FEC_API_BUDGET=N explicitly to spend live calls.
const API_BUDGET = Number(process.env.FEC_API_BUDGET ?? 0);
const BATCH = 10; // API max 10 candidate_id values per request; 10 x 5 size buckets fits one page
const TOP = 15;
const CYCLES = [2026, 2024, 2022];

const { members } = JSON.parse(fs.readFileSync(path.join(OUT, 'members.json'), 'utf8'));

async function unzipped(url) {
  const zip = await cached(url);
  const dir = path.join(CACHE, 'fec', path.basename(zip, '.zip'));
  if (!fs.existsSync(dir) || !fs.readdirSync(dir).length) {
    fs.mkdirSync(dir, { recursive: true });
    if (spawnSync('unzip', ['-oq', zip, '-d', dir], { stdio: 'inherit' }).status !== 0) throw new Error(`unzip ${zip}`);
  }
  return path.join(dir, fs.readdirSync(dir).find((f) => f.endsWith('.txt')));
}
const readPipe = (file, cols) =>
  fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => {
    const v = l.split('|');
    return Object.fromEntries(cols.map((c, i) => [c, v[i] ?? '']));
  });
const num = (s) => { const n = parseFloat(String(s ?? '').replace(/[$,]/g, '')); return Number.isFinite(n) ? n : 0; };
const round = (n) => Math.round(n * 100) / 100;

// --- Candidate summary (webl) per cycle --------------------------------------------------------
const WEBL = ['CAND_ID', 'CAND_NAME', 'CAND_ICI', 'PTY_CD', 'CAND_PTY_AFFILIATION', 'TTL_RECEIPTS', 'TRANS_FROM_AUTH', 'TTL_DISB',
  'TRANS_TO_AUTH', 'COH_BOP', 'COH_COP', 'CAND_CONTRIB', 'CAND_LOANS', 'OTHER_LOANS', 'CAND_LOAN_REPAY', 'OTHER_LOAN_REPAY',
  'DEBTS_OWED_BY', 'TTL_INDIV_CONTRIB', 'CAND_OFFICE_ST', 'CAND_OFFICE_DISTRICT', 'SPEC_ELECTION', 'PRIM_ELECTION', 'RUN_ELECTION',
  'GEN_ELECTION', 'GEN_ELECTION_PRECENT', 'OTHER_POL_CMTE_CONTRIB', 'POL_PTY_CONTRIB', 'CVG_END_DT', 'INDIV_REFUNDS', 'CMTE_REFUNDS'];
const webl = new Map(); // cycle -> Map(candId -> row)
for (const cy of CYCLES) {
  const yy = String(cy).slice(2);
  const rows = readPipe(await unzipped(`${BULK}/${cy}/webl${yy}.zip`), WEBL);
  webl.set(cy, new Map(rows.map((r) => [r.CAND_ID, r])));
}

// Pick candidate id + cycle: chamber-matching ids first, most recent cycle with a row.
const pick = new Map(); // bioguide -> { candId, cycle, row }
for (const m of members) {
  if (!m.fecIds?.length) continue;
  const prefix = m.chamber === 'house' ? 'H' : 'S';
  const ids = [...m.fecIds.filter((f) => f.startsWith(prefix)), ...m.fecIds.filter((f) => !f.startsWith(prefix))];
  let found = null;
  outer: for (const id of ids) for (const cy of CYCLES) {
    const row = webl.get(cy).get(id);
    if (row) { found = { candId: id, cycle: cy, row }; break outer; }
  }
  pick.set(m.id, found ?? { candId: ids[0], cycle: 2026, row: null });
}
const wanted = new Set([...pick.values()].map((p) => p.candId));

// --- PAC -> candidate contributions (itpas2 2026) ---------------------------------------------
const cmNames = new Map(readPipe(await unzipped(`${BULK}/2026/cm26.zip`), ['CMTE_ID', 'CMTE_NM']).map((r) => [r.CMTE_ID, r.CMTE_NM]));
const PAS2 = ['CMTE_ID', 'AMNDT_IND', 'RPT_TP', 'TRANSACTION_PGI', 'IMAGE_NUM', 'TRANSACTION_TP', 'ENTITY_TP', 'NAME', 'CITY', 'STATE',
  'ZIP_CODE', 'EMPLOYER', 'OCCUPATION', 'TRANSACTION_DT', 'TRANSACTION_AMT', 'OTHER_ID', 'CAND_ID', 'TRAN_ID', 'FILE_NUM', 'MEMO_CD', 'MEMO_TEXT', 'SUB_ID'];
const pacByCand = new Map(); // candId -> Map(cmteId -> total)
for (const r of readPipe(await unzipped(`${BULK}/2026/pas226.zip`), PAS2)) {
  // 24K = direct contribution to candidate committee, 24Z = in-kind. (24E/24A are IEs, covered below.)
  if (!wanted.has(r.CAND_ID) || (r.TRANSACTION_TP !== '24K' && r.TRANSACTION_TP !== '24Z') || r.MEMO_CD === 'X') continue;
  let m = pacByCand.get(r.CAND_ID); if (!m) pacByCand.set(r.CAND_ID, (m = new Map()));
  m.set(r.CMTE_ID, (m.get(r.CMTE_ID) ?? 0) + num(r.TRANSACTION_AMT));
}

// --- Independent expenditures (Schedule E 2026) -----------------------------------------------
const ieRows = parseCsv(fs.readFileSync(await cached(`${BULK}/2026/independent_expenditure_2026.csv`), 'utf8'));
const ieLatest = new Map(); // dedupe amendments: spe_id+tran_id -> row with highest file_num
for (const r of ieRows) {
  if (!wanted.has(r.cand_id)) continue;
  const k = `${r.spe_id}|${r.tran_id}|${r.cand_id}`;
  const prev = ieLatest.get(k);
  if (!prev || num(r.file_num) >= num(prev.file_num)) ieLatest.set(k, r);
}
const ieByCand = new Map(); // candId -> Map(spe_id|S/O -> {name,total})
for (const r of ieLatest.values()) {
  const so = r.sup_opp?.toUpperCase().startsWith('O') ? 'oppose' : 'support';
  let m = ieByCand.get(r.cand_id); if (!m) ieByCand.set(r.cand_id, (m = new Map()));
  const k = `${r.spe_id}|${so}`;
  const e = m.get(k) ?? { committeeName: r.spe_nam, committeeId: r.spe_id, supportOppose: so, total: 0, isSuperPac: r.spe_id.startsWith('C') };
  e.total += num(r.exp_amo);
  m.set(k, e);
}

// --- bySize via batched API (hard budget) -----------------------------------------------------
const SIZE = { 0: '$200 and under', 200: '$200.01-$499', 500: '$500-$999', 1000: '$1000-$1999', 2000: '$2000 and over' };
const bySizeRaw = new Map(); // candId -> Map(bucket -> total)
let apiCalls = 0;
let apiKey = process.env.FEC_API_KEY || '';
if (!apiKey && process.env.SKIP_FEC_API !== '1') {
  try {
    apiKey = execFileSync('aws', ['secretsmanager', 'get-secret-value', '--secret-id', 'politicking/datagov_api_key',
      '--query', 'SecretString', '--output', 'text'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch { console.warn('  no FEC API key available; bySize will be empty'); }
}
const sizeCache = path.join(CACHE, 'fec_by_size.json'); // reuse prior API results across runs (saves the budget)
const prior = fs.existsSync(sizeCache) ? JSON.parse(fs.readFileSync(sizeCache, 'utf8')) : {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function apiGet(url) {
  for (let attempt = 0; attempt <= 2; attempt++) {
    if (apiCalls >= API_BUDGET) throw new Error('budget');
    apiCalls++;
    const res = await fetch(url, { headers: { 'X-Api-Key': apiKey } });
    if (res.status === 429) { console.warn('  429 from FEC, waiting 60s'); await sleep(60_000); continue; }
    if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
    return res.json();
  }
  throw new Error('429 retries exhausted');
}
const byCycle = new Map();
// Senators first (fewest, most-viewed), then House, so a capped budget covers them first.
// Batches are per (chamber, cycle) since the API call takes one cycle; senate groups run first.
const ordered = members.filter((m) => pick.has(m.id)).sort((a, b) => (a.chamber === 'senate' ? 0 : 1) - (b.chamber === 'senate' ? 0 : 1));
for (const mem of ordered) {
  const p = pick.get(mem.id);
  const key = `${p.cycle}:${p.candId}`;
  if (prior[key]) { bySizeRaw.set(p.candId, new Map(Object.entries(prior[key]))); continue; }
  if (!p.row) continue; // no FEC summary row in any cycle -> almost certainly no Schedule A data either
  const g = `${mem.chamber}|${p.cycle}`;
  (byCycle.get(g) ?? byCycle.set(g, []).get(g)).push(p.candId);
}
if (apiKey) {
  try {
    for (const [group, ids] of byCycle) {
      const cycle = Number(group.split('|')[1]);
      for (let i = 0; i < ids.length; i += BATCH) {
        const chunk = ids.slice(i, i + BATCH);
        const qs = new URLSearchParams({ cycle: String(cycle), per_page: '100', election_full: 'false' });
        for (const id of chunk) qs.append('candidate_id', id);
        if (apiCalls) await sleep(1200);
        const data = await apiGet(`${API}/schedules/schedule_a/by_size/by_candidate/?${qs}`);
        for (const id of chunk) prior[`${cycle}:${id}`] = {};
        for (const r of data.results ?? []) {
          const b = SIZE[r.size]; if (!b) continue;
          const o = (prior[`${cycle}:${r.candidate_id}`] ??= {});
          o[b] = (o[b] ?? 0) + num(r.total);
        }
        for (const id of chunk) bySizeRaw.set(id, new Map(Object.entries(prior[`${cycle}:${id}`])));
        if ((data.pagination?.pages ?? 1) > 1) console.warn(`  by_size page overflow for batch starting ${chunk[0]}`);
      }
    }
  } catch (e) {
    console.warn(`  stopped API calls: ${e.message}`);
  }
  fs.writeFileSync(sizeCache, JSON.stringify(prior));
}

// --- Assemble ---------------------------------------------------------------------------------
fs.rmSync(path.join(OUT, 'finance'), { recursive: true, force: true });
const cov = { files: 0, totals: 0, pac: 0, outside: 0, bySize: 0 };
for (const m of members) {
  const p = pick.get(m.id);
  if (!p) continue;
  const r = p.row;
  const sizes = bySizeRaw.get(p.candId);
  const sizeTotal = sizes ? [...sizes.values()].reduce((a, b) => a + b, 0) : 0;
  const bySize = sizes && sizeTotal > 0
    ? Object.values(SIZE).map((bucket) => ({ bucket, total: round(sizes.get(bucket) ?? 0), pct: round(((sizes.get(bucket) ?? 0) / sizeTotal) * 100) }))
    : [];
  const indiv = r ? num(r.TTL_INDIV_CONTRIB) : 0;
  const unitemized = Math.min(indiv, sizes?.get('$200 and under') ?? 0);
  const topContributors = [...(pacByCand.get(p.candId) ?? new Map())]
    .map(([id, total]) => ({ name: cmNames.get(id) ?? id, total: round(total), type: 'pac' }))
    .filter((c) => c.total > 0).sort((a, b) => b.total - a.total).slice(0, TOP);
  const outsideSpending = [...(ieByCand.get(p.candId)?.values() ?? [])]
    .map((e) => ({ ...e, total: round(e.total) })).filter((e) => e.total > 0)
    .sort((a, b) => b.total - a.total).slice(0, TOP);
  const finance = {
    cycle: p.cycle,
    candidateId: p.candId,
    totals: {
      receipts: r ? num(r.TTL_RECEIPTS) : 0,
      disbursements: r ? num(r.TTL_DISB) : 0,
      cashOnHand: r ? num(r.COH_COP) : null,
      individualItemized: round(indiv - unitemized),
      individualUnitemized: round(unitemized),
      pacContributions: r ? num(r.OTHER_POL_CMTE_CONTRIB) : 0,
      partyContributions: r ? num(r.POL_PTY_CONTRIB) : 0,
      candidateSelfFunding: r ? num(r.CAND_CONTRIB) + num(r.CAND_LOANS) : 0,
    },
    bySize,
    outsideSpending,
    topContributors,
  };
  writeJson(`finance/${m.id}.json`, finance);
  cov.files++; if (r) cov.totals++; if (topContributors.length) cov.pac++; if (outsideSpending.length) cov.outside++; if (bySize.length) cov.bySize++;
}
const cycles = {}; for (const p of pick.values()) if (p.row) cycles[p.cycle] = (cycles[p.cycle] ?? 0) + 1;
console.log(`finance/: ${cov.files} files (members with FEC ids: ${pick.size} of ${members.length})`);
console.log(`  totals: ${cov.totals} (by cycle ${JSON.stringify(cycles)}), PAC donors: ${cov.pac}, outside spending: ${cov.outside}, bySize: ${cov.bySize}`);
console.log(`  FEC API calls this run: ${apiCalls} / budget ${API_BUDGET}`);
