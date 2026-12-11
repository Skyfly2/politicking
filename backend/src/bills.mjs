// Sponsored legislation from Congress.gov (key via X-Api-Key header). Failure => [].
import { getDataGovKey } from './lib.mjs';

const TYPE_SLUG = {
  HR: 'house-bill', S: 'senate-bill', HRES: 'house-resolution', SRES: 'senate-resolution',
  HJRES: 'house-joint-resolution', SJRES: 'senate-joint-resolution',
  HCONRES: 'house-concurrent-resolution', SCONRES: 'senate-concurrent-resolution',
};
const ordinal = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;

/** "HR 1234" -> congress.gov URL (119th by default). */
export function billUrl(bill, congress = 119) {
  const m = String(bill || '').toUpperCase().replace(/\./g, '').match(/^(HCONRES|SCONRES|HJRES|SJRES|HRES|SRES|HR|S)\s*(\d+)$/);
  return m ? `https://www.congress.gov/bill/${ordinal(congress)}-congress/${TYPE_SLUG[m[1]]}/${m[2]}` : null;
}

export async function getSponsoredBills(bioguide) {
  try {
    const key = await getDataGovKey();
    const r = await fetch(`https://api.congress.gov/v3/member/${bioguide}/sponsored-legislation?limit=25&format=json`, {
      headers: { 'X-Api-Key': key, accept: 'application/json' }, signal: AbortSignal.timeout(20_000),
    });
    if (!r.ok) { console.warn('congress.gov HTTP', r.status); return []; }
    const j = await r.json();
    return (j.sponsoredLegislation || [])
      .filter((b) => b.type && b.number && b.title)
      .map((b) => {
        const type = String(b.type).toUpperCase();
        const slug = TYPE_SLUG[type];
        return {
          bill: `${type} ${b.number}`,
          title: b.title,
          status: b.latestAction?.text || null,
          url: slug && b.congress ? `https://www.congress.gov/bill/${ordinal(b.congress)}-congress/${slug}/${b.number}` : null,
          date: b.introducedDate || b.latestAction?.actionDate || null,
        };
      });
  } catch (e) {
    console.warn('bills failed', bioguide, e.message);
    return [];
  }
}
