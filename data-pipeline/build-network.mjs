// Builds out/data/network/{bioguide}.json (contract NetworkFile): committees + roll-call voting agreement.
import fs from 'node:fs';
import path from 'node:path';
import { cached, parseCsv, writeJson, OUT } from './lib/common.mjs';

const CL = 'https://unitedstates.github.io/congress-legislators';
const VV = 'https://voteview.com/static/data/out';
const MIN_SHARED = 50;
const { members } = JSON.parse(fs.readFileSync(path.join(OUT, 'members.json'), 'utf8'));
const byId = new Map(members.map((m) => [m.id, m]));

// --- Committees ---------------------------------------------------------------------------------
const membership = JSON.parse(fs.readFileSync(await cached(`${CL}/committee-membership-current.json`), 'utf8'));
const committees = JSON.parse(fs.readFileSync(await cached(`${CL}/committees-current.json`), 'utf8'));
const names = new Map(); // thomas id -> { name, parent? }
for (const c of committees) {
  names.set(c.thomas_id, { name: c.name });
  for (const s of c.subcommittees ?? []) names.set(c.thomas_id + s.thomas_id, { name: s.name, parent: c.thomas_id });
}
const memberCommittees = new Map(); // bioguide -> Map(parentId -> {name, role, subcommittees[]})
for (const [cid, list] of Object.entries(membership)) {
  const info = names.get(cid);
  if (!info) continue;
  const parentId = info.parent ?? cid;
  for (const x of list) {
    if (!byId.has(x.bioguide)) continue;
    let mc = memberCommittees.get(x.bioguide); if (!mc) memberCommittees.set(x.bioguide, (mc = new Map()));
    let e = mc.get(parentId);
    if (!e) mc.set(parentId, (e = { name: names.get(parentId)?.name ?? parentId, role: null, subcommittees: [], _rank: 999 }));
    if (info.parent) e.subcommittees.push(x.title ? `${info.name} (${x.title})` : info.name);
    else { e.role = x.title ?? null; e._rank = x.rank ?? 999; }
  }
}

// --- Voting agreement -------------------------------------------------------------------------
const agreement = new Map(); // bioguide -> [{id, agreement, shared}]
for (const [prefix, chamber] of [['H', 'house'], ['S', 'senate']]) {
  const read = async (kind) => parseCsv(fs.readFileSync(await cached(`${VV}/${kind}/${prefix}119_${kind}.csv`), 'utf8'));
  const [rollcalls, votes, vvMembers] = [await read('rollcalls'), await read('votes'), await read('members')];
  const chamberMembers = members.filter((m) => m.chamber === chamber);
  const inChamber = new Set(chamberMembers.map((m) => m.id));
  const icpsrToBg = new Map();
  for (const m of vvMembers) if (m.bioguide_id) icpsrToBg.set(+m.icpsr, m.bioguide_id);
  for (const m of chamberMembers) if (m.icpsr != null && !icpsrToBg.has(m.icpsr)) icpsrToBg.set(m.icpsr, m.id);

  const nRoll = Math.max(...rollcalls.map((r) => +r.rollnumber)) + 1;
  const vec = new Map(); // bioguide -> Int8Array (1 yea, -1 nay, 0 other)
  for (const v of votes) {
    const bg = icpsrToBg.get(+v.icpsr);
    if (!bg || !inChamber.has(bg)) continue;
    const c = +v.cast_code;
    const val = c >= 1 && c <= 3 ? 1 : c >= 4 && c <= 6 ? -1 : 0;
    if (!val) continue;
    let a = vec.get(bg); if (!a) vec.set(bg, (a = new Int8Array(nRoll)));
    a[+v.rollnumber] = val;
  }
  const ids = [...vec.keys()];
  for (const id of ids) agreement.set(id, []);
  for (let i = 0; i < ids.length; i++) {
    const a = vec.get(ids[i]);
    for (let j = i + 1; j < ids.length; j++) {
      const b = vec.get(ids[j]);
      let shared = 0, same = 0;
      for (let k = 0; k < nRoll; k++) {
        const x = a[k], y = b[k];
        if (x && y) { shared++; if (x === y) same++; }
      }
      if (shared < MIN_SHARED) continue;
      const pct = Math.round((same / shared) * 1000) / 10;
      agreement.get(ids[i]).push({ id: ids[j], agreement: pct, shared });
      agreement.get(ids[j]).push({ id: ids[i], agreement: pct, shared });
    }
  }
  console.log(`${chamber}: ${ids.length} members with yea/nay votes`);
}

// Independents caucus with Democrats in the 119th, so party blocs are R vs non-R for "cross-party".
// Non-voting delegates only vote in Committee of the Whole, so they skew agreement lists; never list them as peers.
const DELEGATE_STATES = new Set(['DC', 'PR', 'GU', 'VI', 'AS', 'MP']);
const bloc = (p) => (p === 'R' ? 'R' : 'D');
const peer = ({ id, agreement: a }) => { const m = byId.get(id); return { id, name: m.name, party: m.party, agreement: a }; };

fs.rmSync(path.join(OUT, 'network'), { recursive: true, force: true });
let n = 0, withCommittees = 0, withAllies = 0;
for (const m of members) {
  const list = (agreement.get(m.id) ?? []).filter((x) => !DELEGATE_STATES.has(byId.get(x.id).state)).sort((a, b) => b.agreement - a.agreement || b.shared - a.shared);
  const comms = [...(memberCommittees.get(m.id)?.values() ?? [])]
    .sort((a, b) => (a.role ? 0 : 1) - (b.role ? 0 : 1) || a.name.localeCompare(b.name))
    .map(({ _rank, ...c }) => c);
  const file = {
    id: m.id,
    committees: comms,
    votingAllies: list.slice(0, 8).map(peer),
    crossPartyAllies: list.filter((x) => bloc(byId.get(x.id).party) !== bloc(m.party)).slice(0, 5).map(peer),
    leastAligned: list.slice(-3).reverse().map(peer),
  };
  writeJson(`network/${m.id}.json`, file);
  n++; if (comms.length) withCommittees++; if (file.votingAllies.length) withAllies++;
}
console.log(`network/: ${n} files, ${withCommittees} with committees, ${withAllies} with voting allies`);
