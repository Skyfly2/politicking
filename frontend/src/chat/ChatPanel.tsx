import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import Markdown from "../components/Markdown";
import { prefetchIntent } from "../api";
import Portrait from "../brand/Portrait";
import { districtLabel, useDirectory } from "../store";
import type { DockContext } from "./context";
import type { ChatFinal, ChatLink, ChatMatch } from "./stream";
import { clear, retry, setMode, useDock, type Step, type Turn } from "./store";

type Props = { ctx: DockContext; onMinimize: () => void; onAsk: (q: string) => void };

export default function ChatPanel({ ctx, onMinimize, onAsk }: Props) {
  const { mode, turns, busy } = useDock();
  const logRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  // Follow the conversation while the reader is at the bottom; leave them alone if they scrolled up.
  useLayoutEffect(() => {
    const el = logRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [turns, mode]);

  // Navigating from inside the panel: drop out of full-screen (and off small screens) so the page shows.
  const onClickCapture = (e: React.MouseEvent) => {
    const a = (e.target as Element).closest?.("a[href]");
    const href = a?.getAttribute("href");
    if (!href || !href.startsWith("/") || e.metaKey || e.ctrlKey || e.shiftKey) return;
    if (window.matchMedia("(max-width: 640px)").matches) onMinimize();
    else if (mode === "full") setMode("panel");
  };

  const last = turns[turns.length - 1];

  return (
    <>
      <header className="cd-head">
        <div className="cd-head-t">
          <div className="cd-title">Ask the record</div>
          <div className="cd-where">
            <span className="cd-where-k">Viewing:</span> {ctx.where}
          </div>
        </div>
        <div className="cd-tools">
          {turns.length > 0 && (
            <button type="button" className="cd-tool txt" onClick={clear}>
              New chat
            </button>
          )}
          <button
            type="button"
            className="cd-tool"
            onClick={() => setMode(mode === "full" ? "panel" : "full")}
            aria-label={mode === "full" ? "Shrink" : "Expand"}
            title={mode === "full" ? "Shrink" : "Expand"}
          >
            <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden>
              {mode === "full" ? (
                <path d="M8 3v5H3M12 17v-5h5M8 8 3 3M12 12l5 5" fill="none" stroke="currentColor" strokeWidth="1.8" />
              ) : (
                <path d="M3 8V3h5M17 12v5h-5M3 3l5 5M17 17l-5-5" fill="none" stroke="currentColor" strokeWidth="1.8" />
              )}
            </svg>
          </button>
          <button type="button" className="cd-tool" onClick={onMinimize} aria-label="Minimize (Esc)" title="Minimize (Esc)">
            <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden>
              <path d="M4 10h12" fill="none" stroke="currentColor" strokeWidth="1.8" />
            </svg>
          </button>
        </div>
      </header>
      <div
        className="cd-log"
        ref={logRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
        }}
        onClickCapture={onClickCapture}
        aria-live="polite"
      >
        {turns.length === 0 ? (
          <Intro ctx={ctx} onAsk={onAsk} />
        ) : (
          turns.map((t) =>
            t.role === "user" ? (
              <div key={t.id} className="cd-q">
                <div className="cd-k">You asked{t.where ? ` · ${t.where}` : ""}</div>
                <p>{t.content}</p>
              </div>
            ) : (
              <Answer
                key={t.id}
                t={t}
                isLast={t === last}
                busy={busy}
                onAsk={onAsk}
                onRetry={() => retry(t.id, ctx.context, ctx.where)}
              />
            ),
          )
        )}
      </div>
    </>
  );
}

function Intro({ ctx, onAsk }: { ctx: DockContext; onAsk: (q: string) => void }) {
  const n = ctx.name;
  const starters = n
    ? [`How does ${n} actually vote on the issues they campaign on?`, `Who funds ${n}, and does it show in their votes?`, `Where does ${n} break with their party?`]
    : ["Which members look most influenced by their donors?", "Find a senator who votes for lower drug prices", "Who breaks with their party most often?"];
  return (
    <div className="cd-intro">
      <p className="cd-intro-h">{n ? <>Ask anything about {n}.</> : <>Ask about anyone in Congress.</>}</p>
      <p className="cd-intro-s">Answers come from roll-call votes, FEC filings and each member's own record, with links to the evidence.</p>
      <Suggestions items={starters} onAsk={onAsk} />
    </div>
  );
}

function Answer({ t, isLast, busy, onAsk, onRetry }: { t: Turn; isLast: boolean; busy: boolean; onAsk: (q: string) => void; onRetry: () => void }) {
  const steps = t.steps ?? [];
  return (
    <div className="cd-a">
      {t.pending ? (
        <Steps steps={steps.length ? steps : [{ id: "_", label: "Reading your question", status: "active" }]} />
      ) : (
        steps.length > 0 && <StepsSummary steps={steps} failed={!!t.error} />
      )}
      {t.error ? (
        <div className="cd-err" role="alert">
          <div className="cd-k">{t.error === "Stopped." ? "Stopped" : "Something went wrong"}</div>
          <p>{t.error}</p>
          {isLast && (
            <button type="button" className="cd-retry" onClick={onRetry} disabled={busy}>
              Retry <span aria-hidden>↻</span>
            </button>
          )}
        </div>
      ) : (
        t.final && <Final f={t.final} fresh={!!t.at && Date.now() - t.at < 2000} onAsk={isLast ? onAsk : undefined} />
      )}
    </div>
  );
}

