import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { geoIdentity, geoPath } from "d3-geo";
import { prefetchIntent } from "../api";
import { STATE_NAMES, districtLabel, openStateInSidebar, useDirectory, useGeo, type Directory, type Geo } from "../store";
import type { Member } from "../types";

const W = 975;
const H = 610;
type Box = [number, number, number, number];
const FULL: Box = [0, 0, W, H];

type Paths = {
  districts: { key: string; state: string; d: string }[];
  states: { state: string; d: string; bounds: [[number, number], [number, number]] }[];
  mesh: string;
  byKey: Map<string, string>;
  stateBox: Map<string, Box>;
};

// Computed once per Geo object — path strings are expensive, never recompute.
const pathCache = new WeakMap<Geo, Paths>();
function getPaths(geo: Geo): Paths {
  let p = pathCache.get(geo);
  if (p) return p;
  const proj = geoIdentity().reflectY(true).fitSize([W, H], geo.states);
  const path = geoPath(proj);
  const districts = geo.districts.map((f) => ({ key: f.properties.key, state: f.properties.state, d: path(f) ?? "" }));
  const states = geo.states.features.map((f) => ({ state: f.properties.state, d: path(f) ?? "", bounds: path.bounds(f) }));
  const stateBox = new Map<string, Box>();
  for (const s of states) {
    const [[x0, y0], [x1, y1]] = s.bounds;
    const pad = Math.max(x1 - x0, y1 - y0) * 0.08 + 4;
    let bw = x1 - x0 + pad * 2, bh = y1 - y0 + pad * 2;
    // keep aspect ratio of the map
    if (bw / bh > W / H) bh = bw * (H / W);
    else bw = bh * (W / H);
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    stateBox.set(s.state, [cx - bw / 2, cy - bh / 2, bw, bh]);
  }
  p = {
    districts,
    states,
    mesh: path(geo.stateMesh) ?? "",
    byKey: new Map(districts.map((d) => [d.key, d.d])),
    stateBox,
  };
  pathCache.set(geo, p);
  return p;
}

type Mode = "house" | "senate";
type SenateColor = "D" | "R" | "I" | "S" | "V";
function senateColor(ms: Member[]): SenateColor {
  if (!ms.length) return "V";
  const ps = new Set(ms.map((m) => m.party));
  if (ps.size === 1) return ms[0].party;
  return "S";
}

const DistrictLayer = memo(function DistrictLayer({ paths, dir }: { paths: Paths; dir: Directory }) {
  return (
    <g className="districts">
      {paths.districts.map((d) => {
        const m = dir.byDistrict.get(d.key);
        return <path key={d.key} d={d.d} data-key={d.key} className={`dist f-${m ? m.party : "V"}`} />;
      })}
    </g>
  );
});

const SenateLayer = memo(function SenateLayer({ paths, dir }: { paths: Paths; dir: Directory }) {
  return (
    <g className="senate">
      {paths.states.map((s) => (
        <path key={s.state} d={s.d} data-state={s.state} className={`dist f-${senateColor(dir.byState.get(s.state)?.senate ?? [])}`} />
      ))}
    </g>
  );
});

type Hover = { kind: "district"; key: string } | { kind: "state"; state: string } | null;

