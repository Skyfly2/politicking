import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { prefetchIntent } from "../api";

// Public, read-only scoreboard served from Supabase (table public.member_scores,
// RLS: select-only for anon). The publishable key is designed to ship to browsers.
const SUPABASE_URL = "https://nfsptfkumleuhnilcqpy.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_aXq668AgmwTLToKvHZiQrA_8A5PtS7S";

type Row = { id: string; name: string; party: "D" | "R" | "I"; state: string; district_key: string | null; influence: number; party_alignment: number | null };

const BOARDS = [
  { key: "influence", title: "Strongest donor-influence signal", note: "High donor alignment, low promise-keeping", query: "order=influence.desc", metric: (r: Row) => r.influence },
  { key: "independent", title: "Most independent voters", note: "Lowest share of votes with their own party", query: "party_alignment=not.is.null&order=party_alignment.asc", metric: (r: Row) => r.party_alignment ?? 0 },
] as const;

const cache = new Map<string, Promise<Row[]>>();
function load(query: string): Promise<Row[]> {
  if (!cache.has(query)) {
    const url = `${SUPABASE_URL}/rest/v1/member_scores?select=id,name,party,state,district_key,influence,party_alignment&${query}&limit=5`;
    cache.set(
      query,
      fetch(url, { headers: { apikey: SUPABASE_PUBLISHABLE_KEY } }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    );
  }
  return cache.get(query)!;
}

function Board({ b }: { b: (typeof BOARDS)[number] }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    load(b.query).then((r) => live && setRows(r)).catch(() => live && setFailed(true));
    return () => { live = false; };
  }, [b.query]);
  if (failed) return null;
  return (
    <section className="lb">
      <h2 className="lb-title">{b.title}</h2>
      <div className="lb-note">{b.note}</div>
      <ol className="lb-list">
        {(rows ?? Array.from({ length: 5 }, () => null)).map((r, i) =>
          r ? (
            <li key={r.id}>
              <Link to={`/member/${r.id}`} onPointerEnter={() => prefetchIntent(r.id)} onPointerLeave={() => prefetchIntent(null)}>
                <span className="lb-rank">{i + 1}</span>
                <span className="lb-name">
                  {r.name} <span className={`lb-party p-${r.party}`}>{r.party}</span>
                  <span className="lb-where">{r.district_key ?? `${r.state} Senate`}</span>
                </span>
                <span className="lb-val">{b.metric(r)}</span>
              </Link>
            </li>
          ) : (
            <li key={i} className="lb-skel" />
          )
        )}
      </ol>
    </section>
  );
}

export default function Leaderboard() {
  return (
    <div className="lb-wrap">
      {BOARDS.map((b) => (
        <Board key={b.key} b={b} />
      ))}
    </div>
  );
}
