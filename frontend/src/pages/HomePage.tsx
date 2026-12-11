import { Link } from "react-router-dom";
import UsMap from "../components/UsMap";

export default function HomePage() {
  return (
    <div className="page home">
      <div className="hero">
        <div>
          <h1>
            Promises, votes, and the <span className="hl-pay">money</span> behind them.
          </h1>
          <p className="muted">
            Every member of Congress: their words, checked against their votes and their donors.
          </p>
        </div>
        <Link to="/chat" className="btn primary">
          Find your candidate →
        </Link>
      </div>
      <UsMap />
    </div>
  );
}
