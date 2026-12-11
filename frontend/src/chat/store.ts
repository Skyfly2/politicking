// Dock state lives at module level so it survives route changes and the lazy panel mounting/unmounting.
import { useSyncExternalStore } from "react";
import { streamChat, type ChatEvent, type ChatFinal, type ChatMsg, type PageContext } from "./stream";

export type Mode = "bar" | "panel" | "full";
export type Step = { id: string; label: string; status: "active" | "done" | "stopped" };
export type Turn = {
  id: number;
  role: "user" | "assistant";
  content: string;
  where?: string; // user turns: the context label at ask time
  steps?: Step[];
  final?: ChatFinal;
  error?: string;
  pending?: boolean;
  at?: number; // when the final arrived (drives the one-time reveal)
};
export type DockState = { mode: Mode; turns: Turn[]; busy: boolean };

const KEEP = 12;
const SS_KEY = "pk.chat.v2";

function restore(): Turn[] {
  try {
    const raw = sessionStorage.getItem(SS_KEY);
    const t = raw ? (JSON.parse(raw) as Turn[]) : [];
    return Array.isArray(t) ? t.filter((x) => !x.pending).map((x) => ({ ...x, at: 0 })) : [];
  } catch {
    return [];
  }
}

let state: DockState = { mode: "bar", turns: restore(), busy: false };
let seq = state.turns.reduce((m, t) => Math.max(m, t.id), 0);
const subs = new Set<() => void>();
let inflight: AbortController | null = null;

function set(patch: Partial<DockState>) {
  state = { ...state, ...patch };
  subs.forEach((f) => f());
  if (patch.turns) {
    try {
      sessionStorage.setItem(SS_KEY, JSON.stringify(state.turns.filter((t) => !t.pending)));
    } catch {
      /* storage blocked */
    }
  }
}
const subscribe = (f: () => void) => {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
};
export const getDock = () => state;
export function useDock(): DockState {
  return useSyncExternalStore(subscribe, getDock, getDock);
}

export const setMode = (mode: Mode) => state.mode !== mode && set({ mode });

function patchTurn(id: number, f: (t: Turn) => Turn) {
  set({ turns: state.turns.map((t) => (t.id === id ? f(t) : t)) });
}

/** History for the API: answered pairs plus the new question; failed exchanges are dropped. */
function history(turns: Turn[]): ChatMsg[] {
  const out: ChatMsg[] = [];
  for (let i = 0; i < turns.length; i++) {
    const t = turns[i];
    if (t.role === "user") {
      const next = turns[i + 1];
      if (!next) out.push({ role: "user", content: t.content });
      else if (next.final) out.push({ role: "user", content: t.content }, { role: "assistant", content: next.final.reply });
    }
  }
  return out.slice(-KEEP);
}

export function send(text: string, context: PageContext, where: string) {
  const content = text.trim();
  if (!content || state.busy) return;
  const user: Turn = { id: ++seq, role: "user", content, where };
  const bot: Turn = { id: ++seq, role: "assistant", content: "", steps: [], pending: true };
  const turns = [...state.turns, user];
  const messages = history(turns);
  set({ turns: [...turns, bot].slice(-KEEP), busy: true, mode: state.mode === "bar" ? "panel" : state.mode });

  const ctrl = new AbortController();
  inflight = ctrl;

  // The server often emits several steps in one burst; pace them so each check registers visually.
  const queue: ChatEvent[] = [];
  let draining = false;
  let lastAt = 0;
  const drain = async () => {
    draining = true;
    while (queue.length && inflight === ctrl) {
      const e = queue.shift()!;
      const gap = e.type === "step" ? (e.status === "active" ? 220 : 140) : 260;
      const wait = lastAt + gap - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      if (inflight !== ctrl) break;
      apply(e);
      lastAt = Date.now();
    }
    draining = false;
  };

  streamChat(
    { messages, context, stream: true },
    (e) => {
      if (inflight !== ctrl) return;
      queue.push(e);
      if (!draining) void drain();
    },
    ctrl.signal,
  );

  function apply(e: ChatEvent) {
    if (e.type === "step") {
      patchTurn(bot.id, (t) => {
        const steps = [...(t.steps ?? [])];
        const i = steps.findIndex((s) => s.id === e.id);
        const s: Step = { id: e.id, label: e.label || steps[i]?.label || "", status: e.status };
        if (i >= 0) steps[i] = s;
        else steps.push(s);
        return { ...t, steps };
      });
    } else if (e.type === "final") {
      patchTurn(bot.id, (t) => ({
        ...t,
        pending: false,
        content: e.reply,
        final: { reply: e.reply, matches: e.matches, links: e.links, suggestions: e.suggestions },
        steps: (t.steps ?? []).map((s) => ({ ...s, status: "done" as const })),
        at: Date.now(),
      }));
    } else {
      patchTurn(bot.id, (t) => ({
        ...t,
        pending: false,
        error: e.error,
        steps: (t.steps ?? []).map((s) => (s.status === "active" ? { ...s, status: "stopped" as const } : s)),
        at: Date.now(),
      }));
    }
    if (e.type !== "step") {
      inflight = null;
      set({ busy: false });
    }
  }
}

export function stop() {
  if (!inflight) return;
  inflight.abort();
  inflight = null;
  const last = state.turns[state.turns.length - 1];
  set({ busy: false });
  if (last?.pending)
    patchTurn(last.id, (t) => ({
      ...t,
      pending: false,
      error: "Stopped.",
      steps: (t.steps ?? []).map((s) => (s.status === "active" ? { ...s, status: "stopped" as const } : s)),
    }));
}

/** Re-ask the question behind a failed answer, with the current page context. */
export function retry(botId: number, context: PageContext, where: string) {
  const i = state.turns.findIndex((t) => t.id === botId);
  const q = state.turns[i - 1];
  if (i < 1 || q?.role !== "user" || state.busy) return;
  set({ turns: state.turns.slice(0, i - 1) });
  send(q.content, context, where);
}

export function clear() {
  inflight?.abort();
  inflight = null;
  set({ turns: [], busy: false });
}
