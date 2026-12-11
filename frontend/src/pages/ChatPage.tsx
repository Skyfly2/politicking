import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { postChat, prefetchIntent } from "../api";
import Markdown from "../components/Markdown";
import { districtLabel, partyName, useDirectory } from "../store";
import type { ChatMatch, ChatMessage } from "../types";

const SUGGESTIONS = [
  "I care most about lowering drug prices and protecting abortion access",
  "Who is tough on big tech and doesn't take corporate PAC money?",
  "I want someone serious about the border who actually votes that way",
  "Climate action, funded mostly by small donors",
];

type Turn = ChatMessage & { matches?: ChatMatch[]; error?: boolean };

function MatchCard({ m }: { m: ChatMatch }) {
  const { data: dir } = useDirectory();
  const mem = dir?.byId.get(m.id);
  const score = Math.round(m.score <= 1 ? m.score * 100 : m.score);
  return (
    <Link
      to={`/member/${m.id}`}
      className={`match party-${mem?.party ?? "X"}`}
      onPointerEnter={() => prefetchIntent(m.id)}
      onPointerLeave={() => prefetchIntent(null)}
    >
      <img src={mem?.photo ?? `https://unitedstates.github.io/images/congress/225x275/${m.id}.jpg`} alt="" width={56} height={68} />
      <div className="match-body">
        <div className="match-top">
          <b>{mem?.name ?? m.name}</b>
          <span className="match-score">{score}</span>
        </div>
        {mem && (
          <div className="muted tiny">
            <span className={`dot p-${mem.party}`} /> {partyName(mem.party)} · {districtLabel(mem)}
          </div>
        )}
        <div className="match-reason">{m.reason}</div>
      </div>
    </Link>
  );
}

export default function ChatPage() {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [turns, busy]);

  const send = async (text: string) => {
    const content = text.trim();
    if (!content || busy) return;
    const next: Turn[] = [...turns.filter((t) => !t.error), { role: "user", content }];
    setTurns(next);
    setInput("");
    setBusy(true);
    try {
      const r = await postChat(next.map(({ role, content }) => ({ role, content })));
      setTurns((t) => [...t, { role: "assistant", content: r.reply, matches: r.matches }]);
    } catch (e) {
      setTurns((t) => [...t, { role: "assistant", content: (e as Error).message || "Something went wrong.", error: true }]);
    } finally {
      setBusy(false);
      taRef.current?.focus();
    }
  };

  const retry = () => {
    const lastUser = [...turns].reverse().find((t) => t.role === "user");
    if (!lastUser) return;
    const idx = turns.lastIndexOf(lastUser);
    setTurns(turns.slice(0, idx));
    setTimeout(() => send(lastUser.content), 0);
  };

  return (
    <div className="page chat">
      <div className="chat-head">
        <h1>Find your candidate</h1>
        <p className="muted">
          Tell us the issues you care about. We'll match you with members of Congress whose <em>votes</em> — not just their words — line up, and show who funds them.
        </p>
      </div>
      <div className="chat-log">
        {turns.length === 0 && (
          <div className="suggest">
            {SUGGESTIONS.map((s) => (
              <button key={s} className="suggest-btn" onClick={() => send(s)}>
                {s}
              </button>
            ))}
          </div>
        )}
        {turns.map((t, i) => (
          <div key={i} className={`msg ${t.role} ${t.error ? "error" : ""}`}>
            {t.role === "assistant" ? <Markdown text={t.content} /> : <p>{t.content}</p>}
            {t.error && (
              <button className="btn sm" onClick={retry}>
                Retry
              </button>
            )}
            {t.matches && t.matches.length > 0 && (
              <div className="matches">
                {t.matches.map((m) => (
                  <MatchCard key={m.id} m={m} />
                ))}
              </div>
            )}
          </div>
        ))}
        {busy && (
          <div className="msg assistant typing" aria-label="Thinking">
            <span />
            <span />
            <span />
          </div>
        )}
        <div ref={endRef} />
      </div>
      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault();
          send(input);
        }}
      >
        <textarea
          ref={taRef}
          value={input}
          rows={2}
          placeholder="e.g. I want lower housing costs and someone who doesn't take fossil fuel money…"
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send(input);
            }
          }}
        />
        <button className="btn primary" disabled={busy || !input.trim()}>
          Send
        </button>
      </form>
    </div>
  );
}