function Tip({ hover, dir }: { hover: Hover; dir: Directory }) {
  if (!hover) return null;
  if (hover.kind === "district") {
    const m = dir.byDistrict.get(hover.key);
    const [st, num] = hover.key.split("-");
    const title = `${STATE_NAMES[st] ?? st} ${num === "00" ? "At-large" : `District ${Number(num)}`}`;
    return (
      <div className="tip-inner">
        {m && <img src={m.photo} alt="" width={44} height={54} />}
        <div>
          <div className="tip-k">{m ? districtLabel(m) : hover.key} · {title}</div>
          <div className="tip-name">{m ? m.name : "Vacant"}</div>
          {m && <div className={`tip-party t-${m.party}`}>{m.party === "D" ? "Democrat" : m.party === "R" ? "Republican" : "Independent"}</div>}
        </div>
      </div>
    );
  }
  const sens = dir.byState.get(hover.state)?.senate ?? [];
  return (
    <div className="tip-inner col">
      <div className="tip-k">{STATE_NAMES[hover.state] ?? hover.state} · Senate</div>
      {sens.map((m) => (
        <div className="tip-sen" key={m.id}>
          <img src={m.photo} alt="" width={30} height={37} />
          <span className="tip-name sm">{m.name}</span>
          <span className={`pill p-${m.party}`}>{m.party}</span>
        </div>
      ))}
    </div>
  );
}

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export default function UsMap() {
  const { data: geo, error: geoErr } = useGeo();
  const { data: dir, error: dirErr } = useDirectory();
  const navigate = useNavigate();
  const [mode, setMode] = useState<Mode>("house");
  const [zoomState, setZoomState] = useState<string | null>(null);
  const [hover, setHover] = useState<Hover>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const hlRef = useRef<SVGPathElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const box = useRef<Box>(FULL);
  const anim = useRef<number>(0);
  const hoverKey = useRef<string | null>(null);

  const paths = useMemo(() => (geo ? getPaths(geo) : null), [geo]);
  const stateD = useMemo(() => new Map(paths?.states.map((s) => [s.state, s.d]) ?? []), [paths]);

  const animateTo = useCallback((to: Box) => {
    cancelAnimationFrame(anim.current);
    const from = box.current;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const dur = reduce ? 0 : 380;
    const t0 = performance.now();
    const step = (now: number) => {
      const t = dur ? Math.min(1, (now - t0) / dur) : 1;
      const k = ease(t);
      const b = from.map((v, i) => v + (to[i] - v) * k) as Box;
      box.current = b;
      svgRef.current?.setAttribute("viewBox", b.join(" "));
      if (t < 1) anim.current = requestAnimationFrame(step);
    };
    anim.current = requestAnimationFrame(step);
  }, []);

  const zoomTo = useCallback(
    (state: string | null) => {
      setZoomState(state);
      animateTo(state && paths?.stateBox.get(state) ? paths.stateBox.get(state)! : FULL);
    },
    [animateTo, paths],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && zoomTo(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [zoomTo]);
  useEffect(() => () => cancelAnimationFrame(anim.current), []);

  const clearHover = () => {
    hoverKey.current = null;
    setHover(null);
    prefetchIntent(null);
    hlRef.current?.setAttribute("d", "");
    if (tipRef.current) tipRef.current.style.opacity = "0";
  };

  // Single delegated pointermove: only tooltip + highlight path update; 435 paths never re-render.
  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!paths || !dir) return;
    const t = e.target as Element;
    const key = t.getAttribute("data-key");
    const st = t.getAttribute("data-state");
    const id = key ? `d:${key}` : st ? `s:${st}` : null;
    if (!id) return clearHover();
    const tip = tipRef.current;
    const wrap = wrapRef.current;
    if (tip && wrap) {
      const r = wrap.getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      const flip = x > r.width - 260;
      tip.style.transform = `translate(${flip ? x - 14 : x + 14}px, ${y + 14}px) translateX(${flip ? "-100%" : "0"})`;
      tip.style.opacity = "1";
    }
    if (id === hoverKey.current) return;
    hoverKey.current = id;
    if (key) {
      hlRef.current?.setAttribute("d", paths.byKey.get(key) ?? "");
      setHover({ kind: "district", key });
      const m = dir.byDistrict.get(key);
      prefetchIntent(m ? m.id : null);
    } else if (st) {
      hlRef.current?.setAttribute("d", stateD.get(st) ?? "");
      setHover({ kind: "state", state: st });
    }
  };

  const onClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!paths || !dir) return;
    const t = e.target as Element;
    const key = t.getAttribute("data-key");
    const st = t.getAttribute("data-state");
    if (key) {
      const state = key.split("-")[0];
      const many = (dir.byState.get(state)?.house.length ?? 0) > 1;
      if (many && zoomState !== state) {
        zoomTo(state);
        return;
      }
      const m = dir.byDistrict.get(key);
      if (m) navigate(`/member/${m.id}`);
    } else if (st) {
      openStateInSidebar(st);
      zoomTo(zoomState === st ? null : st);
    } else if (zoomState) {
      zoomTo(null);
    }
  };

  const counts = useMemo(() => {
    if (!dir) return null;
    const c = { D: 0, R: 0, I: 0, V: 0 };
    if (paths) for (const d of paths.districts) c[(dir.byDistrict.get(d.key)?.party ?? "V") as keyof typeof c]++;
    return c;
  }, [dir, paths]);

  const err = geoErr || dirErr;
  return (
    <div className="map-card">
      <div className="map-bar">
        <div className="seg" role="tablist">
          <button className={mode === "house" ? "on" : ""} onClick={() => { setMode("house"); clearHover(); }}>
            House districts
          </button>
          <button className={mode === "senate" ? "on" : ""} onClick={() => { setMode("senate"); clearHover(); }}>
            Senate
          </button>
        </div>
        <div className="legend">
          {mode === "house" ? (
            <>
              <span><i className="sw f-D" />Dem {counts?.D ?? ""}</span>
              <span><i className="sw f-R" />Rep {counts?.R ?? ""}</span>
              {!!counts?.I && <span><i className="sw f-I" />Ind {counts.I}</span>}
              <span><i className="sw f-V" />Vacant {counts?.V || ""}</span>
            </>
          ) : (
            <>
              <span><i className="sw f-D" />Both D</span>
              <span><i className="sw f-R" />Both R</span>
              <span><i className="sw f-S" />Split</span>
              <span><i className="sw f-I" />Ind</span>
            </>
          )}
        </div>
      </div>
      <div className="map-wrap" ref={wrapRef} onPointerLeave={clearHover}>
        {zoomState && (
          <button
            className="btn sm map-back"
            onClick={() => zoomTo(null)}
            aria-label="Zoom back out to the full map"
            style={{
              position: "absolute", top: 10, left: 10, zIndex: 3,
              background: "var(--panel)", border: "1px solid var(--line)", boxShadow: "var(--shadow)",
              animation: "fadein .2s ease",
            }}
          >
            ← All states <span style={{ opacity: 0.6 }}>· {STATE_NAMES[zoomState]}</span>
          </button>
        )}
        {err && <div className="map-msg">Map data unavailable — {err.message}</div>}
        {!err && (!paths || !dir) && <div className="skel map-skel" />}
        {paths && dir && (
          <svg
            ref={svgRef}
            className={`usmap ${zoomState ? "zoomed" : ""}`}
            viewBox={box.current.join(" ")}
            preserveAspectRatio="xMidYMid meet"
            onPointerMove={onMove}
            onClick={onClick}
            role="img"
            aria-label="Map of U.S. congressional districts colored by party"
          >
            {mode === "house" ? <DistrictLayer paths={paths} dir={dir} /> : <SenateLayer paths={paths} dir={dir} />}
            <path className="state-mesh" d={paths.mesh} />
            <path ref={hlRef} className="hl" d="" />
          </svg>
        )}
        <div className="tip" ref={tipRef} style={{ opacity: 0 }}>
          {dir && <Tip hover={hover} dir={dir} />}
        </div>
      </div>
      <div className="map-hint">
        {mode === "house"
          ? zoomState
            ? "Click a district to open the representative's profile · Esc to zoom out"
            : "Hover a district · click to zoom into the state"
          : "Click a state to see its senators in the sidebar"}
      </div>
    </div>
  );
}
