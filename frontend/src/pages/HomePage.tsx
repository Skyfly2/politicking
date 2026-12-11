import UsMap from "../components/UsMap";
import Leaderboard from "../components/Leaderboard";

export default function HomePage() {
  return (
    <div className="page home">
      <header className="hero">
        <div>
          <div className="kicker">Congress, district by district</div>
          <h1>
            Figure out who&rsquo;s <span className="hl-pay">influencing</span> your servant&rsquo;s votes.
          </h1>
        </div>
      </header>
      <UsMap />
      <Leaderboard />
    </div>
  );
}
