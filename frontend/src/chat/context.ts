import { useMemo } from "react";
import { useLocation } from "react-router-dom";
import { useDirectory } from "../store";
import type { PageContext } from "./stream";

const TABS: Record<string, string> = { overview: "Overview", issues: "Issues", money: "Money", votes: "Votes", bills: "Bills & sources" };

export type DockContext = {
  context: PageContext;
  where: string; // "Nancy Pelosi · Money"
  name: string | null; // member name when on a profile
  placeholder: string;
  hints: string[]; // rotating placeholder prompts; Enter on an empty bar asks the visible one
};

const GLOBAL_HINTS = [
  "Search for the most corrupt politicians",
  "Find politicians who've been bought off",
  "Find politicians who care about the issues you do",
  "Who says one thing and votes another?",
  "Which members are owned by Big Pharma?",
  "Who takes the most super PAC money?",
  "Find politicians funded by small donors, not PACs",
  "Who breaks with their own party the most?",
  "Which members vote against their own promises?",
  "Who's in the pocket of the oil and gas industry?",
  "Find a senator who actually fights for lower drug prices",
  "Which members vote with Wall Street's donors?",
  "Who trades stocks in industries they regulate?",
  "Find the most bipartisan members of Congress",
  "Who votes against what their district needs?",
  "Find candidates worth donating to on climate",
  "Which members have former staff turned lobbyists?",
  "Who flip-flopped on immigration?",
];
// Shuffle once per page load so returning visitors see different prompts first.
for (let i = GLOBAL_HINTS.length - 1; i > 0; i--) {
  const j = Math.floor(Math.random() * (i + 1));
  [GLOBAL_HINTS[i], GLOBAL_HINTS[j]] = [GLOBAL_HINTS[j], GLOBAL_HINTS[i]];
}
const memberHints = (n: string) => [
  `Ask about ${n}…`,
  `Has ${n} been bought off by donors?`,
  `Does ${n} keep their promises?`,
  `Who really funds ${n}?`,
  `Does ${n} vote for their constituents?`,
  `Who is ${n} connected to?`,
  `Where does ${n} contradict themselves?`,
  `Which industries is ${n} closest to?`,
  `How often does ${n} break with their party?`,
  `Which super PACs spend on ${n}?`,
  `Who votes most like ${n}?`,
  `Is ${n} worth donating to?`,
];

/** What the user is looking at, derived from the router location. */
export function usePageContext(): DockContext {
  const loc = useLocation();
  const { data: dir } = useDirectory();
  return useMemo(() => {
    const route = loc.pathname + loc.search;
    const mm = /^\/member\/([^/?#]+)/.exec(loc.pathname);
    if (mm) {
      const memberId = decodeURIComponent(mm[1]);
      const t = new URLSearchParams(loc.search).get("tab") ?? "overview";
      const tab = (t in TABS ? t : "overview") as PageContext["tab"];
      const m = dir?.byId.get(memberId);
      const name = m?.name ?? null;
      return {
        context: { route, page: "member", memberId, tab },
        where: `${name ?? "This member"} · ${TABS[tab!]}`,
        name,
        placeholder: name ? `Ask about ${name}…` : "Ask about this member…",
        hints: name ? memberHints(name) : GLOBAL_HINTS,
      };
    }
    if (loc.pathname === "/") {
      return { context: { route, page: "home" }, where: "The map", name: null, placeholder: "Ask about any member, district or issue…", hints: GLOBAL_HINTS };
    }
    return { context: { route, page: "other" }, where: "Politicking", name: null, placeholder: "Ask about anyone in Congress…", hints: GLOBAL_HINTS };
  }, [loc.pathname, loc.search, dir]);
}
