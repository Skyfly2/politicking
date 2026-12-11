import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { generateProfile, getConnections, getConstituents, getFinance, getNetwork, getProfile, getVotes, prefetchIntent } from "../api";
import { STATE_NAMES, DELEGATE_STATES, fmtMoney, partyName, useDirectory } from "../store";
import { GenArt } from "../brand/Loaders";
import EmptyState from "../brand/EmptyState";
import Portrait from "../brand/Portrait";
// Share cards (canvas renderer + panel) live in their own lazy chunk.
const loadSharePanel = () => import("../share/SharePanel");
const SharePanel = lazy(loadSharePanel);
import type { Analysis, ConnectionsFile, ConstituentProfile, Finance, IssueComparison, Member, NetworkFile, NetworkPeer, Profile, Verdict, VotesFile } from "../types";

// ---------- async helper bound to a member id ----------
type St<T> = { status: "loading" } | { status: "ok"; data: T } | { status: "error"; error: string };
function usePromise<T>(fn: () => Promise<T>, deps: unknown[]): [St<T>, () => void] {
  const [state, setState] = useState<St<T>>({ status: "loading" });
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    let live = true;
    setState({ status: "loading" });
    fn().then(
      (data) => live && setState({ status: "ok", data }),
      (e: Error) => live && setState({ status: "error", error: e.message || String(e) }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce]);
  return [state, () => setNonce((n) => n + 1)];
}

// ---------- small visual primitives ----------
function partyPct(r: number | null | undefined): number | null {
  return r == null ? null : Math.round(r <= 1 ? r * 100 : r);
}
function Score({ label, value, hint, neutral }: { label: string; value: number | null | undefined; hint: string; neutral?: boolean }) {
  const v = value == null ? null : Math.max(0, Math.min(100, Math.round(value)));
  const tone = v == null ? "na" : neutral ? "neutral" : v >= 70 ? "good" : v >= 40 ? "mid" : "bad";
  return (
    <div className={`score tone-${tone}`}>
      <div className="score-label">{label}</div>
      <div className="score-fig" aria-label={v == null ? `${label}: no score` : `${label}: ${v} out of 100`}>
        <span className="score-v">{v ?? "—"}</span>
        <span className="score-of">/100</span>
      </div>
      <div className="score-hint">{hint}</div>
    </div>
  );
}

