// Builds out/data/constituents/{key}.json (contract ConstituentProfile) from the Census ACS 1-year
// table-based Summary File (bulk download, no API key). 2025 ACS 1-year uses 119th Congress districts.
import fs from 'node:fs';
import { cached, writeJson, FIPS, districtKey } from './lib/common.mjs';

const YEAR = Number(process.env.ACS_YEAR ?? 2025);
const SF = `https://www2.census.gov/programs-surveys/acs/summary_file/${YEAR}/table-based-SF`;
const TABLES = ['B01003', 'B01002', 'B19013', 'B19301', 'B17001', 'B23025', 'B27010', 'B15003', 'B21001',
  'B05002', 'B01001', 'B25003', 'B25077', 'B25064', 'B03002', 'C24050'];

// GEO_ID -> { key, name } for US, 50 states, 435 districts
const geos = new Map();
const geoLines = fs.readFileSync(await cached(`${SF}/documentation/Geos${YEAR}1YR.txt`, `acs_Geos${YEAR}1YR.txt`), 'utf8').split('\n');
const gh = geoLines[0].split('|');
const gi = (n) => gh.indexOf(n);
const ord = (n) => { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };
let cdVintage = null;
for (const line of geoLines.slice(1)) {
  const f = line.split('|');
  const [sum, comp, st, cd, geoId, name] = [f[gi('SUMLEVEL')], f[gi('COMPONENT')], f[gi('STATE')], f[gi('CDCURR')], f[gi('GEO_ID')], f[gi('NAME')]];
  if (comp !== '00') continue;
  if (sum === '010') geos.set(geoId, { key: 'US', name: 'United States' });
  else if (sum === '040' && FIPS[st]) geos.set(geoId, { key: FIPS[st][0], name: FIPS[st][1] });
  else if (sum === '500' && FIPS[st]) {
    const d = cd === '00' || cd === '98' ? 0 : parseInt(cd, 10);
    geos.set(geoId, { key: districtKey(FIPS[st][0], d), name: `${FIPS[st][1]} ${d === 0 ? 'At-Large' : ord(d)}` });
    cdVintage ??= name.match(/\((\d+)\w* Congress\)/)?.[1];
  }
}
if (cdVintage !== '119') console.warn(`WARNING: ACS ${YEAR} districts are ${cdVintage}th Congress, not 119th`);

// Read estimates: data[geoId][VAR_E001-style "B01001_001"] = number|null
const data = new Map([...geos.keys()].map((g) => [g, {}]));
for (const t of TABLES) {
  const file = await cached(`${SF}/data/1YRData/acsdt1y${YEAR}-${t.toLowerCase()}.dat`, `acs_${YEAR}_${t}.dat`);
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  const hdr = lines[0].split('|');
  for (const line of lines.slice(1)) {
    const f = line.split('|');
    const row = data.get(f[0]);
    if (!row) continue;
    hdr.forEach((h, i) => {
      const m = h.match(/^(\w+)_E(\d+)$/);
      if (!m) return;
      const v = Number(f[i]);
      row[`${m[1]}_${m[2]}`] = Number.isFinite(v) && v > -1e8 && f[i] !== '' ? v : null; // -666666666 etc. = N/A
    });
  }
}

const r1 = (n) => (n == null || !Number.isFinite(n) ? null : Math.round(n * 10) / 10);
const pct = (num, den) => (num == null || !den ? null : r1((num / den) * 100));
const sum = (d, t, lines) => lines.reduce((a, l) => a + (d[`${t}_${String(l).padStart(3, '0')}`] ?? 0), 0);
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const INDUSTRIES = ['Agriculture, forestry, fishing, hunting & mining', 'Construction', 'Manufacturing', 'Wholesale trade', 'Retail trade',
  'Transportation, warehousing & utilities', 'Information', 'Finance, insurance & real estate',
  'Professional, scientific & management services', 'Education, health care & social assistance',
  'Arts, entertainment, recreation & food services', 'Other services', 'Public administration'];

function profile(d) {
  const pop = d.B01003_001 ?? d.B01001_001 ?? 0;
  const race = [
    ['White', d.B03002_003], ['Hispanic/Latino', d.B03002_012], ['Black', d.B03002_004], ['Asian', d.B03002_006],
    ['Native', (d.B03002_005 ?? 0) + (d.B03002_007 ?? 0)], ['Other/Multi', (d.B03002_008 ?? 0) + (d.B03002_009 ?? 0)],
  ].map(([group, n]) => ({ group, pct: pct(n, d.B03002_001) ?? 0 }));
  const indTotal = d.C24050_001;
  const topIndustries = INDUSTRIES.map((industry, i) => ({ industry, pct: pct(d[`C24050_${String(i + 2).padStart(3, '0')}`], indTotal) ?? 0 }))
    .sort((a, b) => b.pct - a.pct).slice(0, 5);
  return {
    population: pop,
    medianAge: d.B01002_001 ?? null,
    medianHouseholdIncome: d.B19013_001 ?? null,
    perCapitaIncome: d.B19301_001 ?? null,
    povertyRate: pct(d.B17001_002, d.B17001_001),
    unemploymentRate: pct(d.B23025_005, d.B23025_003),
    uninsuredRate: pct(sum(d, 'B27010', [17, 33, 50, 66]), d.B27010_001),
    bachelorsOrHigher: pct(sum(d, 'B15003', range(20, 23)), d.B15003_001),
    veterans: pct(d.B21001_002, d.B21001_001),
    foreignBorn: pct(d.B05002_013, d.B05002_001),
    over65: pct(sum(d, 'B01001', [...range(20, 25), ...range(44, 49)]), d.B01001_001),
    under18: pct(sum(d, 'B01001', [...range(3, 6), ...range(27, 30)]), d.B01001_001),
    homeownership: pct(d.B25003_002, d.B25003_001),
    medianHomeValue: d.B25077_001 ?? null,
    medianRent: d.B25064_001 ?? null,
    race,
    topIndustries,
  };
}

const usGeo = [...geos].find(([, g]) => g.key === 'US')[0];
const us = profile(data.get(usGeo));
const national = Object.fromEntries(Object.entries(us).filter(([, v]) => typeof v === 'number'));
const source = `ACS ${YEAR} 1-year estimates (Census table-based Summary File; ${cdVintage}th Congress district boundaries)`;

let nDist = 0, nState = 0;
for (const [geoId, g] of geos) {
  if (g.key === 'US') continue;
  writeJson(`constituents/${g.key}.json`, { key: g.key, name: g.name, source, year: YEAR, ...profile(data.get(geoId)), national });
  if (g.key.includes('-')) nDist++; else nState++;
}
console.log(`constituents/: ${nDist} districts + ${nState} states (ACS ${YEAR} 1-year, ${cdVintage}th Congress CDs)`);
if (nDist !== 435 || nState !== 50) { console.error('ERROR: expected 435 districts and 50 states'); process.exit(1); }
