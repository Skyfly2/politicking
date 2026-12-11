import { Link } from "react-router-dom";
import UsMap from "../components/UsMap";

export default function HomePage() {
  return (
    <div className="page home">
      <div className="hero">
        <div>
          <h1>
            What they <span className="hl-say">say</span>. What they <span className="hl-do">do</span>. Who <span className="hl-pay">pays</span>.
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
