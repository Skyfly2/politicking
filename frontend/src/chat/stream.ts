/// <reference types="vite/client" />
// NDJSON chat client for POST /api/chat (contracts/CONTRACT.md → "Chat dock — v2").
// Reads one JSON object per line off fetch + ReadableStream. Falls back gracefully when the
// server answers with plain JSON (legacy `{reply, matches}` or `{status:"error", error}`).

export type PageContext = {
  route: string;
  page: "home" | "member" | "chat" | "other";
  memberId?: string;
  tab?: "overview" | "issues" | "money" | "votes" | "bills";
  state?: string;
};
export type ChatMsg = { role: "user" | "assistant"; content: string };
export type ChatRequest = { messages: ChatMsg[]; context?: PageContext; stream?: boolean };

export type ChatMatch = { id: string; name: string; score: number; reason: string };
export type ChatLink = { label: string; href: string };
export type ChatFinal = { reply: string; matches: ChatMatch[]; links: ChatLink[]; suggestions?: string[] };
export type StepEvent = { type: "step"; id: string; label: string; status: "active" | "done" };
export type ChatEvent = StepEvent | ({ type: "final" } & ChatFinal) | { type: "error"; error: string };

// DEV: ?mockchat=1 routes the dock to canned NDJSON (see mock.ts); ?mockchat=0 turns it off.
if (import.meta.env.MODE === "development") {
  const m = new URLSearchParams(location.search).get("mockchat");
  if (m === "0") sessionStorage.removeItem("mockchat");
  else if (m) sessionStorage.setItem("mockchat", m);
}

const IDLE_MS = 75_000; // server pings at least every 15 s; give up well after that

/** Never show raw provider/infra errors to users. */
export function safeError(raw: unknown, status?: number): string {
  const s = typeof raw === "string" ? raw : "";
  if (/credit|quota|billing|payment|402|insufficient/i.test(s) || status === 402)
    return "The research desk is out of budget for the moment. Your question is saved, so try again shortly.";
  if (status === 429 || /rate.?limit|too many/i.test(s)) return "Lots of people are asking right now. Give it a few seconds and retry.";
  if (status === 504 || /timed? ?out|timeout/i.test(s)) return "That one took too long to research. Try again, or ask something narrower.";
  if (/failed to fetch|networkerror|load failed/i.test(s)) return "Couldn't reach the server. Check your connection and retry.";
  if (s && s.length < 200 && !/openrouter|anthropic|openai|lambda|stack|exception|\bat \w+\./i.test(s)) return s;
  return "Something went wrong on our end. Try again in a moment.";
}

function normalizeFinal(b: Record<string, unknown>): ChatFinal {
  return {
    reply: typeof b.reply === "string" ? b.reply : "",
    matches: Array.isArray(b.matches) ? (b.matches as ChatMatch[]).filter((m) => m && typeof m.id === "string") : [],
    links: Array.isArray(b.links) ? (b.links as ChatLink[]).filter((l) => l && typeof l.href === "string") : [],
    suggestions: Array.isArray(b.suggestions) ? (b.suggestions as unknown[]).filter((s): s is string => typeof s === "string").slice(0, 3) : [],
  };
}

function toEvent(o: unknown): ChatEvent | null {
  if (!o || typeof o !== "object") return null;
  const e = o as Record<string, unknown>;
  if (e.type === "step" && typeof e.id === "string") {
    return { type: "step", id: e.id, label: String(e.label ?? ""), status: e.status === "done" ? "done" : "active" };
  }
  if (e.type === "final") return { type: "final", ...normalizeFinal(e) };
  if (e.type === "error") return { type: "error", error: safeError(e.error) };
  return null; // ping / unknown → ignore
}

async function doFetch(body: ChatRequest, signal: AbortSignal): Promise<Response> {
  if (import.meta.env.MODE === "development") {
    const mode = sessionStorage.getItem("mockchat");
    if (mode) {
      const { mockResponse } = await import("./mock");
      return mockResponse(body, mode, signal);
    }
  }
  return fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/x-ndjson, application/json" },
    body: JSON.stringify(body),
    signal,
  });
}

/**
 * Streams a chat turn. Calls `onEvent` for every recognised event and always ends with
 * exactly one terminal event (final or error) unless aborted by the caller.
 */
export async function streamChat(body: ChatRequest, onEvent: (e: ChatEvent) => void, outer: AbortSignal): Promise<void> {
  const ctrl = new AbortController();
  const abort = () => ctrl.abort();
  outer.addEventListener("abort", abort);
  let idle = 0;
  let timedOut = false;
  const kick = () => {
    window.clearTimeout(idle);
    idle = window.setTimeout(() => {
      timedOut = true;
      ctrl.abort();
    }, IDLE_MS);
  };
  let done = false;
  const emit = (e: ChatEvent) => {
    if (done) return;
    if (e.type !== "step") done = true;
    onEvent(e);
  };

  try {
    kick();
    const r = await doFetch(body, ctrl.signal);
    const ct = r.headers.get("content-type") || "";

    if (!ct.includes("ndjson") || !r.body) {
      // Legacy / error JSON (or an HTML gateway page).
      const text = await r.text();
      let b: Record<string, unknown> | null = null;
      try {
        b = JSON.parse(text);
      } catch {
        /* not JSON */
      }
      if (b && r.ok && typeof b.reply === "string") emit({ type: "final", ...normalizeFinal(b) });
      else emit({ type: "error", error: safeError(b?.error, r.status) });
      return;
    }

    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    const line = (s: string) => {
      const t = s.trim();
      if (!t) return;
      try {
        const ev = toEvent(JSON.parse(t));
        if (ev) emit(ev);
      } catch {
        /* skip malformed line */
      }
    };
    for (;;) {
      const { value, done: end } = await reader.read();
      if (end) break;
      kick();
      buf += dec.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        line(buf.slice(0, nl));
        buf = buf.slice(nl + 1);
      }
    }
    line(buf + dec.decode());
    if (!done) emit({ type: "error", error: "The answer was cut off before it finished. Try again." });
  } catch (e) {
    if (outer.aborted) return;
    emit({
      type: "error",
      error: timedOut ? safeError("timeout") : navigator.onLine === false ? "You appear to be offline." : safeError((e as Error)?.message),
    });
  } finally {
    window.clearTimeout(idle);
    outer.removeEventListener("abort", abort);
  }
}
