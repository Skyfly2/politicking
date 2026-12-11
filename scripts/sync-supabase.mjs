#!/usr/bin/env node
// Mirror data/index.json into Supabase `public.member_scores` (schema: supabase/schema.sql).
// The secret key is read from AWS Secrets Manager into memory only, never printed.
// Usage: node scripts/sync-supabase.mjs
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const sh = promisify(execFile);
const SUPABASE_URL = "https://nfsptfkumleuhnilcqpy.supabase.co";
const INDEX_URL = "https://d2q701zenwu6tn.cloudfront.net/data/index.json";

const secret = (
  await sh("aws", ["secretsmanager", "get-secret-value", "--secret-id", "politicking/supabase_secret_key", "--query", "SecretString", "--output", "text"])
).stdout.trim();

const index = await (await fetch(INDEX_URL, { headers: { "Cache-Control": "no-cache" } })).json();
const clamp = (v) => (v == null || Number.isNaN(Number(v)) ? null : Math.max(0, Math.min(100, Math.round(Number(v)))));
const rows = index.profiles
  .filter((p) => ["D", "R", "I"].includes(p.party) && ["house", "senate"].includes(p.chamber))
  .map((p) => ({
    id: p.id,
    name: p.name,
    party: p.party,
    chamber: p.chamber,
    state: p.state,
    district_key: p.districtKey ?? null,
    promise_keeping: clamp(p.overallAlignment),
    donor_alignment: clamp(p.donorAlignment),
    party_alignment: clamp(p.partyAlignment),
    tags: Array.isArray(p.tags) ? p.tags.slice(0, 12) : [],
    updated_at: new Date().toISOString(),
  }));

const res = await fetch(`${SUPABASE_URL}/rest/v1/member_scores?on_conflict=id`, {
  method: "POST",
  headers: {
    apikey: secret,
    Authorization: `Bearer ${secret}`,
    "Content-Type": "application/json",
    Prefer: "resolution=merge-duplicates,return=minimal",
  },
  body: JSON.stringify(rows),
});
if (!res.ok) {
  console.error("supabase upsert failed:", res.status, (await res.text()).slice(0, 300));
  process.exit(1);
}
console.log(`synced ${rows.length} members to supabase member_scores`);
