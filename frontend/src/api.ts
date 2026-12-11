import { getJSON, HttpError } from "./store";
import { markPhotoFailed } from "./brand/Portrait";
import type { ChatMessage, ChatResponse, ConnectionsFile, ConstituentProfile, Finance, GenerateResponse, NetworkFile, Profile, VotesFile } from "./types";

// Every member fetch is cached in a module-level Map so revisits never hit the network.
// `null` = known-missing (404), so a revisit to an ungenerated profile is instant too.
const profiles = new Map<string, Promise<Profile | null>>();
const finances = new Map<string, Promise<Finance | null>>();
const votes = new Map<string, Promise<VotesFile | null>>();

function memo<T>(map: Map<string, Promise<T | null>>, id: string, load: () => Promise<T>): Promise<T | null> {
  let p = map.get(id);
  if (!p) {
    p = load().catch((e) => {
      if (e instanceof HttpError && e.status === 404) return null;
      map.delete(id); // transient error: allow retry
      throw e;
    });
    map.set(id, p);
  }
  return p;
}

export const getProfile = (id: string) =>
  memo(profiles, id, () => getJSON<Profile>(`/data/profiles/${id}.json`, { cache: false }));
export const getVotes = (id: string) => memo(votes, id, () => getJSON<VotesFile>(`/data/votes/${id}.json`, { cache: false }));
const constituents = new Map<string, Promise<ConstituentProfile | null>>();
const networks = new Map<string, Promise<NetworkFile | null>>();
const connections = new Map<string, Promise<ConnectionsFile | null>>();
/** key = districtKey for House members ("CA-12"), 2-letter state for senators. */
export const getConstituents = (key: string) =>
  memo(constituents, key, () => getJSON<ConstituentProfile>(`/data/constituents/${key}.json`, { cache: false }));
export const getNetwork = (id: string) => memo(networks, id, () => getJSON<NetworkFile>(`/data/network/${id}.json`, { cache: false }));
export const getConnections = (id: string) =>
  memo(connections, id, () => getJSON<ConnectionsFile>(`/data/connections/${id}.json`, { cache: false }));
export const getFinance = (id: string) =>
  memo(finances, id, () => getJSON<Finance>(`/api/finance/${id}`, { cache: false }));

export function setProfile(p: Profile) {
  profiles.set(p.id, Promise.resolve(p));
}

/** Warm caches for a member (hover intent). Errors are swallowed. */
export function prefetchMember(id: string, withFinance = true) {
  getProfile(id).catch(() => {});
  getVotes(id).catch(() => {});
  if (withFinance) getFinance(id).catch(() => {});
  // warm the photo too
  const img = new Image();
  const src = `https://unitedstates.github.io/images/congress/225x275/${id}.jpg`;
  img.onerror = () => markPhotoFailed(src);
  img.src = src;
}

/** Hover-intent prefetch: only fire if the pointer rests ~120ms on the same member. */
// Static JSON is cheap (CloudFront); /api/finance hits FEC via Lambda, so it waits for a longer dwell.
let intentTimer: number | undefined;
let financeTimer: number | undefined;
let intentId: string | null = null;
export function prefetchIntent(id: string | null) {
  if (id === intentId) return;
  intentId = id;
  window.clearTimeout(intentTimer);
  window.clearTimeout(financeTimer);
  if (id) {
    intentTimer = window.setTimeout(() => prefetchMember(id, false), 100);
    financeTimer = window.setTimeout(() => getFinance(id).catch(() => {}), 350);
  }
}

// in-flight generations survive navigation
const generating = new Map<string, Promise<GenerateResponse>>();
export function generateProfile(id: string, force = false): Promise<GenerateResponse> {
  let p = generating.get(id);
  if (!p || force) {
    p = fetch("/api/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, force }),
    })
      .then(async (r) => {
        let body: GenerateResponse | null = null;
        try {
          body = (await r.json()) as GenerateResponse;
        } catch {
          /* non-JSON (gateway timeout etc.) */
        }
        if (body && body.status === "complete") {
          setProfile(body.profile);
          return body;
        }
        const err = body && body.status === "error" ? body.error : `Request failed (${r.status} ${r.statusText})`;
        return { status: "error", error: err } as GenerateResponse;
      })
      .catch((e: Error) => ({ status: "error", error: e.message || "Network error" }) as GenerateResponse)
      .finally(() => generating.delete(id));
    generating.set(id, p);
  }
  return p;
}

export async function postChat(messages: ChatMessage[]): Promise<ChatResponse> {
  const r = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages }),
  });
  let body: (ChatResponse & { error?: string }) | null = null;
  try {
    body = await r.json();
  } catch {
    /* ignore */
  }
  if (!r.ok || !body || typeof body.reply !== "string") {
    throw new Error(body?.error || `Chat failed (${r.status})`);
  }
  return { reply: body.reply, matches: Array.isArray(body.matches) ? body.matches : [] };
}