function StepIcon({ s }: { s: Step["status"] }) {
  return (
    <svg className="cd-si" viewBox="0 0 16 16" width="16" height="16" aria-hidden>
      {s === "active" ? (
        <>
          <circle className="cd-si-ring" cx="8" cy="8" r="6" />
          <circle className="cd-si-blot" cx="8" cy="8" r="3.6" />
        </>
      ) : s === "done" ? (
        <path className="cd-si-tick" d="M3.2 8.6 6.6 11.6 12.8 4.6" />
      ) : (
        <path className="cd-si-x" d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
      )}
    </svg>
  );
}

function Steps({ steps }: { steps: Step[] }) {
  return (
    <ol className="cd-steps">
      {steps.map((s) => (
        <li key={s.id} className={`cd-step is-${s.status}`}>
          <StepIcon s={s.status} />
          <span>{s.label}</span>
        </li>
      ))}
    </ol>
  );
}

function StepsSummary({ steps, failed }: { steps: Step[]; failed: boolean }) {
  const [open, setOpen] = useState(false);
  const n = steps.filter((s) => s.status === "done").length;
  const label = failed ? `Stopped after ${n} of ${steps.length} checks` : `Checked ${n} source${n === 1 ? "" : "s"}`;
  return (
    <div className="cd-sum">
      <button type="button" className="cd-sum-b" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {label} <span className="cd-caret" aria-hidden>▸</span>
      </button>
      {(open || failed) && <Steps steps={steps} />}
    </div>
  );
}

/** Split markdown into top-level blocks so we can reveal paragraph-by-paragraph without per-char state. */
function blocks(md: string): string[] {
  return md
    .replace(/\r/g, "")
    .split(/\n{2,}(?=\S)/)
    .map((b) => b.trim())
    .filter(Boolean);
}

function Final({ f, fresh, onAsk }: { f: ChatFinal; fresh: boolean; onAsk?: (q: string) => void }) {
  const parts = useMemo(() => blocks(f.reply), [f.reply]);
  let i = 0;
  const d = () => ({ "--i": i++ }) as React.CSSProperties;
  return (
    <div className={`cd-final ${fresh ? "fresh" : ""}`}>
      {parts.map((p, k) => (
        <div key={k} className="cd-rv" style={d()}>
          <Markdown text={p} />
        </div>
      ))}
      {f.matches.length > 0 && (
        <div className="cd-rv" style={d()}>
          <Ranked matches={f.matches} />
        </div>
      )}
      {f.links.length > 0 && (
        <div className="cd-rv cd-gos" style={d()}>
          {f.links.slice(0, 4).map((l) => (
            <GoRow key={l.href + l.label} l={l} />
          ))}
        </div>
      )}
      {onAsk && f.suggestions && f.suggestions.length > 0 && (
        <div className="cd-rv" style={d()}>
          <Suggestions items={f.suggestions} onAsk={onAsk} />
        </div>
      )}
    </div>
  );
}

function memberHover(href: string) {
  const m = /^\/member\/([A-Za-z0-9]+)/.exec(href);
  return m
    ? { onPointerEnter: () => prefetchIntent(m[1]), onPointerLeave: () => prefetchIntent(null), onFocus: () => prefetchIntent(m[1]) }
    : {};
}

function GoRow({ l }: { l: ChatLink }) {
  const inner = (
    <>
      <span className="cd-go-k">Go to</span>
      <span className="cd-go-l">{l.label}</span>
      <span className="cd-go-a" aria-hidden>
        →
      </span>
    </>
  );
  return l.href.startsWith("/") ? (
    <Link to={l.href} className="cd-go" {...memberHover(l.href)}>
      {inner}
    </Link>
  ) : (
    <a href={l.href} className="cd-go" target="_blank" rel="noreferrer">
      {inner}
    </a>
  );
}

function Ranked({ matches }: { matches: ChatMatch[] }) {
  const { data: dir } = useDirectory();
  return (
    <ol className="cd-rank">
      {matches.map((m, i) => {
        const mem = dir?.byId.get(m.id);
        const score = Math.round(m.score <= 1 ? m.score * 100 : m.score);
        return (
          <li key={m.id}>
            <Link to={`/member/${m.id}`} className="cd-rank-row" {...memberHover(`/member/${m.id}`)}>
              <span className="cd-rank-n">{i + 1}</span>
              <Portrait className="cd-rank-photo" member={mem ?? { id: m.id, name: m.name }} alt="" width={40} height={49} />
              <span className="cd-rank-main">
                <span className="cd-rank-name">{mem?.name ?? m.name}</span>
                {mem && (
                  <span className="cd-rank-meta">
                    <b className={`cd-pm p-${mem.party}`} title={mem.party === "D" ? "Democrat" : mem.party === "R" ? "Republican" : "Independent"}>
                      {mem.party}
                    </b>
                    {districtLabel(mem)}
                  </span>
                )}
                {m.reason && <span className="cd-rank-why">{m.reason}</span>}
              </span>
              {Number.isFinite(score) && (
                <span className="cd-rank-score" aria-label={`Score ${score} of 100`}>
                  {score}
                </span>
              )}
            </Link>
          </li>
        );
      })}
    </ol>
  );
}

function Suggestions({ items, onAsk }: { items: string[]; onAsk: (q: string) => void }) {
  const { busy } = useDock();
  return (
    <ul className="cd-sugs">
      {items.map((s) => (
        <li key={s}>
          <button type="button" className="cd-sug" onClick={() => onAsk(s)} disabled={busy}>
            <span aria-hidden>→</span> {s}
          </button>
        </li>
      ))}
    </ul>
  );
}

