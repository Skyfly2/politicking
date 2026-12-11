import UsMap from "../components/UsMap";
import Leaderboard from "../components/Leaderboard";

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
        </div>
      </header>
      <UsMap />
      <Leaderboard />
    </div>
  );
}
