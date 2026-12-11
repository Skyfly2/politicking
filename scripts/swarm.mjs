#!/usr/bin/env node
// Prepopulation swarm: fans out profile-generation agents as direct Lambda
// invocations ({task:"generate"}), with bounded concurrency and a hard OpenRouter
// credit floor so we never burn through the user's budget or rate limits.
// FEC data comes from precomputed bulk files (data/finance/*), so the swarm does
// not fan out against the FEC API.
//
// Usage: node scripts/swarm.mjs [--concurrency 8] [--limit 50] [--min-credit 15]
//                               [--chamber senate|house] [--ids A000001,B000002] [--force]
//                               [--task generate|connections]   (connections → data/connections/*)
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFileSync, appendFileSync, mkdtempSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const sh = promisify(execFile);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const args = {};
argv.forEach((a, i) => {
  if (a.startsWith("--")) args[a.slice(2)] = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : true;
});
const CONCURRENCY = Number(args.concurrency ?? 8);
const LIMIT = Number(args.limit ?? Infinity);
const MIN_CREDIT = Number(args["min-credit"] ?? 2); // USD left (min of key cap and account balance) before we stop
const FUNCTION = args.function ?? "politicking-api";
const BUCKET = args.bucket ?? "politicking-site-455993205649";
const LOG = join(ROOT, "scripts", ".swarm-log.jsonl");
const TASK = args.task === "connections" ? "connections" : "generate";
const PREFIX = TASK === "connections" ? "data/connections/" : "data/profiles/";

const aws = async (...a) => (await sh("aws", a, { maxBuffer: 64 << 20 })).stdout;

async function openRouterKey() {
  // Pulled from Secrets Manager into memory only; never printed or written to disk.
  return (await aws("secretsmanager", "get-secret-value", "--secret-id", "politicking/openrouter_api_key", "--query", "SecretString", "--output", "text")).trim();
}
// The spendable amount is the LOWER of the key's own cap and the account balance
// (the key cap is only a ceiling; the account can run dry first).
async function creditRemaining(key) {
  const h = { headers: { Authorization: `Bearer ${key}` } };
  const [k, c] = await Promise.all([
    fetch("https://openrouter.ai/api/v1/key", h).then((r) => r.json()).catch(() => ({})),
    fetch("https://openrouter.ai/api/v1/credits", h).then((r) => r.json()).catch(() => ({})),
  ]);
  const kd = k.data ?? {}, cd = c.data ?? {};
  const keyLeft = kd.limit_remaining ?? (kd.limit != null ? kd.limit - kd.usage : Infinity);
  const acctLeft = cd.total_credits != null ? cd.total_credits - cd.total_usage : Infinity;
  return Math.min(keyLeft, acctLeft);
}

async function existingProfiles() {
  const out = await aws("s3api", "list-objects-v2", "--bucket", BUCKET, "--prefix", PREFIX, "--query", "Contents[].Key", "--output", "json");
  return new Set((JSON.parse(out || "null") ?? []).map((k) => k.split("/").pop().replace(".json", "")));
}

async function loadMembers() {
  const local = join(ROOT, "data-pipeline/out/data/members.json");
  const raw = existsSync(local) ? readFileSync(local, "utf8") : await aws("s3", "cp", `s3://${BUCKET}/data/members.json`, "-");
  return JSON.parse(raw).members;
}

const tmp = mkdtempSync(join(tmpdir(), "swarm-"));
async function generate(id) {
  const out = join(tmp, `${id}.json`);
  const t0 = Date.now();
  try {
    await aws("lambda", "invoke", "--function-name", FUNCTION, "--cli-binary-format", "raw-in-base64-out",
      "--cli-read-timeout", "0", "--payload", JSON.stringify({ task: TASK, id, force: !!args.force }), out);
    let body = JSON.parse(readFileSync(out, "utf8"));
    if (typeof body?.body === "string") body = { ...body, ...JSON.parse(body.body) };
    const ok = body?.status === "complete" && !body?.errorMessage;
    return { id, ok, ms: Date.now() - t0, error: ok ? undefined : String(body?.error ?? body?.errorMessage ?? "unknown").slice(0, 300) };
  } catch (e) {
    return { id, ok: false, ms: Date.now() - t0, error: String(e.stderr || e.message).slice(0, 300) };
  }
}

const key = await openRouterKey();
const members = await loadMembers();
const done = args.force ? new Set() : await existingProfiles();
const queue = members
  .filter((m) => !done.has(m.id))
  .filter((m) => !args.chamber || m.chamber === args.chamber)
  .filter((m) => !args.ids || String(args.ids).split(",").includes(m.id))
  // Senators first (fewest, most searched), then House by state/district.
  .sort((a, b) =>
    a.chamber === b.chamber ? (a.districtKey ?? a.state).localeCompare(b.districtKey ?? b.state) : a.chamber === "senate" ? -1 : 1
  )
  .slice(0, LIMIT);

const startCredit = await creditRemaining(key);
console.log(`swarm[${TASK}]: ${queue.length} to generate (${done.size} already exist), concurrency ${CONCURRENCY}, credit $${Number(startCredit).toFixed(2)} (floor $${MIN_CREDIT})`);
if (startCredit < MIN_CREDIT) {
  console.error("credit below floor; not starting");
  process.exit(1);
}

let ok = 0, fail = 0, stopped = false, sinceCheck = 0;
const failures = [];
async function worker() {
  while (queue.length && !stopped) {
    if (++sinceCheck >= CONCURRENCY) {
      sinceCheck = 0;
      const c = await creditRemaining(key).catch(() => Infinity);
      if (c < MIN_CREDIT) {
        stopped = true;
        console.log(`credit $${c.toFixed(2)} < floor $${MIN_CREDIT}; stopping`);
        break;
      }
    }
    const m = queue.shift();
    const r = await generate(m.id);
    appendFileSync(LOG, JSON.stringify({ ...r, at: new Date().toISOString() }) + "\n");
    if (r.ok) ok++;
    else { fail++; failures.push(r); }
    console.log(`${r.ok ? "✓" : "✗"} ${m.id} ${m.name} (${m.districtKey ?? m.state + "-SEN"}) ${(r.ms / 1000).toFixed(0)}s  [${ok} ok / ${fail} fail / ${queue.length} left]${r.error ? "  " + r.error : ""}`);
  }
}
await Promise.all(Array.from({ length: CONCURRENCY }, worker));

// Rebuild the chat index once at the end (per-generate index merges can race).
try {
  const outputs = JSON.parse(readFileSync(join(ROOT, "infra/outputs.json"), "utf8"));
  const r = await fetch(`${outputs.functionUrl.replace(/\/$/, "")}/api/reindex`, { method: "POST" });
  console.log("reindex:", r.status, (await r.text()).slice(0, 200));
} catch (e) {
  console.log("reindex skipped:", e.message);
}

// Mirror the fresh index into Supabase (public.member_scores) for the home leaderboards.
if (TASK === "generate") {
  try {
    console.log((await sh("node", [join(ROOT, "scripts/sync-supabase.mjs")])).stdout.trim());
  } catch (e) {
    console.log("supabase sync skipped:", String(e.stderr || e.message).slice(0, 200));
  }
}

const endCredit = await creditRemaining(key).catch(() => NaN);
console.log(`done: ${ok} ok, ${fail} failed, spent ≈ $${(startCredit - endCredit).toFixed(2)}, $${Number(endCredit).toFixed(2)} left`);
if (failures.length) console.log("failed ids:", failures.map((f) => f.id).join(","));
