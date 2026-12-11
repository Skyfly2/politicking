import { memo, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { prefetchIntent } from "../api";
import { DELEGATE_STATES, STATE_NAMES, districtLabel, onOpenState, useDirectory, type Directory } from "../store";
import type { Member } from "../types";

function useDebounced<T>(value: T, ms: number) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

const MemberLink = memo(function MemberLink({ m, senate }: { m: Member; senate?: boolean }) {
  const num = senate ? "" : m.district ? String(m.district) : "AL";
  return (
    <NavLink
      to={`/member/${m.id}`}
      className="mlink"
      title={`${m.name}, ${districtLabel(m)}`}
      onPointerEnter={() => prefetchIntent(m.id)}
      onPointerLeave={() => prefetchIntent(null)}
      onFocus={() => prefetchIntent(m.id)}
    >
      <span className="mlink-d">{num}</span>
      <span className="mlink-name">{m.name}</span>
      <span className={`mlink-party t-${m.party}`} title={m.party === "D" ? "Democrat" : m.party === "R" ? "Republican" : "Independent"}>
        {m.party}
      </span>
    </NavLink>
  );
});

function Accordion({
  title,
  count,
  open,
  onToggle,
  children,
  level = 0,
  id,
}: {
  title: React.ReactNode;
  count?: number;
  open: boolean;
  onToggle: () => void;
  children: () => React.ReactNode;
  level?: number;
  id?: string;
}) {
  // Only mount children once opened (cheap collapsed render); keep mounted afterwards so collapse animates.
  const [mounted, setMounted] = useState(open);
  useEffect(() => {
    if (open) setMounted(true);
  }, [open]);
  return (
    <div className={`acc lvl${level} ${open ? "open" : ""}`} id={id}>
      <button className="acc-head" onClick={onToggle} aria-expanded={open}>
        <svg className="chev" width="10" height="10" viewBox="0 0 10 10" aria-hidden>
          <path d="M3 1.5 6.5 5 3 8.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
        </svg>
        <span className="acc-title">{title}</span>
        {count != null && <span className="acc-count">{count}</span>}
      </button>
      <div className="acc-body">
        <div className="acc-inner">{(mounted || open) && children()}</div>
      </div>
    </div>
  );
}

function StateGroup({
  code,
  data,
  open,
  onToggle,
  forceOpen,
}: {
  code: string;
  data: { senate: Member[]; house: Member[] };
  open: boolean;
  onToggle: (code: string) => void;
  forceOpen: boolean;
}) {
  const [sOpen, setSOpen] = useState(true);
  const [hOpen, setHOpen] = useState(true);
  const isOpen = open || forceOpen;
  const delegate = DELEGATE_STATES.has(code);
  return (
    <Accordion
      id={`state-${code}`}
      title={
        <>
          <span className="st-code">{code}</span> {STATE_NAMES[code] ?? code}
        </>
      }
      count={data.senate.length + data.house.length}
      open={isOpen}
      onToggle={() => onToggle(code)}
    >
      {() => (
        <>
          {data.senate.length > 0 && (
            <Accordion level={1} title="Senate" count={data.senate.length} open={sOpen || forceOpen} onToggle={() => setSOpen((v) => !v)}>
              {() => data.senate.map((m) => <MemberLink key={m.id} m={m} senate />)}
            </Accordion>
          )}
          {data.house.length > 0 && (
            <Accordion
              level={1}
              title={delegate ? "Delegate" : "House"}
              count={data.house.length}
              open={hOpen || forceOpen}
              onToggle={() => setHOpen((v) => !v)}
            >
              {() => data.house.map((m) => <MemberLink key={m.id} m={m} />)}
            </Accordion>
          )}
        </>
      )}
    </Accordion>
  );
}

function filterDir(dir: Directory, q: string) {
  const needle = q.trim().toLowerCase();
  if (!needle) return null;
  const terms = needle.split(/\s+/);
  const out = new Map<string, { senate: Member[]; house: Member[] }>();
  for (const code of dir.states) {
    const g = dir.byState.get(code)!;
    const stateName = (STATE_NAMES[code] ?? code).toLowerCase();
    const keep = (m: Member) => {
      const hay = `${m.name} ${m.state} ${stateName} ${m.districtKey ?? ""} ${districtLabel(m)} ${m.party === "D" ? "democrat" : m.party === "R" ? "republican" : "independent"} ${m.chamber}`.toLowerCase();
      return terms.every((t) => hay.includes(t));
    };
    const senate = g.senate.filter(keep);
    const house = g.house.filter(keep);
    if (senate.length || house.length) out.set(code, { senate, house });
  }
  return out;
}

export default function Sidebar() {
  const { data: dir, error } = useDirectory();
  const [query, setQuery] = useState("");
  const debounced = useDebounced(query, 80);
  const deferred = useDeferredValue(debounced);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const listRef = useRef<HTMLDivElement>(null);

  const filtered = useMemo(() => (dir ? filterDir(dir, deferred) : null), [dir, deferred]);

  useEffect(
    () =>
      onOpenState((code) => {
        setQuery("");
        setOpen((s) => new Set(s).add(code));
        requestAnimationFrame(() =>
          setTimeout(() => document.getElementById(`state-${code}`)?.scrollIntoView({ behavior: "smooth", block: "start" }), 30),
        );
      }),
    [],
  );

  // Reveal the current member's state when landing on a profile.
  const { pathname } = useLocation();
  useEffect(() => {
    const id = /^\/member\/([^/]+)/.exec(pathname)?.[1];
    const m = id && dir?.byId.get(id);
    if (m) setOpen((s) => (s.has(m.state) ? s : new Set(s).add(m.state)));
  }, [pathname, dir]);

  const toggle = (code: string) =>
    setOpen((s) => {
      const n = new Set(s);
      n.has(code) ? n.delete(code) : n.add(code);
      return n;
    });

  const states = filtered ? [...filtered.keys()] : dir?.states ?? [];
  const totalHits = filtered ? [...filtered.values()].reduce((a, g) => a + g.senate.length + g.house.length, 0) : null;
  const firstDelegate = states.findIndex((s) => DELEGATE_STATES.has(s));

  return (
    <aside className="sidebar">
      <div className="search">
        <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden>
          <circle cx="7" cy="7" r="5" fill="none" stroke="currentColor" strokeWidth="1.6" />
          <path d="m11 11 4 4" stroke="currentColor" strokeWidth="1.6" />
        </svg>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search name, state, CA-12…"
          aria-label="Search members"
          spellCheck={false}
        />
        {query && (
          <button className="clear" onClick={() => setQuery("")} aria-label="Clear search">
            ×
          </button>
        )}
      </div>
      {totalHits != null && <div className="hits">{totalHits} match{totalHits === 1 ? "" : "es"}</div>}
      <div className="slist" ref={listRef}>
        {error && <div className="side-msg">Couldn't load members. {error.message}</div>}
        {!dir && !error &&
          Array.from({ length: 14 }, (_, i) => <div key={i} className="skel skel-row" style={{ width: `${60 + ((i * 37) % 35)}%` }} />)}
        {dir &&
          states.map((code, i) => (
            <div key={code}>
              {i === firstDelegate && <div className="side-sep">Delegates &amp; territories</div>}
              <StateGroup
                code={code}
                data={filtered ? filtered.get(code)! : dir.byState.get(code)!}
                open={open.has(code)}
                onToggle={toggle}
                forceOpen={!!filtered && (totalHits ?? 0) <= 40}
              />
            </div>
          ))}
        {filtered && totalHits === 0 && <div className="side-msg">No members match “{deferred}”.</div>}
      </div>
    </aside>
  );
}
