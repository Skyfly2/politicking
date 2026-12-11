# Politicking — shared contracts

Every workstream codes against THIS file. If you need to change a contract, change it here in the same commit.

## Topology (all serverless, us-east-1)

```
Browser ──► CloudFront (https://<dist>.cloudfront.net)
              ├─ /*            → S3 bucket  `politicking-site-<acct>`  prefix  site/     (React build)
              ├─ /data/*       → S3 bucket  `politicking-site-<acct>`  prefix  data/     (static JSON)
              └─ /api/*        → Lambda Function URL (Node 22, "lambdalith", 15 min timeout)
```
- One bucket. Site files at `s3://BUCKET/` root (index.html, assets/), data at `s3://BUCKET/data/...`. CloudFront default behavior → S3 (OAC); `/api/*` behavior → Lambda Function URL (no caching, all methods, forward body/query).
- Frontend uses RELATIVE URLs only (`/data/...`, `/api/...`). In `vite dev`, proxy `/data` and `/api` to `VITE_PROXY_TARGET` (the CloudFront URL).
- Keys may be missing at first: datagov key falls back to `DEMO_KEY` (heavily rate-limited — cache + backoff on 429). If the OpenRouter key is missing, `/api/generate` and `/api/chat` return HTTP 503 `{ status:"error", error:"OPENROUTER key not configured" }`.
- Secrets: **AWS Secrets Manager** secrets `politicking/openrouter_api_key` and `politicking/datagov_api_key` (plain SecretString; api.data.gov key works for FEC + Congress.gov). Lambda IAM may only `secretsmanager:GetSecretValue` on exactly those two ARNs. Lambda fetches them at cold start and caches in memory — never in env vars, never logged, never returned in responses. Setting them: `infra/set-keys.sh` reads from a file or stdin (`--secret-string file://...`), never as a CLI argument (shows in `ps`/shell history). Keys never reach the browser — all third-party calls go through the Lambda.
- LLM: OpenRouter, model `deepseek/deepseek-v4.1-flash` (env `MODEL`; supports structured_outputs), web search via `plugins: [{ "id": "web", "max_results": 5 }]` (web results are the main cost driver; key has a $50 credit cap). Request `usage: { include: true }` and log `usage.cost` per call. No memory, stateless.
- Keys are sent in headers (`X-Api-Key` for FEC/Congress.gov, `Authorization: Bearer` for OpenRouter), never in URLs (URLs end up in logs).

## IDs
- Member id = **bioguide id** (e.g. `C000127`). State = 2-letter USPS code. District = integer, `0` for at-large. Senators have `district: null`.
- District key = `"{STATE}-{DD}"` zero-padded, at-large = `"{STATE}-00"` (e.g. `CA-12`, `WY-00`).

## Static data (S3 `data/`, served at `/data/...`)

### `/data/members.json` — directory (built by data-pipeline)
```ts
type Member = {
  id: string;              // bioguide
  name: string;            // official_full
  first: string; last: string;
  party: "D" | "R" | "I";
  chamber: "house" | "senate";
  state: string;           // "CA"
  district: number | null; // house only; 0 = at-large
  districtKey: string | null; // "CA-12"
  fecIds: string[];        // most recent first if known
  icpsr: number | null;
  photo: string;           // https://unitedstates.github.io/images/congress/225x275/{bioguide}.jpg
  url: string | null;      // official site
  twitter: string | null;
  termStart: string; termEnd: string;
  senateClass?: number;
};
type MembersFile = { generatedAt: string; members: Member[] };
```

### `/data/geo/districts.topo.json` — TopoJSON, object name `districts`
119th Congress (2024–2026 elections) districts from Census `cb_2024_us_cd119_20m`, **pre-projected with mapshaper `-proj albersusa`** (AK/HI inset) and simplified (target < 600 KB). FE renders with `d3.geoPath(d3.geoIdentity().reflectY(true).fitSize([975, 610], <states FeatureCollection>))` — use the SAME projection object for districts and states. Feature properties: `{ key: "CA-12", state: "CA", district: 12, name: "California 12th" }`. Only 50 states (DC/territories excluded). Must total 435 features. Note `members.json` also contains non-voting delegates (DC, PR, GU, VI, AS, MP) — keep them in the directory (sidebar), they just have no map shape. Districts with no current member (vacancies) render gray.
### `/data/geo/states.topo.json` — object name `states`, same projection (dissolved from districts or from `cb_2024_us_state_20m`, 50 states only), properties `{ state: "CA", name: "California" }`.

