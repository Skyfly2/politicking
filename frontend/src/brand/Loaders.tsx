/** Compact brand spinner: a "say" arc (ink) chasing a "do" arc (gold). */
export function Spinner({ size = 18, label = "Loading" }: { size?: number; label?: string }) {
  return (
    <svg className="spin" width={size} height={size} viewBox="0 0 20 20" role="status" aria-label={label}>
      <circle cx="10" cy="10" r="7.5" className="spin-track" />
      <g className="spin-rot">
        <path d="M10 2.5a7.5 7.5 0 0 1 7.5 7.5" className="spin-a" />
        <path d="M10 17.5A7.5 7.5 0 0 1 2.5 10" className="spin-b" />
      </g>
    </svg>
  );
}

/** Centered spinner block for route-level fallbacks. */
export function PageSpinner() {
  return (
    <div className="page-spin">
      <Spinner size={28} />
    </div>
  );
}

/**
 * Profile "generating" illustration. A magnifier sweeps between a speech
 * bubble (what they say) and a ballot (what they do); ballot rows get ticked,
 * coins drop into the donor box. Loops are long & staggered so it stays calm
 * for a couple of minutes.
 */
export function GenArt() {
  const rows = [30, 48, 66];
  return (
    <svg className="ga" viewBox="0 0 260 128" aria-hidden>
      {/* SAY bubble */}
      <rect x="10" y="12" width="92" height="64" rx="12" className="ga-card" />
      <path d="M27 74 22 90l17-16z" className="ga-tail-f" />
      <path d="M28 76 22 90l16-14" className="ga-tail" />
      <text x="22" y="26" className="ga-k">“ ”</text>
      <rect x="22" y="34" width="62" height="5" rx="2.5" className="ga-line ga-read" />
      <rect x="22" y="46" width="70" height="5" rx="2.5" className="ga-line ga-read d2" />
      <rect x="22" y="58" width="44" height="5" rx="2.5" className="ga-line ga-read d3" />

      {/* link between the two */}
      <path d="M104 44h52" className="ga-dash" />

      {/* DO ballot */}
      <rect x="158" y="12" width="92" height="76" rx="8" className="ga-card" />
      <text x="168" y="24" className="ga-k">VOTE</text>
      {rows.map((y, i) => (
        <g key={y}>
          <rect x="168" y={y} width="10" height="10" rx="2" className="ga-box" />
          <rect x="184" y={y + 3} width={[52, 40, 48][i]} height="4" rx="2" className="ga-line" />
          <path d={`M170 ${y + 5.2}l2.6 2.6 5-5.6`} className={`ga-check c${i}`} />
        </g>
      ))}

      {/* donor box + coins */}
      <rect x="104" y="104" width="52" height="18" rx="4" className="ga-card" />
      <rect x="118" y="103" width="24" height="3" rx="1.5" className="ga-slot" />
      {[0, 1, 2].map((i) => (
        <g key={i} className={`ga-coin k${i}`}>
          <circle cx="130" cy="84" r="6" className="ga-coin-o" />
          <circle cx="130" cy="84" r="3" className="ga-coin-i" />
        </g>
      ))}

      {/* magnifier */}
      <g transform="translate(58 44)">
        <g className="ga-mag">
          <circle r="15" className="ga-lens" />
          <path d="M11 11l10 10" className="ga-handle" />
          <path d="M-8-5a9 9 0 0 1 5-4" className="ga-glint" />
        </g>
      </g>
    </svg>
  );
}

/** Chat "thinking" indicator: a speech bubble filling with dots. */
export function Thinking({ label = "Checking the record" }: { label?: string }) {
  return (
    <div className="think" role="status" aria-label={label}>
      <svg width="44" height="30" viewBox="0 0 44 30" aria-hidden>
        <path d="M8 2h28a6 6 0 0 1 6 6v10a6 6 0 0 1-6 6H16l-7 5v-5.2A6 6 0 0 1 2 18V8a6 6 0 0 1 6-6z" className="think-b" />
        <circle cx="13" cy="13" r="2.6" className="think-d" />
        <circle cx="22" cy="13" r="2.6" className="think-d d2" />
        <circle cx="31" cy="13" r="2.6" className="think-d d3" />
      </svg>
      <span className="think-l">{label}…</span>
    </div>
  );
}
