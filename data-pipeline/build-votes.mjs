// Builds out/data/votes/{bioguide}.json from Voteview 119th Congress CSVs.
import fs from 'node:fs';
import path from 'node:path';
import { cached, parseCsv, writeJson, OUT } from './lib/common.mjs';

const VV = 'https://voteview.com/static/data/out';
const MAX_VOTES = 400;
const { members } = JSON.parse(fs.readFileSync(path.join(OUT, 'members.json'), 'utf8'));

const position = (c) => (c >= 1 && c <= 3 ? 'Yea' : c >= 4 && c <= 6 ? 'Nay' : c === 7 || c === 8 ? 'Present' : 'Not Voting');
// Party group for party-line computation. Independents (328 etc.) caucus with Democrats in the 119th.
const partyGroup = (code) => (code === 200 ? 'R' : 'D');

function normalizeBill(b) {
  if (!b) return null;
  const m = b.trim().toUpperCase().match(/^([A-Z.]+?)\s*(\d+)$/);
  return m ? `${m[1].replace(/\./g, '')} ${m[2]}` : b.trim();
}

fs.rmSync(path.join(OUT, 'votes'), { recursive: true, force: true });
let files = 0;
for (const [prefix, chamber] of [['H', 'house'], ['S', 'senate']]) {
  const read = async (kind) => parseCsv(fs.readFileSync(await cached(`${VV}/${kind}/${prefix}119_${kind}.csv`), 'utf8'));
  const [rollcalls, votes, vvMembers] = [await read('rollcalls'), await read('votes'), await read('members')];

  // icpsr -> { bioguide, party }
  const icpsrInfo = new Map();
  for (const m of vvMembers) if (m.chamber !== 'President') icpsrInfo.set(+m.icpsr, { bioguide: m.bioguide_id || null, party: +m.party_code });
  const byBioguide = new Map(members.filter((m) => m.chamber === chamber).map((m) => [m.id, m]));
  const icpsrToBioguide = new Map();
  for (const [icpsr, info] of icpsrInfo) if (info.bioguide) icpsrToBioguide.set(icpsr, info.bioguide);
  for (const m of byBioguide.values()) if (m.icpsr != null && !icpsrToBioguide.has(m.icpsr)) icpsrToBioguide.set(m.icpsr, m.id);

  const rc = new Map(rollcalls.map((r) => [+r.rollnumber, r]));
  // Party majority position per rollcall: tally[roll][group] = {yea, nay}
  const tally = new Map();
  const byMember = new Map(); // bioguide -> [{roll, pos}]
  for (const v of votes) {
    const roll = +v.rollnumber, icpsr = +v.icpsr, pos = position(+v.cast_code);
    const party = icpsrInfo.get(icpsr)?.party;
    if (party != null && (pos === 'Yea' || pos === 'Nay')) {
      const g = partyGroup(party);
      let t = tally.get(roll); if (!t) tally.set(roll, (t = {}));
      t[g] ??= { Yea: 0, Nay: 0 };
      t[g][pos]++;
    }
    const bg = icpsrToBioguide.get(icpsr);
    if (!bg || !byBioguide.has(bg)) continue;
    let arr = byMember.get(bg); if (!arr) byMember.set(bg, (arr = []));
    arr.push({ roll, pos, icpsr });
  }
  const partyPos = (roll, g) => {
    const t = tally.get(roll)?.[g];
    if (!t || t.Yea === t.Nay) return null;
    return t.Yea > t.Nay ? 'Yea' : 'Nay';
  };

  for (const m of byBioguide.values()) {
    const g = m.party === 'R' ? 'R' : 'D';
    const recs = (byMember.get(m.id) ?? []).sort((a, b) => b.roll - a.roll);
    let yea = 0, nay = 0, missed = 0, pl = 0, plDen = 0;
    const out = recs.map(({ roll, pos }) => {
      const r = rc.get(roll) ?? {};
      let withParty = null;
      if (pos === 'Yea') yea++; else if (pos === 'Nay') nay++; else if (pos === 'Not Voting') missed++;
      if (pos === 'Yea' || pos === 'Nay') {
        const pp = partyPos(roll, g);
        if (pp) { withParty = pp === pos; plDen++; if (withParty) pl++; }
      }
      return {
        rollnumber: roll,
        date: r.date ?? null,
        bill: normalizeBill(r.bill_number),
        question: r.vote_question || null,
        description: r.vote_desc || r.dtl_desc || null,
        result: r.vote_result || null,
        position: pos,
        withParty,
      };
    });
    writeJson(`votes/${m.id}.json`, {
      id: m.id, congress: 119, chamber,
      stats: { total: recs.length, yea, nay, missed, partyLineRate: plDen ? Math.round((pl / plDen) * 1000) / 1000 : null },
      votes: out.slice(0, MAX_VOTES),
    });
    files++;
  }
  console.log(`${chamber}: ${rollcalls.length} rollcalls, ${votes.length} vote rows, ${byBioguide.size} members, ${[...byBioguide.keys()].filter((k) => !byMember.has(k)).length} with no votes`);
}
console.log(`votes/: ${files} files`);