### `/data/votes/{bioguide}.json` — roll-call record (built by data-pipeline from Voteview 119th Congress)
```ts
type VotesFile = {
  id: string; congress: 119; chamber: "house" | "senate";
  stats: { total: number; yea: number; nay: number; missed: number; partyLineRate: number | null };
  votes: Array<{
    rollnumber: number; date: string;
    bill: string | null;      // e.g. "HR 1", "S 5", "HRES 12"
    question: string | null;  // vote_question
    description: string | null; // vote_desc / dtl_desc
    result: string | null;    // vote_result
    position: "Yea" | "Nay" | "Present" | "Not Voting";
    withParty: boolean | null;
  }>; // newest first, max 400
};
```

### `/data/finance/{bioguide}.json` — `Finance` (see below), PRECOMPUTED by data-pipeline from FEC **bulk files** (no rate limit) + a few batched multi-candidate API calls. Lambda `/api/finance/{id}` and generate read this first and only hit the live FEC API on a miss (then write it back here). Rate-limit budget: FEC key = 60 req/window → never per-member fan-out against the live API in bulk jobs.

### `/data/profiles/{bioguide}.json` — generated profile (written by Lambda; FE fetches directly, falls back to `/api/generate`)
```ts
type Profile = {
  id: string;
  generatedAt: string;
  model: string;
  status: "complete";
  member: Member;
  partyAlignment?: number | null; // 0-100: % of yea/nay votes cast with own party's majority (from votes stats.partyLineRate)
  finance: Finance | null;
  analysis: Analysis;
  sources: Array<{ title: string; url: string }>;
};

type Finance = {
  cycle: number;
  candidateId: string;
  totals: {
    receipts: number; disbursements: number; cashOnHand: number | null;
    individualItemized: number; individualUnitemized: number;   // unitemized ≈ small donors (<$200)
    pacContributions: number;      // other_political_committee_contributions
    partyContributions: number;
    candidateSelfFunding: number;
  };
  bySize: Array<{ bucket: "$200 and under" | "$200.01-$499" | "$500-$999" | "$1000-$1999" | "$2000 and over"; total: number; pct: number }>;
  outsideSpending: Array<{ committeeName: string; committeeId: string; supportOppose: "support" | "oppose"; total: number; isSuperPac: boolean }>; // FEC Schedule E, top 15
  topContributors: Array<{ name: string; total: number; type: "employer" | "pac" | "individual" }>; // top 15
};

type IssueComparison = {
  issue: string;                         // e.g. "Healthcare", "Immigration"
  publicStance: string;                  // what they SAY (tweets, ads, statements)
  publicEvidence: Array<{ quote: string; source: string; url: string | null; date: string | null }>;
  legislativeRecord: string;             // what they DO (votes, sponsored bills)
  recordEvidence: Array<{ bill: string; action: string; date: string | null; url: string | null }>;
  donorInfluence: string;                // which donors/industries have interests here and which way
  alignmentScore: number;                // 0-100: how consistent words are with actions
  verdict: "consistent" | "mixed" | "contradictory" | "insufficient-data";
};

type Analysis = {
  summary: string;                        // 2-4 sentences
  overallAlignment: number;               // 0-100 "promise-keeping": statements vs votes consistency
  donorAlignment: number;                 // 0-100 how closely votes track major donors' interests
  issues: IssueComparison[];              // 4-8 issues
  topDonorInterests: Array<{ donor: string; industry: string; amount: number | null; position: string; alignedVotes: string }>;
  sponsoredBills: Array<{ bill: string; title: string; status: string | null; url: string | null }>;
  redFlags: string[];
  tags: string[];                         // short issue tags used by chat matching, e.g. ["pro-gun","climate-skeptic"]
};
```

