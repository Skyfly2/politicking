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
};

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
      };
    }
    if (loc.pathname === "/") {
      return { context: { route, page: "home" }, where: "The map", name: null, placeholder: "Ask about any member, district or issue…" };
    }
    return { context: { route, page: "other" }, where: "Politicking", name: null, placeholder: "Ask about anyone in Congress…" };
  }, [loc.pathname, loc.search, dir]);
}
