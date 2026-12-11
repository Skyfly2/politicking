import { Suspense, lazy, useEffect, useState } from "react";
import { Link, NavLink, Route, Routes, useLocation } from "react-router-dom";
import Sidebar from "./components/Sidebar";
import HomePage from "./pages/HomePage";
import ProfilePage from "./pages/ProfilePage";
import { loadDirectory, loadGeo } from "./store";

const ChatPage = lazy(() => import("./pages/ChatPage"));

// Kick off the shared loads immediately (before first render completes).
loadDirectory().catch(() => {});
loadGeo().catch(() => {});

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
        <Link to="/" className="brand">
          <svg width="22" height="22" viewBox="0 0 32 32" aria-hidden>
            <rect width="32" height="32" rx="7" fill="var(--ink)" />
            <path d="M6 22h20M8 22v-8M13 22v-8M19 22v-8M24 22v-8M5 14l11-7 11 7z" stroke="var(--gold)" strokeWidth="2.2" fill="none" strokeLinejoin="round" />
          </svg>
          Politicking
        </Link>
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
        <Suspense fallback={<div className="page"><div className="skel" style={{ height: 300 }} /></div>}>
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/member/:id" element={<ProfilePage />} />
            <Route path="/chat" element={<ChatPage />} />
            <Route path="*" element={<HomePage />} />
          </Routes>
        </Suspense>
      </main>
    </div>
  );
}