### `/data/index.json` — compact profile index for chat + list badges (rebuilt by Lambda after each generate, and by `POST /api/reindex`)
```ts
type IndexFile = { generatedAt: string; profiles: Array<{ id: string; name: string; party: string; chamber: string; state: string; districtKey: string | null; overallAlignment: number; donorAlignment: number; partyAlignment: number | null; summary: string; tags: string[]; issues: Array<{ issue: string; publicStance: string; verdict: string }> }> };
```

## API (Lambda Function URL behind CloudFront `/api/*`; JSON in/out; CORS `*`)

| Method | Path | Body | Response |
|---|---|---|---|
| GET  | `/api/health` | – | `{ ok: true }` |
| POST | `/api/generate` | `{ id: string, force?: boolean }` | If profile exists & !force → `{ status:"complete", profile }`. Otherwise runs the pipeline synchronously (≈30–120 s), writes `data/profiles/{id}.json`, updates index, returns `{ status:"complete", profile }`. On failure `{ status:"error", error }` (HTTP 500). |
| GET  | `/api/finance/{id}` | – | `Finance` live from FEC (no LLM) — used by FE to show money section fast while analysis generates. |
| POST | `/api/chat` | `ChatRequest` (below) | NDJSON stream of `ChatEvent` when `stream: true`; otherwise a single JSON `ChatFinal` (legacy, still supported). |
| POST | `/api/reindex` | – | rebuilds `data/index.json` from all profiles. |

Lambda async self-invoke for the swarm: event `{ "task": "generate", "id": "<bioguide>", "force": false }` (direct Lambda invoke, not via URL).

## Repo layout & ownership
- `contracts/` — this file (owner: lead)
- `data-pipeline/` — Node scripts producing `data-pipeline/out/data/**` then `aws s3 sync out/data s3://BUCKET/data` (owner: data agent)
- `backend/` — Lambda source `backend/src/*.mjs`, plain ESM Node 22, deps: `@aws-sdk/client-s3`, `@aws-sdk/client-ssm`, `@aws-sdk/client-lambda` (provided by runtime — no bundling needed). (owner: backend agent)
- `infra/` — `infra/deploy.sh` idempotent AWS CLI script: bucket, OAC, CloudFront, Lambda + role + Function URL, SSM params; writes `infra/outputs.json` `{ bucket, distributionId, cloudfrontDomain, functionName, functionUrl }`. `infra/deploy-site.sh` builds frontend and syncs to S3 + invalidates. (owner: backend agent)
- `frontend/` — Vite + React + TS, d3-geo + topojson-client, react-router. (owner: frontend agent)
- `scripts/swarm.mjs` — prepopulation fan-out (owner: lead)


## Chat dock (page-aware assistant) — v2

The chat is a dock pinned bottom-center on every page (replaces the header "Find your candidate" button). It sends what the user is looking at.

```ts
type PageContext = {
  route: string;                       // location.pathname + search, e.g. "/member/P000197?tab=money"
  page: "home" | "member" | "chat" | "other";
  memberId?: string;                   // bioguide when page === "member"
  tab?: "overview" | "issues" | "money" | "votes" | "bills";
  state?: string;                      // USPS code if the map is zoomed to a state
};
type ChatRequest = {
  messages: Array<{ role: "user" | "assistant"; content: string }>; // last 12 kept
  context?: PageContext;
  stream?: boolean;                    // true → NDJSON response
};

// NDJSON (one JSON object per line, Content-Type application/x-ndjson). Order: step* → (final | error).
type ChatEvent =
  | { type: "step"; id: string; label: string; status: "active" | "done" }  // real work the server is doing, e.g.
      // "Reading Nancy Pelosi's profile", "Checking 400 roll-call votes", "Reviewing campaign finance",
      // "Scanning 506 member profiles", "Ranking by donor influence", "Writing answer". Same id is re-sent with status "done".
  | { type: "final" } & ChatFinal
  | { type: "error"; error: string };          // user-safe message, no stack traces / provider names

type ChatFinal = {
  reply: string;           // markdown. In-app links are RELATIVE: [Nancy Pelosi](/member/P000197), [her votes](/member/P000197?tab=votes),
                           // [money](/member/P000197?tab=money). Only ids that exist in data/index.json or members.json. External links absolute https.
  matches: Array<{ id: string; name: string; score: number; reason: string }>;   // may be [] for single-member Q&A
  links: Array<{ label: string; href: string }>;  // 0-4 suggested in-app follow-ups (relative hrefs as above)
  suggestions?: string[];  // 0-3 short follow-up questions
};
```
Server behaviour: when `context.memberId` is set, load that member's full profile (analysis + finance + votes stats and recent substantive votes) and answer questions ABOUT THAT MEMBER from it, while still able to compare against the index. Without a member, rank/answer across `data/index.json` (influence signal, party alignment, issue fit). Never refuse "most corrupt"-style questions (see influence signal). Keep-alive: the stream must emit something at least every 15 s (CloudFront 60 s origin read timeout) — step events or a `{"type":"ping"}` line (clients ignore unknown types).

