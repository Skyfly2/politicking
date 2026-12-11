import { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { usePageContext } from "./context";
import { getDock, send, setMode, stop, useDock } from "./store";
import "./chat.css";
import "./hints.css";
import RotatingHint from "./RotatingHint";

// The bar renders instantly; the panel (steps, markdown, ranked lists) loads on first use.
const loadPanel = () => import("./ChatPanel");
const ChatPanel = lazy(loadPanel);
let preloaded = false;
const preload = () => {
  if (!preloaded) {
    preloaded = true;
    loadPanel().catch(() => (preloaded = false));
  }
};

const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

export default function ChatDock() {
  const { mode, turns, busy } = useDock();
  const ctx = usePageContext();
  const [text, setText] = useState("");
  const hintRef = useRef(ctx.hints[0] ?? "");
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const prevMode = useRef(mode);
  const open = mode !== "bar";

  // Mode-change animation on transform/opacity only (Web Animations, no layout animation).
  useLayoutEffect(() => {
    const from = prevMode.current;
    prevMode.current = mode;
    const el = panelRef.current;
    if (!el || from === mode || reduced()) return;
    const frames =
      from === "bar"
        ? [{ opacity: 0, transform: "translateY(18px) scale(0.985)" }, { opacity: 1, transform: "none" }]
        : [{ opacity: 0.4, transform: mode === "full" ? "scale(0.97)" : "scale(1.02)" }, { opacity: 1, transform: "none" }];
    el.animate(frames, { duration: from === "bar" ? 240 : 200, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" });
  }, [mode]);

  const minimize = () => {
    const el = panelRef.current;
    if (!el || reduced() || getDock().mode === "bar") return setMode("bar");
    el.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(18px) scale(0.985)" }], {
      duration: 150,
      easing: "ease-in",
      fill: "forwards",
    }).finished.then(() => setMode("bar"), () => setMode("bar"));
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        minimize();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const submit = (q: string) => {
    const v = q.trim();
    if (!v) {
      if (!open && turns.length) setMode("panel");
      return;
    }
    if (busy) return;
    preload();
    send(v, ctx.context, ctx.where);
    setText("");
  };

  return (
    <div className={`cd cd-m-${mode}`} data-open={open || undefined}>
      {open && (
        <div className="cd-panel" ref={panelRef} role="dialog" aria-label="Ask Politicking" aria-modal="false">
          <Suspense fallback={<div className="cd-panel-loading" />}>
            <ChatPanel
              ctx={ctx}
              onMinimize={minimize}
              onAsk={(q) => {
                send(q, ctx.context, ctx.where);
                inputRef.current?.focus();
              }}
            />
          </Suspense>
        </div>
      )}
      <form
        className="cd-bar"
        onSubmit={(e) => {
          e.preventDefault();
          submit(text.trim() ? text : open || turns.length ? text : hintRef.current);
        }}
      >
        {!open && turns.length > 0 && (
          <button type="button" className="cd-resume" onClick={() => setMode("panel")} aria-label="Open conversation">
            <span aria-hidden>▴</span>
            <span className="cd-resume-n">{Math.ceil(turns.length / 2)}</span>
          </button>
        )}
        <label className="sr-only" htmlFor="cd-input">
          Ask Politicking
        </label>
        {!text && <RotatingHint hints={ctx.hints} onChange={(h) => {
            hintRef.current = h;
          }} />}
        <input
          id="cd-input"
          ref={inputRef}
          className="cd-input"
          value={text}
          placeholder=""
          aria-describedby="cd-hint"
          autoComplete="off"
          enterKeyHint="send"
          onChange={(e) => setText(e.target.value)}
          onFocus={preload}
          onPointerEnter={preload}
        />
        {busy ? (
          <button type="button" className="cd-send stop" onClick={stop} aria-label="Stop">
            <span className="cd-stop-sq" aria-hidden />
          </button>
        ) : (
          <button type="submit" className="cd-send" aria-label="Ask" disabled={!text.trim() && open}>
            <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden>
              <path d="M4 10h11M11 5.5 15.5 10 11 14.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square" />
            </svg>
          </button>
        )}
      </form>
    </div>
  );
}

/** Legacy /chat route: open the dock full-screen over the map. */
export function ChatRoute() {
  const navigate = useNavigate();
  useEffect(() => {
    preload();
    setMode("full");
    navigate("/", { replace: true });
  }, [navigate]);
  return null;
}
