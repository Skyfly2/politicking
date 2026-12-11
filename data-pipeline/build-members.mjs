// Builds out/data/members.json from unitedstates/congress-legislators.
import fs from 'node:fs';
import { cached, writeJson, districtKey } from './lib/common.mjs';

const BASE = 'https://unitedstates.github.io/congress-legislators';
const legislators = JSON.parse(fs.readFileSync(await cached(`${BASE}/legislators-current.json`), 'utf8'));
const social = JSON.parse(fs.readFileSync(await cached(`${BASE}/legislators-social-media.json`), 'utf8'));
const twitterById = new Map(social.map((s) => [s.id.bioguide, s.social?.twitter ?? null]));

const partyCode = (p) => (p === 'Democrat' ? 'D' : p === 'Republican' ? 'R' : 'I');

const members = legislators.map((l) => {
  const t = l.terms[l.terms.length - 1];
  const chamber = t.type === 'sen' ? 'senate' : 'house';
  const district = chamber === 'house' ? (t.district ?? 0) : null;
  const prefix = chamber === 'house' ? 'H' : 'S';
  const fec = l.id.fec ?? [];
  const fecIds = [...fec.filter((f) => f.startsWith(prefix)).reverse(), ...fec.filter((f) => !f.startsWith(prefix)).reverse()];
  const m = {
    id: l.id.bioguide,
    name: l.name.official_full ?? `${l.name.first} ${l.name.last}`,
    first: l.name.first,
    last: l.name.last,
    party: partyCode(t.party),
    chamber,
    state: t.state,
    district,
    districtKey: chamber === 'house' ? districtKey(t.state, district) : null,
    fecIds,
    icpsr: l.id.icpsr ?? null,
    photo: `https://unitedstates.github.io/images/congress/225x275/${l.id.bioguide}.jpg`,
    url: t.url ?? null,
    twitter: twitterById.get(l.id.bioguide) ?? null,
    termStart: t.start,
    termEnd: t.end,
  };
  if (chamber === 'senate' && t.class != null) m.senateClass = t.class;
  return m;
});
members.sort((a, b) => a.state.localeCompare(b.state) || a.chamber.localeCompare(b.chamber) || (a.district ?? 0) - (b.district ?? 0) || a.last.localeCompare(b.last));

writeJson('members.json', { generatedAt: new Date().toISOString(), members });
const sen = members.filter((m) => m.chamber === 'senate').length;
console.log(`members.json: ${members.length} members (${sen} senate, ${members.length - sen} house)`);
