import { Suspense, lazy, useEffect, useState } from "react";
import { Link, NavLink, Route, Routes, useLocation } from "react-router-dom";
import Sidebar from "./components/Sidebar";
import HomePage from "./pages/HomePage";
import ProfilePage from "./pages/ProfilePage";
import { loadDirectory, loadGeo } from "./store";
import Logo from "./brand/Logo";
import { PageSpinner } from "./brand/Loaders";
import EmptyState from "./brand/EmptyState";

const ChatPage = lazy(() => import("./pages/ChatPage"));

// Kick off the shared loads immediately (before first render completes).
loadDirectory().catch(() => {});
loadGeo().catch(() => {});

const DATELINE = new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });

export default function App() {
  const loc = useLocation();
  const [navOpen, setNavOpen] = useState(false);
  useEffect(() => setNavOpen(false), [loc.pathname]);
  return (
    <div className={`app ${navOpen ? "nav-open" : ""}`}>
      <header className="topbar">
        <button className="burger" onClick={() => setNavOpen((v) => !v)} aria-label="Toggle member list">
          <span />
          <span />
          <span />
        </button>
        <Link to="/" className="brand" aria-label="Politicking — home">
          <Logo />
        </Link>
        <span className="dateline">{DATELINE}</span>
        <nav className="topnav">
          <NavLink to="/" end>
            Map
          </NavLink>
          <NavLink to="/chat" className="cta">
            Find your candidate
          </NavLink>
        </nav>
      </header>
      <Sidebar />
      <div className="scrim" onClick={() => setNavOpen(false)} />
      <main className="main">
        <Suspense fallback={<PageSpinner />}>
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/member/:id" element={<ProfilePage />} />
            <Route path="/chat" element={<ChatPage />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </Suspense>
      </main>
    </div>
  );
}

function NotFound() {
  return (
    <div className="page">
      <EmptyState kind="notfound" title="Nothing on the record here.">
        <p className="muted">That page never made it out of committee. Try the map, or search a name in the sidebar.</p>
        <Link to="/" className="btn primary">
          Back to the map
        </Link>
      </EmptyState>
    </div>
  );
}
