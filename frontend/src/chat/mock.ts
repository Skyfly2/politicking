// DEV ONLY. Canned NDJSON responses so the dock can be exercised without the backend.
// Enable with ?mockchat=1 (stored in sessionStorage; ?mockchat=0 turns it off).
// Message text containing "error" → error after steps; "legacy" → plain JSON body; "slow" → long pauses.
import type { ChatRequest } from "./stream";

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((res, rej) => {
    const t = setTimeout(res, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(t);
      rej(new DOMException("aborted", "AbortError"));
    });
  });

export async function mockResponse(body: ChatRequest, _mode: string, signal: AbortSignal): Promise<Response> {
  const q = body.messages[body.messages.length - 1]?.content.toLowerCase() ?? "";
  const ctx = body.context;
  const who = ctx?.memberId ?? "P000197";

  if (q.includes("legacy")) {
    await sleep(900, signal);
    return new Response(
      JSON.stringify({ reply: "Legacy JSON reply with a [link to Pelosi](/member/P000197).", matches: [] }),
      { headers: { "content-type": "application/json" } },
    );
  }

  const slow = q.includes("slow") ? 3 : 1;
  const events: Array<[number, object]> = [
    [400, { type: "step", id: "ctx", label: ctx?.memberId ? "Reading the member's profile" : "Scanning 506 member profiles", status: "active" }],
    [700, { type: "step", id: "ctx", label: ctx?.memberId ? "Reading the member's profile" : "Scanning 506 member profiles", status: "done" }],
    [0, { type: "step", id: "votes", label: "Checking 400 roll-call votes", status: "active" }],
    [900, { type: "step", id: "votes", label: "Checking 400 roll-call votes", status: "done" }],
    [0, { type: "step", id: "money", label: "Reviewing campaign finance", status: "active" }],
    [800, { type: "ping" }],
    [500, { type: "step", id: "money", label: "Reviewing campaign finance", status: "done" }],
    [0, { type: "step", id: "write", label: "Writing answer", status: "active" }],
  ];
  if (q.includes("error")) {
    events.push([1200, { type: "error", error: "The research desk is out of budget for the moment. Your question is saved, so try again shortly." }]);
  } else {
    events.push([1000, { type: "step", id: "write", label: "Writing answer", status: "done" }]);
    events.push([
      100,
      {
        type: "final",
        reply: `## Short answer\n\n[Nancy Pelosi](/member/${who}) votes with her party on **97%** of roll calls, and her money is dominated by large individual donors.\n\n- She backed the *Inflation Reduction Act* ([her votes](/member/${who}?tab=votes)).\n- Top industries: securities & investment, real estate ([money](/member/${who}?tab=money)).\n\nFor comparison, see [Alexandria Ocasio-Cortez](/member/O000172). Source: [FEC](https://www.fec.gov/).`,
        matches: [
          { id: "O000172", name: "Alexandria Ocasio-Cortez", score: 0.91, reason: "Small-donor funded; votes match stated climate priorities." },
          { id: "P000197", name: "Nancy Pelosi", score: 74, reason: "Strong party-line record; heavy large-donor money." },
          { id: "M000355", name: "Mitch McConnell", score: 38, reason: "Opposes most of the stated priorities." },
        ],
        links: [
          { label: "Pelosi's campaign finance", href: `/member/${who}?tab=money` },
          { label: "Back to the map", href: "/" },
        ],
        suggestions: ["Who funds her the most?", "How often does she break with her party?", "Compare her to her opponent"],
      },
    ]);
  }

  const enc = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(c) {
      try {
        for (const [ms, ev] of events) {
          if (ms) await sleep(ms * slow, signal);
          // split some lines across chunks to exercise the line buffer
          const s = JSON.stringify(ev) + "\n";
          const cut = Math.floor(s.length / 2);
          c.enqueue(enc.encode(s.slice(0, cut)));
          c.enqueue(enc.encode(s.slice(cut)));
        }
        c.close();
      } catch (e) {
        c.error(e);
      }
    },
  });
  return new Response(stream, { headers: { "content-type": "application/x-ndjson" } });
}