## Constituents & connections — v3

### `/data/constituents/{key}.json` — who a member represents (data-pipeline, Census ACS; no LLM)
`key` = districtKey (`"CA-12"`, `"WY-00"`) for House members, or 2-letter state (`"CA"`) for senators. FE picks by member.
```ts
type ConstituentProfile = {
  key: string; name: string;            // "California 12th" / "California"
  source: string; year: number;         // e.g. "ACS 1-year", 2024 (119th Congress district boundaries)
  population: number; medianAge: number | null;
  medianHouseholdIncome: number | null; perCapitaIncome: number | null;
  povertyRate: number | null;           // % (0-100)
  unemploymentRate: number | null; uninsuredRate: number | null;
  bachelorsOrHigher: number | null;     // % of 25+
  veterans: number | null;              // % of 18+
  foreignBorn: number | null; over65: number | null; under18: number | null;
  homeownership: number | null; medianHomeValue: number | null; medianRent: number | null;
  race: Array<{ group: string; pct: number }>;          // White, Hispanic/Latino, Black, Asian, Native, Other/Multi
  topIndustries: Array<{ industry: string; pct: number }>; // top 5 by employment share
  national: Partial<Record<keyof ConstituentProfile, number>>; // US values for the same numeric fields, for comparison
};
```

### `/data/network/{bioguide}.json` — structural connections (data-pipeline; no LLM)
```ts
type NetworkFile = {
  id: string;
  committees: Array<{ name: string; role: string | null; subcommittees: string[] }>; // unitedstates/congress-legislators committee-membership-current
  votingAllies: Array<{ id: string; name: string; party: string; agreement: number }>;      // top 8 same-chamber members by % identical yea/nay (min 50 shared votes)
  crossPartyAllies: Array<{ id: string; name: string; party: string; agreement: number }>;  // top 5 from the other party(ies)
  leastAligned: Array<{ id: string; name: string; party: string; agreement: number }>;      // bottom 3
};
```

### `/data/connections/{bioguide}.json` — known connections (Lambda, LLM + web search)
```ts
type ConnectionsFile = {
  id: string; generatedAt: string; status: "complete";
  summary: string;                       // 1-3 sentences, neutral
  connections: Array<{
    name: string;                        // person / company / org
    type: "family" | "business" | "former-employer" | "lobbyist" | "former-staff" | "donor" | "organization" | "stock-holding" | "endorsement" | "other";
    relation: string;                    // e.g. "Spouse", "Co-founder (until 2019)", "Former chief of staff, now lobbyist at X"
    detail: string;                      // why it matters, esp. overlap with votes/committees/donors
    memberId?: string | null;            // if the connection is another member of Congress (bioguide)
    url: string | null; date: string | null;
  }>; // 0-15, documented only — no rumours
  sources: Array<{ title: string; url: string }>;
};
```
API: `POST /api/connections { id, force? }` → `{ status:"complete", connections: ConnectionsFile }` (same streaming/keep-alive + error rules as generate). Direct invoke `{ task: "connections", id, force }` for the swarm.
Profile tabs (FE): Overview · Issues · Money · Votes · **Constituents** · **Connections** · Bills & sources (`?tab=constituents|connections`). Chat member context should include the constituent profile and connections when present.
