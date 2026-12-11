import { Link } from "react-router-dom";
import UsMap from "../components/UsMap";

export default function HomePage() {
  return (
    <div className="page home">
      <header className="hero">
        <div>
          <div className="kicker">Congress, district by district</div>
          <h1>
            Promises, votes, and the <span className="hl-pay">money</span> behind them.
          </h1>
        </div>
        <div className="hero-deck">
          <p>Every member of Congress: their words, checked against their votes and their donors.</p>
          <Link to="/chat" className="deck-link">
            Find your candidate →
          </Link>
        </div>
      </header>
      <UsMap />
    </div>
  );
}
