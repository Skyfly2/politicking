import { useEffect, useState } from "react";
import { feature, mesh } from "topojson-client";
import type { Topology, GeometryCollection } from "topojson-specification";
import type { Feature, FeatureCollection, Geometry, MultiLineString } from "geojson";
import type { DistrictProps, IndexFile, Member, MembersFile, StateProps } from "./types";

export const STATE_NAMES: Record<string, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut",
  DE: "Delaware", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa",
  KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan",
  MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire",
  NJ: "New Jersey", NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma",
  OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee",
  TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
  DC: "District of Columbia", PR: "Puerto Rico", GU: "Guam", VI: "U.S. Virgin Islands", AS: "American Samoa", MP: "Northern Mariana Islands",
};
export const DELEGATE_STATES = new Set(["DC", "PR", "GU", "VI", "AS", "MP"]);

export type Directory = {
  members: Member[];
  byId: Map<string, Member>;
  byDistrict: Map<string, Member>;
  byState: Map<string, { senate: Member[]; house: Member[] }>;
  states: string[]; // sorted: 50 states by name, then delegates
};

export function districtLabel(m: Member): string {
  if (m.chamber === "senate") return `${m.state} · Senate`;
  if (DELEGATE_STATES.has(m.state)) return `${m.state} · Delegate`;
  if (m.district === 0 || m.district == null) return `${m.state}-AL`;
  return m.districtKey ?? `${m.state}-${m.district}`;
}

// ---------- tiny cached fetch ----------
const cache = new Map<string, Promise<unknown>>();
export class HttpError extends Error {
  constructor(public status: number, msg: string) {
    super(msg);
  }
}
export function getJSON<T>(url: string, opts: { cache?: boolean } = {}): Promise<T> {
  const useCache = opts.cache !== false;
  if (useCache && cache.has(url)) return cache.get(url) as Promise<T>;
  const p = fetch(url).then(async (r) => {
    if (!r.ok) throw new HttpError(r.status, `${r.status} ${r.statusText}`);
    const ct = r.headers.get("content-type") || "";
    // CloudFront/S3 SPA fallbacks may return index.html with 200 for missing files
    if (ct.includes("text/html")) throw new HttpError(404, "Not found");
    return r.json() as Promise<T>;
  });
  if (useCache) {
    cache.set(url, p);
    p.catch(() => cache.delete(url));
  }
  return p;
}

// ---------- directory ----------
let dirPromise: Promise<Directory> | null = null;
let dirValue: Directory | null = null;
export function loadDirectory(): Promise<Directory> {
  if (!dirPromise) {
    dirPromise = getJSON<MembersFile>("/data/members.json").then((f) => {
      const byId = new Map<string, Member>();
      const byDistrict = new Map<string, Member>();
      const byState = new Map<string, { senate: Member[]; house: Member[] }>();
      for (const m of f.members) {
        byId.set(m.id, m);
        if (m.chamber === "house" && m.districtKey) byDistrict.set(m.districtKey, m);
        let s = byState.get(m.state);
        if (!s) byState.set(m.state, (s = { senate: [], house: [] }));
        (m.chamber === "senate" ? s.senate : s.house).push(m);
      }
      for (const s of byState.values()) {
        s.senate.sort((a, b) => a.last.localeCompare(b.last));
        s.house.sort((a, b) => (a.district ?? 0) - (b.district ?? 0));
      }
      const nm = (c: string) => STATE_NAMES[c] ?? c;
      const states = [...byState.keys()].sort((a, b) => {
        const da = DELEGATE_STATES.has(a), db = DELEGATE_STATES.has(b);
        if (da !== db) return da ? 1 : -1;
        return nm(a).localeCompare(nm(b));
      });
      dirValue = { members: f.members, byId, byDistrict, byState, states };
      return dirValue;
    });
    dirPromise.catch(() => (dirPromise = null));
  }
  return dirPromise;
}

// ---------- geo ----------
export type Geo = {
  districts: Feature<Geometry, DistrictProps>[];
  states: FeatureCollection<Geometry, StateProps>;
  stateMesh: MultiLineString;
};
let geoPromise: Promise<Geo> | null = null;
let geoValue: Geo | null = null;
export function loadGeo(): Promise<Geo> {
  if (!geoPromise) {
    geoPromise = Promise.all([
      getJSON<Topology>("/data/geo/districts.topo.json"),
      getJSON<Topology>("/data/geo/states.topo.json"),
    ]).then(([dt, st]) => {
      const dObj = dt.objects.districts as GeometryCollection<DistrictProps>;
      const sObj = st.objects.states as GeometryCollection<StateProps>;
      const districts = (feature(dt, dObj) as FeatureCollection<Geometry, DistrictProps>).features;
      const states = feature(st, sObj) as FeatureCollection<Geometry, StateProps>;
      const stateMesh = mesh(st, sObj, (a, b) => a !== b) as MultiLineString;
      geoValue = { districts, states, stateMesh };
      return geoValue;
    });
    geoPromise.catch(() => (geoPromise = null));
  }
  return geoPromise;
}

// ---------- index (chat + badges) ----------
let indexPromise: Promise<Map<string, IndexFile["profiles"][number]>> | null = null;
export function loadIndex() {
  if (!indexPromise) {
    indexPromise = getJSON<IndexFile>("/data/index.json", { cache: false })
      .then((f) => new Map(f.profiles.map((p) => [p.id, p])))
      .catch(() => new Map());
  }
  return indexPromise;
}

// ---------- hooks ----------
type Async<T> = { data: T | null; error: Error | null };
function useLoader<T>(load: () => Promise<T>, initial: T | null): Async<T> {
  const [state, setState] = useState<Async<T>>({ data: initial, error: null });
  useEffect(() => {
    if (state.data) return;
    let live = true;
    load().then(
      (data) => live && setState({ data, error: null }),
      (error) => live && setState({ data: null, error }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return state;
}
export const useDirectory = () => useLoader(loadDirectory, dirValue);
export const useGeo = () => useLoader(loadGeo, geoValue);

// ---------- formatting ----------
export const fmtMoney = (n: number | null | undefined) => {
  if (n == null || Number.isNaN(n)) return "—";
  const a = Math.abs(n);
  if (a >= 1e9) return `$${(n / 1e9).toFixed(1)}B`;
  if (a >= 1e6) return `$${(n / 1e6).toFixed(a >= 1e7 ? 0 : 1)}M`;
  if (a >= 1e3) return `$${(n / 1e3).toFixed(a >= 1e5 ? 0 : 1)}K`;
  return `$${Math.round(n)}`;
};
export const partyName = (p: string) => (p === "D" ? "Democrat" : p === "R" ? "Republican" : p === "I" ? "Independent" : p);

// ---------- sidebar bus (map → sidebar "open this state") ----------
type Listener = (state: string) => void;
const listeners = new Set<Listener>();
export function openStateInSidebar(state: string) {
  listeners.forEach((l) => l(state));
}
export function onOpenState(l: Listener) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}
