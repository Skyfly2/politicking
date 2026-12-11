// Builds out/data/geo/{districts,states}.topo.json from Census cartographic boundary files.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { cached, CACHE, OUT, ROOT, FIPS } from './lib/common.mjs';

const TIGER = 'https://www2.census.gov/geo/tiger/GENZ2024/shp';
const MAPSHAPER = path.join(ROOT, 'node_modules', '.bin', 'mapshaper');
const SIMPLIFY = process.env.SIMPLIFY ?? '15%';
const GEO = path.join(OUT, 'geo');
fs.mkdirSync(GEO, { recursive: true });

async function shapefile(name) {
  const zip = await cached(`${TIGER}/${name}.zip`);
  const dir = path.join(CACHE, 'shp');
  const shp = path.join(dir, `${name}.shp`);
  if (!fs.existsSync(shp)) {
    fs.mkdirSync(dir, { recursive: true });
    const r = spawnSync('unzip', ['-oq', zip, '-d', dir], { stdio: 'inherit' });
    if (r.status !== 0) throw new Error(`unzip failed for ${zip}`);
  }
  return shp;
}

function mapshaper(args) {
  const r = spawnSync(MAPSHAPER, ['-i', ...args], { stdio: 'inherit' });
  if (r.status !== 0) throw new Error(`mapshaper failed: ${args.join(' ')}`);
}

const fipsJs = JSON.stringify(FIPS);
const keepStates = `(${fipsJs})[STATEFP] !== undefined`;
const ord = `function(n){var s=['th','st','nd','rd'],v=n%100;return n+(s[(v-20)%10]||s[v]||s[0]);}`;

// Districts
const cdShp = await shapefile('cb_2024_us_cd119_20m');
const districtsOut = path.join(GEO, 'districts.topo.json');
mapshaper([
  cdShp,
  '-filter', keepStates,
  '-proj', 'albersusa',
  '-simplify', SIMPLIFY, 'keep-shapes',
  '-each', `var F=${fipsJs}[STATEFP]; var d=(CD119FP==='00'||CD119FP==='98')?0:parseInt(CD119FP,10); var o=(${ord});` +
    `key=F[0]+'-'+(d<10?'0':'')+d; state=F[0]; district=d; name=F[1]+' '+(d===0?'At-Large':o(d));`,
  '-filter-fields', 'key,state,district,name',
  '-rename-layers', 'districts',
  '-o', districtsOut, 'format=topojson', 'quantization=1e5', 'force',
]);

// States
const stShp = await shapefile('cb_2024_us_state_20m');
const statesOut = path.join(GEO, 'states.topo.json');
mapshaper([
  stShp,
  '-filter', keepStates,
  '-proj', 'albersusa',
  '-simplify', SIMPLIFY, 'keep-shapes',
  '-each', `var F=${fipsJs}[STATEFP]; state=F[0]; name=F[1];`,
  '-filter-fields', 'state,name',
  '-rename-layers', 'states',
  '-o', statesOut, 'format=topojson', 'quantization=1e5', 'force',
]);

// Verification
const dt = JSON.parse(fs.readFileSync(districtsOut, 'utf8'));
const st = JSON.parse(fs.readFileSync(statesOut, 'utf8'));
const dGeoms = dt.objects.districts?.geometries ?? [];
const sGeoms = st.objects.states?.geometries ?? [];
const keys = new Set(dGeoms.map((g) => g.properties.key));
const kb = (p) => (fs.statSync(p).size / 1024).toFixed(0) + ' KB';
console.log(`districts.topo.json: ${dGeoms.length} features, ${keys.size} unique keys, ${kb(districtsOut)}`);
console.log(`states.topo.json: ${sGeoms.length} features, ${kb(statesOut)}`);
let ok = dGeoms.length === 435 && keys.size === 435 && sGeoms.length === 50;
if (!ok) console.error('ERROR: expected 435 districts and 50 states');

const { members } = JSON.parse(fs.readFileSync(path.join(OUT, 'members.json'), 'utf8'));
const stateAbbrs = new Set(Object.values(FIPS).map(([a]) => a));
const house = members.filter((m) => m.chamber === 'house' && stateAbbrs.has(m.state));
const mismatches = house.filter((m) => !keys.has(m.districtKey));
const occupied = new Set(house.map((m) => m.districtKey));
const vacant = [...keys].filter((k) => !occupied.has(k)).sort();
console.log(`house members (50 states): ${house.length}; districtKey mismatches: ${mismatches.length}`);
for (const m of mismatches) console.log(`  MISMATCH ${m.id} ${m.name} ${m.districtKey}`);
console.log(`vacant districts (no current member): ${vacant.join(', ') || 'none'}`);
if (mismatches.length) ok = false;
if (!ok) process.exit(1);