const VERDICT_LABEL: Record<Verdict, string> = {
  consistent: "Consistent",
  mixed: "Mixed",
  contradictory: "Contradictory",
  "insufficient-data": "Not enough data",
};
function VerdictStamp({ v }: { v: Verdict }) {
  return <span className={`verdict v-${v}`}>{VERDICT_LABEL[v] ?? v}</span>;
}
function Bar({ pct, tone }: { pct: number; tone?: string }) {
  return (
    <div className="bar">
      <div className={`bar-fill ${tone ?? ""}`} style={{ transform: `scaleX(${Math.max(0, Math.min(100, pct)) / 100})` }} />
    </div>
  );
}
function Ext({ href, children }: { href: string | null | undefined; children: React.ReactNode }) {
  return href ? (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  ) : (
    <>{children}</>
  );
}
function Skel({ h = 16, w = "100%", n = 1 }: { h?: number; w?: string; n?: number }) {
  return (
    <>
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="skel" style={{ height: h, width: i === n - 1 && n > 1 ? "65%" : w, marginBottom: 8 }} />
      ))}
    </>
  );
}
function Section({ id, title, aside, children }: { id: string; title: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="psec" id={id}>
      <div className="psec-head">
        <h2>{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

// ---------- header ----------
function Header({ m, share }: { m: Member; share?: { open: boolean; toggle: () => void; ref: React.RefObject<HTMLButtonElement> } }) {
  const where =
    m.chamber === "senate"
      ? `U.S. Senator · ${STATE_NAMES[m.state] ?? m.state}`
      : DELEGATE_STATES.has(m.state)
        ? `Delegate · ${STATE_NAMES[m.state] ?? m.state}`
        : `U.S. Representative · ${STATE_NAMES[m.state] ?? m.state} ${m.district === 0 ? "At-large" : `District ${m.district}`}`;
  return (
    <header className={`phead party-${m.party}`}>
      <Portrait className="phead-photo" member={m} width={124} height={152} />
      <div className="phead-main">
        <div className="phead-kicker">
          <span className={`pmark p-${m.party}`}>{partyName(m.party)}</span>
          {m.districtKey && m.chamber === "house" && <span>{m.districtKey}</span>}
          {m.senateClass && <span>Class {m.senateClass}</span>}
        </div>
        <h1>{m.name}</h1>
        <div className="phead-where">{where}</div>
        <div className="phead-links">
          {share && (
            <button
              type="button"
              ref={share.ref}
              className="share-btn"
              onClick={share.toggle}
              onPointerEnter={() => void loadSharePanel()}
              onFocus={() => void loadSharePanel()}
              aria-expanded={share.open}
              aria-haspopup="dialog"
              aria-label={`Share ${m.name}: download an image for social media`}
            >
              <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
                <path d="M8 10.5V1.8M4.6 5 8 1.6 11.4 5M2.5 9v5h11V9" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square" />
              </svg>
              Share
            </button>
          )}
          {m.url && (
            <a href={m.url} target="_blank" rel="noreferrer">
              Official site ↗
            </a>
          )}
          {m.twitter && (
            <a href={`https://x.com/${m.twitter}`} target="_blank" rel="noreferrer">
              @{m.twitter} ↗
            </a>
          )}
          {m.fecIds[0] && (
            <a href={`https://www.fec.gov/data/candidate/${m.fecIds[0]}/`} target="_blank" rel="noreferrer">
              Campaign filings ↗
            </a>
          )}
          <a href={`https://www.congress.gov/member/${m.id}`} target="_blank" rel="noreferrer">
            Congress.gov ↗
          </a>
          <span className="muted">
            Term {m.termStart?.slice(0, 4)}–{m.termEnd?.slice(0, 4)}
          </span>
        </div>
      </div>
    </header>
  );
}

// ---------- analysis ----------
const STATUS_LINES = [
  "Searching public statements…",
  "Reading recent posts and press releases…",
  "Scanning campaign ads…",
  "Following the money…",
  "Tracing PAC and super PAC money…",
  "Cross-referencing votes…",
  "Matching sponsored bills to stated positions…",
  "Weighing donor interests…",
  "Scoring promise-keeping…",
  "Writing it up…",
];
function Generating({ started }: { started: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);
  const secs = Math.floor((now - started) / 1000);
  const idx = Math.min(STATUS_LINES.length - 1, Math.floor(secs / 9));
  // asymptotic progress toward ~95% over ~2 minutes
  const pct = Math.min(95, 100 * (1 - Math.exp(-secs / 45)));
  return (
    <div className="gen card">
      <div className="gen-art">
        <GenArt />
      </div>
      <div className="gen-top">
        <div>
          <div className="gen-title">Generating analysis</div>
          <div className="gen-line" key={idx}>
            {STATUS_LINES[idx]}
          </div>
        </div>
        <div className="gen-time">{secs}s</div>
      </div>
      <Bar pct={pct} tone="accent" />
      <div className="gen-foot">This takes about a minute. Money and votes are ready below.</div>
    </div>
  );
}

function IssueCard({ it }: { it: IssueComparison }) {
  return (
    <article className={`issue vb-${it.verdict}`}>
      <header className="issue-head">
        <h3>{it.issue}</h3>
        <VerdictStamp v={it.verdict} />
        <div className="issue-score">
          <span className="issue-n">{Math.round(it.alignmentScore)}</span>
          <span className="col-k">alignment</span>
        </div>
      </header>
      <div className="issue-cols">
        <div className="issue-col">
          <div className="col-k">Public stance</div>
          <p>{it.publicStance}</p>
          {it.publicEvidence?.length > 0 && (
            <ul className="evid">
              {it.publicEvidence.map((e, i) => (
                <li key={i}>
                  <blockquote>“{e.quote}”</blockquote>
                  <div className="evid-src">
                    <Ext href={e.url}>{e.source}</Ext>
                    {e.date && <span> · {e.date}</span>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="issue-col do">
          <div className="col-k">Voting record</div>
          <p>{it.legislativeRecord}</p>
          {it.recordEvidence?.length > 0 && (
            <ul className="evid rec">
              {it.recordEvidence.map((e, i) => (
                <li key={i}>
                  <span className="bill-tag">
                    <Ext href={e.url}>{e.bill}</Ext>
                  </span>{" "}
                  {e.action}
                  {e.date && <span className="muted"> · {e.date}</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      {it.donorInfluence && (
        <div className="donor-line">
          <span className="col-k">Donor influence</span> {it.donorInfluence}
        </div>
      )}
    </article>
  );
}

function AnalysisView({ a, party, onRegen }: { a: Analysis; party: number | null; onRegen: () => void }) {
  return (
    <>
      <Section
        id="overview"
        title="Overview"
        aside={
          <button className="btn ghost sm" onClick={onRegen} title="Re-run the analysis">
            Refresh analysis
          </button>
        }
      >
        <div className="scores">
          <Score label="Promise-keeping" value={a.overallAlignment} hint="How consistent public statements are with votes & bills" />
          <Score label="Donor alignment" value={a.donorAlignment} hint="How closely votes track major donors' interests" />
          <Score label="Party alignment" value={party} neutral hint="Share of votes cast with their party's majority" />
        </div>
        <div className={`ov-grid ${a.redFlags?.length ? "" : "solo"}`}>
          <div className="ov-main">
            <p className="summary">{a.summary}</p>
            {a.tags?.length > 0 && (
              <p className="tags">
                <span className="col-k">Filed under</span>
                {a.tags.join(" · ")}
              </p>
            )}
          </div>
          {a.redFlags?.length > 0 && (
            <aside className="flags">
              <h3>Red flags</h3>
              <ul>
                {a.redFlags.map((f, i) => (
                  <li key={i}>{f}</li>
                ))}
              </ul>
            </aside>
          )}
        </div>
      </Section>
      <Section id="issues" title="Issue by issue">
        <div className="issues">
          {a.issues?.map((it) => <IssueCard key={it.issue} it={it} />)}
        </div>
      </Section>
    </>
  );
}

// ---------- money ----------
function Money({ f, a }: { f: Finance | null; a: Analysis | null }) {
  if (!f) return <div className="card muted">No campaign finance filings found.</div>;
  const t = f.totals;
  const parts = [
    { k: "Small donors (<$200)", v: t.individualUnitemized, c: "c1" },
    { k: "Large individual", v: t.individualItemized, c: "c2" },
    { k: "PACs", v: t.pacContributions, c: "c3" },
    { k: "Party", v: t.partyContributions, c: "c4" },
    { k: "Self-funding", v: t.candidateSelfFunding, c: "c5" },
  ];
  const sum = parts.reduce((s, p) => s + Math.max(0, p.v || 0), 0) || 1;
  const maxBucket = Math.max(1, ...f.bySize.map((b) => b.pct));
  const maxOut = Math.max(1, ...f.outsideSpending.map((o) => o.total));
  return (
    <div className="money">
      <div className="kpis">
        <div className="kpi">
          <div className="kpi-v">{fmtMoney(t.receipts)}</div>
          <div className="kpi-k">Raised ({f.cycle})</div>
        </div>
        <div className="kpi">
          <div className="kpi-v">{fmtMoney(t.disbursements)}</div>
          <div className="kpi-k">Spent</div>
        </div>
        <div className="kpi">
          <div className="kpi-v">{fmtMoney(t.cashOnHand)}</div>
          <div className="kpi-k">Cash on hand</div>
        </div>
        <div className="kpi">
          <div className="kpi-v">{Math.round((t.individualUnitemized / sum) * 100)}%</div>
          <div className="kpi-k">From small donors</div>
        </div>
      </div>

      <div className="card">
        <div className="col-k">Where the money comes from</div>
        <div className="stack" role="img" aria-label="Funding sources">
          {parts.map((p) =>
            p.v > 0 ? <div key={p.k} className={`stack-seg ${p.c}`} style={{ flexGrow: p.v }} title={`${p.k}: ${fmtMoney(p.v)}`} /> : null,
          )}
        </div>
        <div className="stack-legend">
          {parts.map((p) => (
            <span key={p.k}>
              <i className={`sw ${p.c}`} />
              {p.k} <b>{fmtMoney(p.v)}</b> <span className="muted">{Math.round((p.v / sum) * 100)}%</span>
            </span>
          ))}
        </div>
      </div>

      <div className="money-grid">
        {f.bySize.length > 0 && (
          <div className="card">
            <div className="col-k">Itemized donations by size</div>
            {f.bySize.map((b) => (
              <div className="hrow" key={b.bucket}>
                <span className="hrow-k">{b.bucket}</span>
                <div className="hbar">
                  <div style={{ transform: `scaleX(${b.pct / maxBucket})` }} />
                </div>
                <span className="hrow-v">
                  {Math.round(b.pct)}% <span className="muted">{fmtMoney(b.total)}</span>
                </span>
              </div>
            ))}
          </div>
        )}
        {f.topContributors.length > 0 && (
          <div className="card">
            <div className="col-k">Top contributors</div>
            <table className="tbl compact">
              <tbody>
                {f.topContributors.slice(0, 10).map((c, i) => (
                  <tr key={i}>
                    <td>{c.name}</td>
                    <td>
                      <span className={`type t-${c.type}`}>{c.type}</span>
                    </td>
                    <td className="num">{fmtMoney(c.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {f.outsideSpending.length > 0 && (
        <div className="card">
          <div className="col-k">Outside spending (independent expenditures)</div>
          <table className="tbl">
            <tbody>
              {f.outsideSpending.map((o) => (
                <tr key={o.committeeId + o.supportOppose}>
                  <td>
                    <a href={`https://www.fec.gov/data/committee/${o.committeeId}/`} target="_blank" rel="noreferrer">
                      {o.committeeName}
                    </a>{" "}
                    {o.isSuperPac && <span className="badge">Super PAC</span>}
                  </td>
                  <td>
                    <span className={`so so-${o.supportOppose}`}>{o.supportOppose === "support" ? "Supports" : "Opposes"}</span>
                  </td>
                  <td className="w-bar">
                    <div className="hbar thin">
                      <div className={o.supportOppose === "support" ? "sup" : "opp"} style={{ transform: `scaleX(${o.total / maxOut})` }} />
                    </div>
                  </td>
                  <td className="num">{fmtMoney(o.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {a && a.topDonorInterests?.length > 0 && (
        <div className="card">
          <div className="col-k">What top donors want — and how they vote</div>
          <div className="interests">
            {a.topDonorInterests.map((d, i) => (
              <div className="interest" key={i}>
                <div className="interest-top">
                  <b>{d.donor}</b>
                  <span className="tag">{d.industry}</span>
                  {d.amount != null && <span className="muted">{fmtMoney(d.amount)}</span>}
                </div>
                <div>{d.position}</div>
                <div className="muted">{d.alignedVotes}</div>
              </div>
            ))}
          </div>
        </div>
      )}
      <div className="muted tiny">
        <a href={`https://www.fec.gov/data/candidate/${f.candidateId}/`} target="_blank" rel="noreferrer">
          View FEC filings ↗
        </a>
      </div>
    </div>
  );
}

// ---------- votes ----------
type VF = "all" | "Yea" | "Nay" | "Not Voting" | "against";
function Votes({ v }: { v: VotesFile }) {
  const [filter, setFilter] = useState<VF>("all");
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(50);
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return v.votes.filter((x) => {
      if (filter === "against" ? x.withParty !== false : filter !== "all" && x.position !== filter) return false;
      if (needle && !`${x.bill ?? ""} ${x.question ?? ""} ${x.description ?? ""}`.toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [v, filter, q]);
  const s = v.stats;
  return (
    <>
      <div className="kpis">
        <div className="kpi">
          <div className="kpi-v">{s.total}</div>
          <div className="kpi-k">Roll calls</div>
        </div>
        <div className="kpi">
          <div className="kpi-v">
            {s.yea}/{s.nay}
          </div>
          <div className="kpi-k">Yea / Nay</div>
        </div>
        <div className="kpi">
          <div className="kpi-v">{s.missed}</div>
          <div className="kpi-k">Missed ({s.total ? ((s.missed / s.total) * 100).toFixed(1) : 0}%)</div>
        </div>
        <div className="kpi">
          <div className="kpi-v">{s.partyLineRate == null ? "—" : `${Math.round(s.partyLineRate * (s.partyLineRate <= 1 ? 100 : 1))}%`}</div>
          <div className="kpi-k">With party</div>
        </div>
      </div>
      <div className="vbar">
        <div className="seg sm">
          {(["all", "Yea", "Nay", "Not Voting", "against"] as VF[]).map((k) => (
            <button key={k} className={filter === k ? "on" : ""} onClick={() => setFilter(k)}>
              {k === "all" ? "All" : k === "against" ? "Broke w/ party" : k}
            </button>
          ))}
        </div>
        <input className="input" placeholder="Filter by bill or subject…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="tbl-wrap">
        <table className="tbl votes">
          <thead>
            <tr>
              <th>Date</th>
              <th>Bill</th>
              <th>Question</th>
              <th>Vote</th>
              <th>Party</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, limit).map((x) => (
              <tr key={x.rollnumber}>
                <td className="nowrap muted">{x.date}</td>
                <td className="nowrap">{x.bill ?? "—"}</td>
                <td>
                  <div>{x.description || x.question || "—"}</div>
                  {x.description && x.question && (
                    <div className="muted tiny">
                      {x.question}
                      {x.result ? ` · ${x.result}` : ""}
                    </div>
                  )}
                </td>
                <td>
                  <span className={`pos pos-${x.position.replace(" ", "")}`}>{x.position}</span>
                </td>
                <td>
                  {x.withParty == null ? (
                    <span className="muted">—</span>
                  ) : x.withParty ? (
                    <span className="wp yes">With</span>
                  ) : (
                    <span className="wp no">Against</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && <div className="muted pad">No votes match.</div>}
      </div>
      {rows.length > limit && (
        <button className="btn ghost more" onClick={() => setLimit((l) => l + 100)}>
          Show more ({rows.length - limit} remaining)
        </button>
      )}
    </>
  );
}

// ---------- constituents ----------
function NotYet({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="card">
      <EmptyState kind="notfound" title={title} compact>
        <p className="muted">{children}</p>
      </EmptyState>
    </div>
  );
}

const pct1 = (v: number) => `${v.toFixed(v >= 10 ? 0 : 1)}%`;
type FigKind = "pct" | "money" | "years" | "count";
function fmtFig(v: number, kind: FigKind) {
  if (kind === "pct") return pct1(v);
  if (kind === "money") return fmtMoney(v);
  if (kind === "years") return v.toFixed(1);
  return v.toLocaleString("en-US");
}
function delta(v: number, us: number | undefined, kind: FigKind): string | null {
  if (us == null || !Number.isFinite(us) || us === 0) return null;
  if (kind === "pct") {
    const d = v - us;
    return Math.abs(d) < 0.05 ? "Same as U.S." : `${d > 0 ? "+" : "−"}${Math.abs(d).toFixed(1)} pts vs U.S.`;
  }
  if (kind === "years") {
    const d = v - us;
    return Math.abs(d) < 0.05 ? "Same as U.S." : `${d > 0 ? "+" : "−"}${Math.abs(d).toFixed(1)} yrs vs U.S.`;
  }
  const r = Math.round(((v - us) / us) * 100);
  return r === 0 ? "Same as U.S." : `${r > 0 ? "+" : "−"}${Math.abs(r)}% vs U.S.`;
}

function Constituents({ c }: { c: ConstituentProfile }) {
  const figs: Array<{ k: keyof ConstituentProfile; label: string; kind: FigKind }> = [
    { k: "population", label: "Population", kind: "count" },
    { k: "medianHouseholdIncome", label: "Median household income", kind: "money" },
    { k: "povertyRate", label: "In poverty", kind: "pct" },
    { k: "uninsuredRate", label: "Uninsured", kind: "pct" },
    { k: "bachelorsOrHigher", label: "Bachelor's degree or higher", kind: "pct" },
    { k: "veterans", label: "Veterans (of adults)", kind: "pct" },
    { k: "medianAge", label: "Median age", kind: "years" },
    { k: "unemploymentRate", label: "Unemployed", kind: "pct" },
  ];
  const shown = figs.filter((f) => typeof c[f.k] === "number");
  const race = [...(c.race ?? [])].filter((r) => r.pct > 0).sort((a, b) => b.pct - a.pct);
  const raceSum = race.reduce((s, r) => s + r.pct, 0) || 1;
  const maxInd = Math.max(1, ...(c.topIndustries ?? []).map((i) => i.pct));
  const swatch = ["c1", "c2", "c3", "c4", "c5", "c4"];
  return (
    <div className="money">
      <p className="muted tiny">
        {c.name} · U.S. Census Bureau estimates, {c.year}
      </p>
      <div className="kpis">
        {shown.map((f) => {
          const v = c[f.k] as number;
          const d = f.k === "population" ? null : delta(v, c.national?.[f.k as string], f.kind);
          return (
            <div className="kpi" key={f.k}>
              <div className="kpi-v">{fmtFig(v, f.kind)}</div>
              <div className="kpi-k">{f.label}</div>
              {d && <div className="muted tiny">{d}</div>}
            </div>
          );
        })}
      </div>

      {race.length > 0 && (
        <div className="card">
          <div className="col-k">Race &amp; ethnicity</div>
          <div className="stack" role="img" aria-label="Race and ethnicity">
            {race.map((r, i) => (
              <div key={r.group} className={`stack-seg ${swatch[i] ?? "c5"}`} style={{ flexGrow: r.pct }} title={`${r.group}: ${pct1(r.pct)}`} />
            ))}
          </div>
          <div className="stack-legend">
            {race.map((r, i) => (
              <span key={r.group}>
                <i className={`sw ${swatch[i] ?? "c5"}`} />
                {r.group} <b>{pct1((r.pct / raceSum) * 100)}</b>
              </span>
            ))}
          </div>
        </div>
      )}

      {c.topIndustries?.length > 0 && (
        <div className="card">
          <div className="col-k">Top industries by employment</div>
          {c.topIndustries.map((i) => (
            <div className="hrow" key={i.industry}>
              <span className="hrow-k">{i.industry}</span>
              <div className="hbar">
                <div style={{ transform: `scaleX(${i.pct / maxInd})` }} />
              </div>
              <span className="hrow-v">{pct1(i.pct)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------- connections ----------
function PeerLink({ id, name }: { id: string; name: string }) {
  return (
    <Link to={`/member/${id}`} onPointerEnter={() => prefetchIntent(id)} onPointerLeave={() => prefetchIntent(null)} onFocus={() => prefetchIntent(id)}>
      {name}
    </Link>
  );
}
function PeerTable({ title, rows }: { title: string; rows: NetworkPeer[] }) {
  if (!rows?.length) return null;
  return (
    <div className="card">
      <div className="col-k">{title}</div>
      <table className="tbl compact">
        <tbody>
          {rows.map((p) => (
            <tr key={p.id}>
              <td>
                <PeerLink id={p.id} name={p.name} />
              </td>
              <td>
                <span className={`t-${p.party}`}>{p.party}</span>
              </td>
              <td className="num">{Math.round(p.agreement <= 1 ? p.agreement * 100 : p.agreement)}% agree</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const CONN_LABEL: Record<string, string> = {
  family: "Family",
  business: "Business",
  "former-employer": "Former employers",
  lobbyist: "Lobbyists",
  "former-staff": "Former staff",
  donor: "Donors",
  organization: "Organizations",
  "stock-holding": "Stock holdings",
  endorsement: "Endorsements",
  other: "Other",
};

function Network({ n }: { n: NetworkFile }) {
  return (
    <>
      {n.committees?.length > 0 && (
        <div className="card">
          <div className="col-k">Committees</div>
          <ul className="bills">
            {n.committees.map((c) => (
              <li key={c.name}>
                <span className="bill-tag">{c.role || "Member"}</span>
                <span>{c.name}</span>
                {c.subcommittees?.length > 0 && <span className="muted tiny">{c.subcommittees.join(" · ")}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="money-grid">
        <PeerTable title="Votes most like them" rows={n.votingAllies} />
        <PeerTable title="Allies across the aisle" rows={n.crossPartyAllies} />
        <PeerTable title="Votes least like them" rows={n.leastAligned} />
      </div>
    </>
  );
}

function Known({ k }: { k: ConnectionsFile }) {
  const groups = new Map<string, ConnectionsFile["connections"]>();
  for (const c of k.connections ?? []) {
    const g = groups.get(c.type) ?? [];
    g.push(c);
    groups.set(c.type, g);
  }
  return (
    <>
      {k.summary && <p>{k.summary}</p>}
      {groups.size === 0 && <p className="muted">No documented connections found.</p>}
      {[...groups.entries()].map(([type, items]) => (
        <div className="card" key={type}>
          <div className="col-k">{CONN_LABEL[type] ?? type}</div>
          <div className="interests">
            {items.map((c, i) => (
              <div className="interest" key={i}>
                <div className="interest-top">
                  <b>{c.memberId ? <PeerLink id={c.memberId} name={c.name} /> : c.name}</b>
                  <span className="muted">{c.relation}</span>
                </div>
                <div>{c.detail}</div>
                {(c.url || c.date) && (
                  <div className="muted tiny">
                    {c.url && (
                      <a href={c.url} target="_blank" rel="noreferrer">
                        Source ↗
                      </a>
                    )}
                    {c.url && c.date && " · "}
                    {c.date}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      ))}
      {k.sources?.length > 0 && (
        <div className="card">
          <div className="col-k">Sources</div>
          <ol className="sources">
            {k.sources.map((s, i) => (
              <li key={i}>
                <a href={s.url} target="_blank" rel="noreferrer">
                  {s.title || s.url}
                </a>
              </li>
            ))}
          </ol>
        </div>
      )}
    </>
  );
}

function Connections({ net, known }: { net: St<NetworkFile | null>; known: St<ConnectionsFile | null> }) {
  if (net.status === "loading" || known.status === "loading")
    return (
      <div className="card">
        <Skel h={20} n={6} />
      </div>
    );
  const n = net.status === "ok" ? net.data : null;
  const k = known.status === "ok" ? known.data : null;
  if (!n && !k)
    return (
      <NotYet title="Connections are still being mapped.">
        Committee seats, voting allies and documented ties for this member aren’t on the record yet. Check back soon.
      </NotYet>
    );
  return (
    <div className="money">
      {k && <Known k={k} />}
      {n && <Network n={n} />}
    </div>
  );
}

// ---------- page ----------
export default function ProfilePage() {
  const { id = "" } = useParams();
  // keyed so every piece of per-member state resets cleanly on navigation
  return <MemberProfile key={id} id={id} />;
}

const TABS = [
  { id: "overview", label: "Overview" },
  { id: "issues", label: "Issues" },
  { id: "money", label: "Money" },
  { id: "votes", label: "Votes" },
  { id: "constituents", label: "Constituents" },
  { id: "connections", label: "Connections" },
  { id: "bills", label: "Bills & sources" },
] as const;
type TabId = (typeof TABS)[number]["id"];

function MemberProfile({ id }: { id: string }) {
  const [params, setParams] = useSearchParams();
  const tabParam = params.get("tab");
  const tab: TabId = TABS.some((t) => t.id === tabParam) ? (tabParam as TabId) : "overview";
  const navAnchor = useRef<HTMLDivElement>(null);
  const selectTab = (t: TabId) => {
    setParams(t === "overview" ? {} : { tab: t }, { replace: true });
    // If the sticky tab bar is pinned, jump back so the new tab starts at its top.
    const el = navAnchor.current;
    if (el && el.getBoundingClientRect().top < 0) window.scrollTo({ top: el.offsetTop, behavior: "instant" as ScrollBehavior });
  };
  const { data: dir } = useDirectory();
  const [profileSt, reloadProfile] = usePromise(() => getProfile(id), [id]);
  const [financeSt, reloadFinance] = usePromise(() => getFinance(id), [id]);
  const [votesSt] = usePromise(() => getVotes(id), [id]);
  const [networkSt] = usePromise(() => getNetwork(id), [id]);
  const [knownSt] = usePromise(() => getConnections(id), [id]);
  const [gen, setGen] = useState<{ state: "idle" } | { state: "running"; started: number } | { state: "error"; error: string }>({
    state: "idle",
  });
  const [generated, setGenerated] = useState<Profile | null>(null);

  useEffect(() => {
    document.querySelector(".main")?.scrollTo({ top: 0 });
  }, []);

  const run = (force = false) => {
    const started = Date.now();
    setGen({ state: "running", started });
    generateProfile(id, force).then((r) => {
      if (r.status === "complete") {
        setGenerated(r.profile);
        setGen({ state: "idle" });
        if (force) reloadProfile();
      } else setGen({ state: "error", error: r.error });
    });
  };

  // Auto-generate when the static profile is missing.
  const missing = profileSt.status === "ok" && profileSt.data === null;
  useEffect(() => {
    if (missing && !generated && gen.state === "idle") run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [missing, id]);

  const profile = generated ?? (profileSt.status === "ok" ? profileSt.data : null);
  const member: Member | null = dir?.byId.get(id) ?? profile?.member ?? null;
  const cKey = member ? (member.chamber === "senate" ? member.state : member.districtKey ?? member.state) : null;
  const [constSt] = usePromise(() => (cKey ? getConstituents(cKey) : new Promise<null>(() => {})), [cKey]);
  const finance = financeSt.status === "ok" && financeSt.data ? financeSt.data : profile?.finance ?? null;
  const partyAlignment = partyPct(votesSt.status === "ok" ? votesSt.data?.stats.partyLineRate : null) ?? profile?.partyAlignment ?? null;
  const [shareOpen, setShareOpen] = useState(false);
  const shareBtn = useRef<HTMLButtonElement>(null);
  const closeShare = useCallback(() => {
    setShareOpen(false);
    shareBtn.current?.focus();
  }, []);
  const financeDone = financeSt.status !== "loading" || !!profile?.finance;

  if (dir && !member && profileSt.status !== "loading") {
    return (
      <div className="page">
        <EmptyState kind="notfound" title="No one by that ID in this Congress.">
          <p className="muted">
            We couldn’t find a member with id “{id}”. Maybe they retired, maybe the link lost a letter.
          </p>
          <Link to="/" className="btn primary">
            Back to the map
          </Link>
        </EmptyState>
      </div>
    );
  }

  return (
    <div className="page profile">
      {member ? (
        <Header m={member} share={{ open: shareOpen, toggle: () => (shareOpen ? closeShare() : setShareOpen(true)), ref: shareBtn }} />
      ) : (
        <div className="phead">
          <div className="skel phead-photo" />
          <div className="phead-main">
            <Skel h={30} w="50%" />
            <Skel h={16} w="35%" />
          </div>
        </div>
      )}
      {shareOpen && member &&
        createPortal(
          <Suspense fallback={null}>
            <SharePanel member={member} analysis={profile?.analysis ?? null} finance={finance} partyAlignment={partyAlignment} onClose={closeShare} />
          </Suspense>,
          document.body,
        )}
      <div ref={navAnchor} />
      <nav className="pnav" role="tablist" aria-label="Profile sections">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            aria-controls={t.id}
            className={tab === t.id ? "on" : ""}
            onClick={() => selectTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </nav>

      <div className="ptabs-body" data-tab={tab}>

      {profile ? (
        <AnalysisView
          a={profile.analysis}
          party={partyAlignment}
          onRegen={() => run(true)}
        />
      ) : (
        <Section id={tab === "issues" ? "issues" : "overview"} title={tab === "issues" ? "Issue by issue" : "Overview"}>
          {gen.state === "running" ? (
            <Generating started={gen.started} />
          ) : gen.state === "error" || profileSt.status === "error" ? (
            <div className="card err">
              <EmptyState kind="error" title="The record got cagey on us." compact>
                <p className="muted">
                  We couldn’t finish this analysis just now. Give it another try in a moment.
                </p>
                <button className="btn primary" onClick={() => (profileSt.status === "error" ? reloadProfile() : run())}>
                  Try again
                </button>
              </EmptyState>
            </div>
          ) : (
            <div className="card">
              <Skel h={150} />
              <Skel h={14} n={3} />
            </div>
          )}
        </Section>
      )}

      <Section id="money" title="Who funds them">
        {!financeDone ? (
          <div className="card">
            <Skel h={44} n={1} />
            <Skel h={22} n={4} />
          </div>
        ) : financeSt.status === "error" && !finance ? (
          <div className="card err">
            <p className="muted">Couldn’t load campaign finance data.</p>
            <button className="btn sm" onClick={reloadFinance}>
              Retry
            </button>
          </div>
        ) : (
          <Money f={finance} a={profile?.analysis ?? null} />
        )}
      </Section>

      <Section id="votes" title="How they vote">
        {votesSt.status === "loading" ? (
          <div className="card">
            <Skel h={44} />
            <Skel h={20} n={8} />
          </div>
        ) : votesSt.status === "ok" && votesSt.data ? (
          <Votes v={votesSt.data} />
        ) : (
          <div className="card muted">No voting record available.</div>
        )}
      </Section>

      <Section id="constituents" title="Who they represent">
        {constSt.status === "loading" ? (
          <div className="card">
            <Skel h={44} />
            <Skel h={20} n={5} />
          </div>
        ) : constSt.status === "ok" && constSt.data ? (
          <Constituents c={constSt.data} />
        ) : (
          <NotYet title="The census numbers aren’t in yet.">
            We’re still compiling who lives in {cKey && member?.chamber === "senate" ? STATE_NAMES[cKey] ?? cKey : "this district"}: income, health
            coverage, education and work. Check back soon.
          </NotYet>
        )}
      </Section>

      <Section id="connections" title="Connections">
        <Connections net={networkSt} known={knownSt} />
      </Section>

      <Section id="bills" title="Sponsored bills & sources">
        {profile ? (
          <div className="money-grid">
            <div className="card">
              <div className="col-k">Sponsored bills</div>
              {profile.analysis.sponsoredBills?.length ? (
                <ul className="bills">
                  {profile.analysis.sponsoredBills.map((b, i) => (
                    <li key={i}>
                      <span className="bill-tag">
                        <Ext href={b.url}>{b.bill}</Ext>
                      </span>
                      <span>{b.title}</span>
                      {b.status && <span className="muted tiny">{b.status}</span>}
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="muted">None found.</div>
              )}
            </div>
            <div className="card">
              <div className="col-k">Sources</div>
              <ol className="sources">
                {profile.sources?.map((s, i) => (
                  <li key={i}>
                    <a href={s.url} target="_blank" rel="noreferrer">
                      {s.title || s.url}
                    </a>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        ) : (
          <div className="card">
            <Skel h={14} n={5} />
          </div>
        )}
      </Section>
      </div>
    </div>
  );
}
